import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { clearJobCostCaches, getBillJournalSnapshot } from "@/lib/jobtread";
import { appsScriptWriteEvent } from "@/lib/billJournal";
import { openJournal } from "@/lib/financialJournal";
import { callAppsScript } from "@/lib/appsScript";
import { getPaveConfig, writesEnabled } from "@/lib/config";
import { writesOffResponse } from "@/lib/writesOff";
import { qboLock } from "@/lib/qboLock";

// Proxy the Assistant's "move this bill to another job" action to the Apps Script
// doPost router (action "reassignJob"). JobTread can't move a bill between jobs,
// so Apps Script delete+recreates it on the new job via its reassignment guard,
// keeping the Expenditure sheet + Drive tree in sync. The delete+recreate + PDF
// re-attach runs inline, so allow a longer function timeout than the default
// (the effective ceiling still depends on the Vercel plan).
//
// Env (shared with /api/email, /api/jt-sync):
//   APPS_SCRIPT_SYNC_URL    — the Apps Script web-app /exec URL
//   APPS_SCRIPT_SYNC_SECRET — must equal Script Property SYNC_TRIGGER_SECRET
//
// POST /api/reassign-job { docId, jobId } →
//   { ok, newDocId, jobId, projectId, expId } | { ok:false, error } | { error }
export const maxDuration = 120;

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
  const docId = String(body.docId ?? "").trim();
  const jobId = String(body.jobId ?? "").trim();
  if (!docId || !jobId) {
    return NextResponse.json({ error: "docId and jobId are required." }, { status: 400 });
  }

  // A JobTread write through Apps Script: the preview's switch stops it here.
  if (!writesEnabled()) return writesOffResponse();

  // This DELETES the bill and recreates it on the new job, so a bill already in
  // QuickBooks must not pass — see src/lib/qboLock.ts.
  const cfg = getPaveConfig();
  const locked = await qboLock(cfg, { docId });
  if (locked) return locked;

  // Journalled (QBO_MONEY_AUDIT 2.9): the old bill's job and amount before,
  // the new job and new bill after, success or failure.
  const journal = await openJournal("/api/reassign-job");
  const prior = await getBillJournalSnapshot(cfg, docId);

  // Not callAppsScriptResponse: the cache clear below has to happen between the
  // call and the reply. Delete+recreate is a write, so this is never retried.
  const res = await callAppsScript<{ ok?: boolean; newDocId?: string }>(
    { action: "reassignJob", docId, jobId },
    { timeoutMs: 110_000 },
  );
  await journal.record([
    appsScriptWriteEvent({
      action: "bill.move",
      entityId: docId,
      docId,
      jobId: prior?.jobId ?? "",
      field: "jobId",
      before: prior?.jobId,
      beforeSource: prior ? "read" : "none",
      after: jobId,
      amount: prior?.cost ?? null,
      result: res,
      meta: { newDocId: res.data?.newDocId ?? "" },
    }),
  ]);
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });

  // The bill was delete+recreated on another job, so both jobs' cached
  // budget/cost-to-complete are stale.
  clearJobCostCaches();
  return NextResponse.json(res.data, { status: 200 });
}
