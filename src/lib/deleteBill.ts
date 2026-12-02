/**
 * DELETE A BILL, KEEPING ITS HISTORY — the one copy of the steps. SERVER ONLY.
 * Callers: /api/delete-bill (admin's Delete) and Bill Clones' re-clone (a wrong
 * draft copy). Each caller checks the role and the QuickBooks lock first.
 *
 *   1. read the whole bill and SAVE it to bill_deletions — kept even if a later
 *      step fails, so a delete never leaves the app with no record of the bill;
 *   2. Apps Script "deleteBill": deletes it in JobTread (refusing a bill in
 *      QuickBooks, a paid bill, or a non-draft that may still push), verifies
 *      it is gone, keeps the sheet row as "Deleted in JT", quarantines the PDF;
 *   3. mark the row deleted and journal it ("bill.delete").
 *
 * Why not a void: voiding a draft walks it through "pending", and JobTread
 * pushes it to QuickBooks in that instant, so voided drafts landed in
 * QuickBooks (owner, 2026-12-01).
 *
 * THE RULES (moved here from CLAUDE.md, owner 2026-12-01):
 *   - Office and lead MARK a bill for deletion (/api/bill-deletions). Only
 *     ADMIN deletes it (/api/delete-bill, Bills → Deletions). Both check the
 *     ROLE, not the view.
 *   - A bill in QuickBooks is never deleted here (the QuickBooks lock). The
 *     bookkeeper deletes it in QuickBooks; JobTread then voids it.
 *   - A move to another job or vendor deletes the old draft (appscript
 *     `_jtRetireDocument`). A submitted bill not in QuickBooks is still voided
 *     (/api/bill-void, admin only, refuses a draft).
 *   - No route names `deleteDocument`, `deletePayment` or
 *     `deleteDocumentPayment`. The one delete is appscript `_jtDeleteDocument`
 *     (src/lib/jobtreadBoundary.test.ts and paveGateway.ts enforce it).
 *   - Deleting one bill LINE is allowed (/api/delete-line). Any path that
 *     removes a line keeps its `getLineJournalSnapshot` record.
 */
import { callAppsScript } from "@/lib/appsScript";
import { finishDelete, recordDeleteError, saveSnapshotBeforeDelete } from "@/lib/billDeletions";
import { deletionLabel, snapshotFromDetail, summaryOf } from "@/lib/billDeletionRules";
import { openJournal } from "@/lib/financialJournal";
import { clearJobCostCaches, getBillDetailForArchive, type PaveConfig } from "@/lib/jobtread";

type DeleteResult = { ok?: boolean; error?: string; url?: string; alreadyGone?: boolean };

export type DeleteOutcome =
  | { ok: true; id: number; pdfUrl: string }
  | { ok: false; error: string; status: number };

export async function deleteBillKeepingHistory(args: {
  cfg: PaveConfig;
  docId: string;
  reason: string;
  route: string;
}): Promise<DeleteOutcome> {
  const { cfg, docId, reason, route } = args;
  const journal = await openJournal(route);
  const by = journal.actor.email;

  // 1. The whole bill, saved before anything is deleted.
  let rowId: number;
  let label = docId;
  let jobId = "";
  let amount: number | null = null;
  try {
    // Every line and file, the QuickBooks id, and whether the copy is whole.
    const { detail, qboId, lineCount, fileCount } = await getBillDetailForArchive(cfg, docId);
    if (!detail.header?.id) return { ok: false, error: "JobTread did not return this bill. Nothing was deleted.", status: 404 };
    const snapshot = snapshotFromDetail(detail, docId, { qboId, lineCount, fileCount });
    const summary = summaryOf(snapshot);
    label = deletionLabel(summary);
    jobId = snapshot.jobId;
    amount = snapshot.cost;
    rowId = await saveSnapshotBeforeDelete({ docId, reason, by, snapshot, summary });
  } catch (e) {
    return {
      ok: false,
      error: `Could not save a copy of the bill, so nothing was deleted: ${e instanceof Error ? e.message : "unknown error"}`,
      status: 502,
    };
  }

  // 2. Delete. A delete is a write, so the call is never retried.
  const res = await callAppsScript<DeleteResult>({ action: "deleteBill", docId, confirm: true }, { timeoutMs: 100_000 });
  const error = res.error ?? (res.data?.ok ? "" : (res.data?.error ?? "The delete did not complete."));
  const event = { action: "bill.delete", entity: "bill", entityId: docId, docId, jobId, before: label, beforeSource: "read" as const, amount };
  if (error) {
    await recordDeleteError(rowId, error);
    await journal.record([{ ...event, after: "deleted", outcome: "error", error }]);
    return { ok: false, error, status: 502 };
  }

  // 3. Done.
  const pdfUrl = String(res.data?.url ?? "");
  await finishDelete(rowId, by, pdfUrl);
  await journal.record([
    { ...event, after: "deleted", meta: { deletionId: rowId, alreadyGone: !!res.data?.alreadyGone } },
  ]);
  clearJobCostCaches();
  return { ok: true, id: rowId, pdfUrl };
}
