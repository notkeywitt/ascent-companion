import { NextRequest, NextResponse } from "next/server";
import { db, ensureDb } from "@/db";
import { sunsetStatements } from "@/db/schema";
import {
  createVendorBill,
  findOfficeBill,
  getJobHeaderInfo,
  getVendors,
  isSunsetVendor,
  OFFICE_JOB_ID,
  resolveSunsetStatementLeaf,
  SUNSET_STATEMENT_CSI,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";
import { monthCreditsExternalId, monthCreditsLines, statementIssueDate } from "@/lib/sunsetStatementBill";
import { monthKeyLabel, statementMonthKey } from "@/lib/sunsetStatementMonth";

// POST /api/sunset-statement-bills/credits  { month: "YYYY-MM", invoiceTotal }
// Approve all's last step (owner, 2026-12-03): ONE bill on the Office job, set to
// go to QuickBooks, holding the month's statement credits — the early-pay
// discounts and any balance carried from an earlier statement — so QuickBooks'
// Sunset total for the month equals what the statements charge (their net).
//
// The statement amounts come from the companion cache, never the browser.
// `invoiceTotal` is the statements' printed invoice lines, which Approve all only
// sends once every statement is green. One bill per month (externalId
// SUNSET-CREDITS-YYYY-MM): a second call returns the one already made and never
// changes it. A negative bill is a Credit; JobTread pushes it as a vendor credit.
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let body: { month?: unknown; invoiceTotal?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const month = String(body.month ?? "");
  const invoiceTotal = Number(body.invoiceTotal);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isFinite(invoiceTotal)) {
    return NextResponse.json({ error: "Pass month (YYYY-MM) and invoiceTotal." }, { status: 400 });
  }
  if (!writesEnabled()) return NextResponse.json({ previewed: true, wrote: false });

  await ensureDb();
  const rows = (await db.select().from(sunsetStatements)).filter((r) => statementMonthKey(r.statementDate) === month);
  if (!rows.length) return NextResponse.json({ error: `No statements for ${monthKeyLabel(month)}.` }, { status: 404 });
  if (rows.some((r) => r.extractedAt === "")) {
    return NextResponse.json({ error: "A statement of this month has not been read yet, so its discount is unknown." }, { status: 409 });
  }

  const cfg = getPaveConfig();
  const externalId = monthCreditsExternalId(month);
  try {
    // Fails CLOSED: a failed read throws, so nothing is created twice.
    const existing = await findOfficeBill(cfg, externalId);
    if (existing) return NextResponse.json({ ok: true, created: false, ...existing, amount: existing.cost });

    const leafId = await resolveSunsetStatementLeaf(cfg);
    const shaped = monthCreditsLines(rows, invoiceTotal, leafId, SUNSET_STATEMENT_CSI);
    if (!shaped.lines.length) return NextResponse.json({ ok: true, created: false, docId: null, amount: 0 });

    const sunsetId = (process.env.JT_SUNSET_VENDOR_ID ?? "").trim();
    const vendor = (await getVendors(cfg)).find((v) => (sunsetId ? v.id === sunsetId : isSunsetVendor(v)));
    if (!vendor) throw new Error("No Sunset Builders Supply vendor in JobTread.");
    const office = await getJobHeaderInfo(cfg, OFFICE_JOB_ID);
    const issueDate = statementIssueDate(month);
    const negative = shaped.net < 0;

    const { id: docId } = await createVendorBill(cfg, {
      jobId: OFFICE_JOB_ID,
      accountId: vendor.id,
      vendorName: vendor.name,
      subject: `Sunset statement credits - ${monthKeyLabel(month)}`,
      externalId,
      issueDate,
      billType: "Bill",
      ...(negative ? { docName: "Credit" } : {}),
      taxAmount: 0,
      jobLocationName: office.name || "Office",
      jobLocationAddress: office.address || undefined,
      pushToQuickBooks: true,
      lines: shaped.lines,
    });

    const j = await openJournal("/api/sunset-statement-bills/credits");
    await j.record([
      {
        action: "bill.create",
        entity: "bill",
        entityId: docId,
        docId,
        jobId: OFFICE_JOB_ID,
        after: { vendor: vendor.name, externalId, issueDate, lines: shaped.lines.map((l) => [l.name, l.unitCost]) },
        beforeSource: "none",
        amount: shaped.net,
        meta: { source: "sunset-statement-credits", month, invoiceTotal },
      },
    ]);
    return NextResponse.json({
      ok: true,
      created: true,
      docId,
      name: negative ? "Credit" : "Bill",
      status: "draft",
      amount: shaped.net,
      lines: shaped.lines.map((l) => ({ name: l.name, amount: l.unitCost })),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
