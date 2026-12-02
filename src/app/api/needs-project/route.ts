import { NextRequest, NextResponse } from "next/server";
import { callAppsScript, callAppsScriptResponse } from "@/lib/appsScript";
import { appsScriptWriteEvent } from "@/lib/billJournal";
import { openJournal } from "@/lib/financialJournal";
import { writesEnabled } from "@/lib/config";
import { writesOffResponse } from "@/lib/writesOff";

// Proxy the Needs-Project review queue to the Apps Script doPost router. These are
// ingested bills held for a JOB decision (Status "Needs Review", no Project ID,
// not yet in JobTread) — ingestion refuses to guess when a Sunset "Sold-To" names
// a customer with more than one job. The queue lists them (GET → listNeedsProject)
// and assigns one to a job + pushes it (POST → resolveNeedsProject). The push +
// PDF re-attach runs inline, so allow a longer timeout than the default.
//
// Env (shared with /api/email, /api/reassign-job, /api/jt-sync):
//   APPS_SCRIPT_SYNC_URL, APPS_SCRIPT_SYNC_SECRET
export const maxDuration = 120;

// GET /api/needs-project → { ok, items: [{ expId, vendor, amount, date, driveUrl }] }
export async function GET() {
  return callAppsScriptResponse({ action: "listNeedsProject" });
}

// POST /api/needs-project
//   { expId, jobId }        → resolveNeedsProject → { ok, docId, jobId, projectId }
//   { expId, dismiss:true } → dismissNeedsProject → { ok, expId }
//     (already handled/duplicate/not a bill: stamps Status="Dismissed" so it
//      leaves the queue; the sheet row + Drive PDF are kept.)
export async function POST(req: NextRequest) {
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
    return callAppsScriptResponse({ action: "dismissNeedsProject", expId });
  }
  const jobId = String(body.jobId ?? "").trim();
  if (!jobId) {
    return NextResponse.json({ error: "jobId is required." }, { status: 400 });
  }
  // Resolving pushes the bill to JobTread: the preview's switch stops it here.
  if (!writesEnabled()) return writesOffResponse();
  // The push + PDF re-file takes longer than the 25s default. Giving up early
  // told the page "failed" while the push landed anyway, so the card stuck.
  // Journalled (QBO_MONEY_AUDIT 2.9): resolving creates a JobTread bill.
  const journal = await openJournal("/api/needs-project");
  const res = await callAppsScript<{ ok?: boolean; docId?: string }>(
    { action: "resolveNeedsProject", expId, jobId },
    { timeoutMs: 110_000 },
  );
  await journal.record([
    appsScriptWriteEvent({
      action: "bill.create",
      entityId: res.data?.docId ?? "",
      docId: res.data?.docId ?? "",
      jobId,
      after: { expId, source: "Needs project" },
      result: res,
      meta: { expId },
    }),
  ]);
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res.data, { status: 200 });
}
