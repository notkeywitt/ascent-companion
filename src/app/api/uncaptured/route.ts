import { revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { callAppsScript, callAppsScriptResponse } from "@/lib/appsScript";
import { appsScriptWriteEvent } from "@/lib/billJournal";
import { openJournal } from "@/lib/financialJournal";
import { writesEnabled } from "@/lib/config";
import { writesOffResponse } from "@/lib/writesOff";
import { dropStuckBillsCache, readStuckList } from "@/lib/stuckBillsCache";

// Proxy the "Not in JobTread" queue to the Apps Script doPost router.
//
// These are ingested Expenditure rows that never reached JobTread — no JT Doc
// ID, not dismissed, JT-era billing period. They are invisible to every other
// surface in the system: the hourly sync only mirrors JobTread → sheet (no JT
// bill, nothing to reconcile), /coding lists JobTread draft bills, and
// /needs-project deliberately skips any row that already has a Project ID. So a
// bill whose amounts were mis-extracted but whose job resolved fine simply sat
// unbilled. This queue is the only place it surfaces.
//
// The push applies the office's corrections (job, received date, line coding +
// amounts) and then runs the normal first-push path, all inside the Apps Script
// sync lock — so it takes a while. Allow a longer timeout than the default, the
// same way /api/needs-project does for its inline push.
//
// Env (shared with /api/needs-project, /api/email, /api/jt-sync):
//   APPS_SCRIPT_SYNC_URL, APPS_SCRIPT_SYNC_SECRET
export const maxDuration = 120;

const PUSH_TIMEOUT_MS = 110_000;

// GET /api/uncaptured
//   → { ok, items: [{ expId, vendor, amount, date, status, projectId, jtJobId,
//                     billingMonth, billingYear, driveUrl, paymentReceipt,
//                     lines: [{ lineId, csi, description, amount }] }] }
// Answered from the shared one-minute copy (lib/stuckBillsCache); ?refresh=1 reads afresh.
export async function GET(req: NextRequest) {
  try {
    return NextResponse.json(await readStuckList("listUncaptured", req.nextUrl.searchParams.get("refresh") === "1"));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}

// POST /api/uncaptured
//   { expId, lines?, jobId?, dateReceived? } → pushUncaptured    → { ok, docId, amount }
//   { expId, dismiss: true }                 → dismissUncaptured → { ok, expId }
//   { expId, delete: true, confirm: true }   → forgetStuckBill   → { ok, expId, trashed, untagged }
//   { expId, linkAccountId }                 → linkVendor        → { ok, vendorId, vendor, moved }
export async function POST(req: NextRequest) {
  // Money-moving: office or admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  const expId = String(body.expId ?? "").trim();
  if (!expId) {
    return NextResponse.json({ error: "expId is required." }, { status: 400 });
  }

  if (body.dismiss === true) {
    const res = await callAppsScriptResponse({ action: "dismissUncaptured", expId });
    dropStuckBillsCache();
    return res;
  }

  // The vendor is in JobTread under another name (components/LinkVendor.tsx).
  // Sheet only; it also clears the stuck-vendor alert, so drop that cache.
  if (body.linkAccountId) {
    const res = await callAppsScriptResponse({ action: "linkVendor", expId, accountId: String(body.linkAccountId) });
    revalidateTag("stuck-vendors");
    dropStuckBillsCache();
    return res;
  }

  // Destructive: the Apps Script handler refuses without confirm:true, and so
  // does this route. The browser sends confirm only after the person confirms,
  // so an accidental POST can't delete.
  // forgetStuckBill, not deleteUncaptured: it takes the "_JT Invoice" tag off the
  // email first. A bare delete left the tag on, and the next 15-minute scan
  // imported the bill again (Lopez Septic invoice 516, 2026-10-15).
  if (body.delete === true) {
    if (body.confirm !== true) {
      return NextResponse.json({ error: "Deleting needs confirm: true." }, { status: 400 });
    }
    const res = await callAppsScriptResponse({ action: "forgetStuckBill", expId, confirm: true });
    revalidateTag("stuck-vendors");
    dropStuckBillsCache();
    return res;
  }

  // Push. `lines` is optional — omitted means "push what's already on the row".
  // When present it REPLACES every child line, so validate it here rather than
  // letting a stray blank row become a $0 line in JobTread.
  // The push creates a JobTread bill: the preview's switch stops it here.
  if (!writesEnabled()) return writesOffResponse();
  const payload: Record<string, unknown> = { action: "pushUncaptured", expId };

  if (Array.isArray(body.lines)) {
    const lines = body.lines as Array<Record<string, unknown>>;
    if (lines.length === 0) {
      return NextResponse.json(
        { error: "A bill needs at least one line — dismiss or delete it instead." },
        { status: 400 },
      );
    }
    const clean = lines.map((ln) => ({
      csi: String(ln.csi ?? "").trim(),
      description: String(ln.description ?? "").trim(),
      amount: Number(ln.amount ?? 0),
    }));
    const bad = clean.findIndex((ln) => !ln.csi || !Number.isFinite(ln.amount));
    if (bad !== -1) {
      return NextResponse.json(
        { error: `Line ${bad + 1} needs a cost code and a numeric amount.` },
        { status: 400 },
      );
    }
    payload.lines = clean;
  }

  const jobId = String(body.jobId ?? "").trim();
  if (jobId) payload.jobId = jobId;

  const dateReceived = String(body.dateReceived ?? "").trim();
  if (dateReceived) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateReceived)) {
      return NextResponse.json({ error: "dateReceived must be yyyy-MM-dd." }, { status: 400 });
    }
    payload.dateReceived = dateReceived;
  }

  // Journalled (QBO_MONEY_AUDIT 2.9): the push creates a JobTread bill.
  const journal = await openJournal("/api/uncaptured");
  const res = await callAppsScript<{ ok?: boolean; docId?: string; amount?: number }>(payload, { timeoutMs: PUSH_TIMEOUT_MS });
  await journal.record([
    appsScriptWriteEvent({
      action: "bill.create",
      entityId: res.data?.docId ?? "",
      docId: res.data?.docId ?? "",
      jobId: String(payload.jobId ?? ""),
      after: { expId, source: "Not in JobTread" },
      amount: typeof res.data?.amount === "number" ? res.data.amount : null,
      result: res,
      meta: { expId, linesReplaced: Array.isArray(payload.lines) },
    }),
  ]);
  dropStuckBillsCache();
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res.data, { status: 200 });
}
