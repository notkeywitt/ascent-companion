import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { sunsetStatements } from "@/db/schema";
import {
  attachFileToDocument,
  createVendorBill,
  findStatementJobCredits,
  getJobHeaderInfo,
  getVendors,
  isSunsetVendor,
  resolveJobLeaf,
  setStatementCreditNotBillable,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import type { PaveConfig } from "@/lib/jobtread";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import { driveIdFromLink } from "@/lib/houseManual";
import { openJournal } from "@/lib/financialJournal";
import { statementIssueDate } from "@/lib/sunsetStatementBill";
import {
  creditsBalance,
  jobCreditExternalId,
  statementCreditTotal,
  SUNSET_DISCOUNT_CSI,
  SUNSET_DISCOUNT_NAME,
} from "@/lib/sunsetJobCredits";

// A Sunset statement's credits, one per job (owner, 2026-12-04). See
// src/lib/sunsetJobCredits.ts for the split.
//
//   GET  ?expIds=a,b → the credits already made, per statement. Read-only.
//   POST { expId, carried, credits: [{ jobId, amount }] } → make them, after
//        the office checked the split. The discount comes from the companion
//        cache, never the browser; the amounts must add up to minus that
//        discount plus `carried`. Refused when the statement already has
//        credits, so a second press never makes a second set.
//
// Each credit: Sunset vendor, on its job, named "Credit" (JobTread pushes it as
// a vendor credit), dated the statement date, set to go to QuickBooks, one line
// coded 88 60 00 Sunset Discounts. Every credit is journalled.
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  const expIds = (req.nextUrl.searchParams.get("expIds") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 40);
  try {
    const found = await findStatementJobCredits(getPaveConfig(), expIds);
    return NextResponse.json({ ok: true, credits: Object.fromEntries(found) });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}

/**
 * Attach the statement PDF to each of these credits, so every credit carries
 * its backup like the statement bill does. The PDF is read from Drive once.
 * Returns why it could not, or "" when every one got it.
 */
async function attachStatementPdf(
  cfg: PaveConfig,
  s: { pdfUrl: string | null; statementNumber: string; expId: string },
  docIds: readonly string[],
): Promise<string> {
  if (!docIds.length) return "";
  try {
    const fileId = driveIdFromLink(s.pdfUrl ?? "");
    if (!fileId) throw new Error("the statement has no PDF link");
    const pdf = await callAppsScriptOrThrow<{ data: string }>(
      { action: "getDriveFilePdf", id: fileId },
      { timeoutMs: 30_000 },
    );
    const bytes = Buffer.from(pdf.data, "base64");
    for (const id of docIds) {
      await attachFileToDocument(
        cfg,
        id,
        bytes,
        "application/pdf",
        `Sunset Statement ${s.statementNumber || s.expId}.pdf`,
      );
    }
    return "";
  } catch (e) {
    return `the statement PDF was not attached (${e instanceof Error ? e.message : "unknown error"})`;
  }
}

// PUT { expId } → attach the statement PDF to each of its credits that has no
// file yet (credits made before they carried it).
export async function PUT(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  const expId = String(
    ((await req.json().catch(() => ({}))) as { expId?: unknown }).expId ?? "",
  ).trim();
  if (!expId) return NextResponse.json({ error: "expId required" }, { status: 400 });
  if (!writesEnabled()) return NextResponse.json({ previewed: true, wrote: false });
  await ensureDb();
  const [s] = await db.select().from(sunsetStatements).where(eq(sunsetStatements.expId, expId));
  if (!s) return NextResponse.json({ error: "Statement not found." }, { status: 404 });
  const cfg = getPaveConfig();
  try {
    const bare = ((await findStatementJobCredits(cfg, [expId])).get(expId) ?? []).filter(
      (c) => !c.hasFile,
    );
    const warning = await attachStatementPdf(
      cfg,
      s,
      bare.map((c) => c.docId),
    );
    return warning
      ? NextResponse.json({ error: warning }, { status: 502 })
      : NextResponse.json({ ok: true, attached: bare.length });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}

// PATCH { docId } → mark one statement credit not billable (setStatementCreditNotBillable),
// before it is approved. For credits made before they were created that way.
export async function PATCH(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  const docId = String(
    ((await req.json().catch(() => ({}))) as { docId?: unknown }).docId ?? "",
  ).trim();
  if (!docId) return NextResponse.json({ error: "docId required" }, { status: 400 });
  if (!writesEnabled()) return NextResponse.json({ previewed: true, wrote: false });
  try {
    const changed = await setStatementCreditNotBillable(getPaveConfig(), docId);
    if (changed) {
      const j = await openJournal("/api/sunset-statement-bills/credits");
      await j.record([
        {
          action: "bill.fields.set",
          entity: "bill",
          entityId: docId,
          docId,
          jobId: "",
          after: { qboIsBillable: false },
          beforeSource: "read",
          meta: { source: "sunset-statement-credit" },
        },
      ]);
    }
    return NextResponse.json({ ok: true, changed });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let body: { expId?: unknown; carried?: unknown; credits?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const expId = String(body.expId ?? "").trim();
  const carried = Number(body.carried ?? 0);
  const credits = (Array.isArray(body.credits) ? body.credits : [])
    .map((c) => ({
      jobId: String((c as { jobId?: unknown }).jobId ?? ""),
      amount: Number((c as { amount?: unknown }).amount),
    }))
    .filter((c) => c.jobId && Number.isFinite(c.amount));
  if (!expId || !Number.isFinite(carried) || !credits.length) {
    return NextResponse.json({ error: "Pass expId, carried and the credits." }, { status: 400 });
  }
  if (!writesEnabled()) return NextResponse.json({ previewed: true, wrote: false });

  await ensureDb();
  const [s] = await db.select().from(sunsetStatements).where(eq(sunsetStatements.expId, expId));
  if (!s) return NextResponse.json({ error: "Statement not found." }, { status: 404 });
  if (s.extractedAt === "")
    return NextResponse.json({ error: "This statement has not been read yet." }, { status: 409 });
  const discount = Number(s.discount) || 0;
  const total = statementCreditTotal(discount, carried);
  if (
    !creditsBalance(
      credits.map((c) => c.amount),
      total,
    )
  ) {
    return NextResponse.json(
      { error: `The credits must add up to ${total.toFixed(2)}.` },
      { status: 400 },
    );
  }
  const issueDate = statementIssueDate(s.statementDate);
  if (!issueDate)
    return NextResponse.json({ error: "The statement has no date." }, { status: 409 });

  const cfg = getPaveConfig();
  try {
    // Fails CLOSED: a failed read throws, so nothing is made twice.
    const existing = (await findStatementJobCredits(cfg, [expId])).get(expId) ?? [];
    if (existing.length) {
      return NextResponse.json(
        { error: "This statement already has its credits.", credits: existing },
        { status: 409 },
      );
    }
    const vendor = (await getVendors(cfg)).find((v) => isSunsetVendor(v));
    if (!vendor) throw new Error("No Sunset Builders Supply vendor in JobTread.");

    const j = await openJournal("/api/sunset-statement-bills/credits");
    const made: { jobId: string; docId: string; amount: number }[] = [];
    let n = 0;
    for (const c of credits) {
      if (Math.abs(c.amount) < 0.005) continue;
      n += 1;
      const [leafId, job] = await Promise.all([
        resolveJobLeaf(cfg, c.jobId, SUNSET_DISCOUNT_CSI, SUNSET_DISCOUNT_NAME),
        getJobHeaderInfo(cfg, c.jobId),
      ]);
      const externalId = jobCreditExternalId(expId, n);
      const label = `Sunset statement ${s.statementNumber || expId} credit`;
      const { id: docId } = await createVendorBill(cfg, {
        jobId: c.jobId,
        accountId: vendor.id,
        vendorName: vendor.name,
        subject: `${job.name || "Job"} - ${label}`.slice(0, 128),
        externalId,
        issueDate,
        billType: "Bill",
        docName: c.amount < 0 ? "Credit" : "Bill",
        taxAmount: 0,
        jobLocationName: job.name || undefined,
        jobLocationAddress: job.address || undefined,
        pushToQuickBooks: true,
        // Not billable, like the bookkeeper's own Sunset credits: QuickBooks
        // refuses a billable line on the discount account (owner, 2026-12-04).
        billable: false,
        lines: [
          {
            name: label,
            description: SUNSET_DISCOUNT_CSI,
            unitCost: c.amount,
            quantity: 1,
            isTaxable: false,
            jobCostItemId: leafId,
            costCode: SUNSET_DISCOUNT_CSI,
          },
        ],
      });
      made.push({ jobId: c.jobId, docId, amount: c.amount });
      await j.record([
        {
          action: "bill.create",
          entity: "bill",
          entityId: docId,
          docId,
          jobId: c.jobId,
          after: { vendor: vendor.name, externalId, issueDate, amount: c.amount },
          beforeSource: "none",
          amount: c.amount,
          meta: { source: "sunset-statement-credit", statement: expId, discount, carried },
        },
      ]);
    }
    const warning = await attachStatementPdf(
      cfg,
      s,
      made.map((m) => m.docId),
    );
    return NextResponse.json({
      ok: true,
      made,
      ...(warning ? { warning: `Credits made, but ${warning}.` } : {}),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}
