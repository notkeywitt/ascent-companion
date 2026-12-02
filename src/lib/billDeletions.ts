/**
 * BILL DELETIONS — the DB half. SERVER ONLY. Table `bill_deletions`
 * (src/db/schema.ts). Rules and the row shape: billDeletionRules.ts.
 *
 * The life of a row: an office or lead MARK (status "marked"), then either an
 * admin DELETE ("deleted") or a CANCEL ("cancelled"). An admin who deletes a
 * bill nobody marked gets a row too, made at the moment of the delete. The
 * full copy of the bill (`snapshot`) is written BEFORE JobTread is asked to
 * delete it, so a delete never leaves the app with no record of the bill.
 */
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { billDeletions } from "@/db/schema";
import type { BillDeletion, BillSnapshot, DeletionStatus, DeletionSummary } from "@/lib/billDeletionRules";

type Row = typeof billDeletions.$inferSelect;

function parseSnapshot(text: string): BillSnapshot | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as BillSnapshot) : null;
  } catch {
    return null;
  }
}

function toDeletion(r: Row, withSnapshot: boolean): BillDeletion {
  return {
    id: r.id,
    docId: r.docId,
    status: r.status as DeletionStatus,
    reason: r.reason,
    vendor: r.vendor,
    jobId: r.jobId,
    jobName: r.jobName,
    number: r.number,
    externalId: r.externalId,
    issueDate: r.issueDate,
    amount: r.amount,
    billType: r.billType,
    markedBy: r.markedBy,
    markedAt: r.markedAt,
    deletedBy: r.deletedBy,
    deletedAt: r.deletedAt,
    cancelledBy: r.cancelledBy,
    cancelledAt: r.cancelledAt,
    pdfUrl: r.pdfUrl,
    lastError: r.lastError,
    snapshot: withSnapshot ? parseSnapshot(r.snapshot) : null,
  };
}

const now = () => new Date().toISOString();

/** The open mark on one bill, or null. */
export async function openMarkFor(docId: string): Promise<BillDeletion | null> {
  await ensureDb();
  const [r] = await db
    .select()
    .from(billDeletions)
    .where(and(eq(billDeletions.docId, docId), eq(billDeletions.status, "marked")))
    .limit(1);
  return r ? toDeletion(r, false) : null;
}

/** The open marks among these bills, by doc id — for a list that tags them. */
export async function openMarksFor(docIds: string[]): Promise<Record<string, BillDeletion>> {
  const ids = [...new Set(docIds.filter(Boolean))];
  if (ids.length === 0) return {};
  await ensureDb();
  const rows = await db
    .select()
    .from(billDeletions)
    .where(and(inArray(billDeletions.docId, ids), eq(billDeletions.status, "marked")));
  return Object.fromEntries(rows.map((r) => [r.docId, toDeletion(r, false)]));
}

/** How many bills wait for an admin to delete them (Home's Needs attention). */
export async function countOpenMarks(): Promise<number> {
  await ensureDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(billDeletions)
    .where(eq(billDeletions.status, "marked"));
  return Number(r?.n ?? 0);
}

/** Every open mark (oldest first: the longest waiting on top), and the history. */
export async function listDeletions(historyLimit = 200): Promise<{ marked: BillDeletion[]; history: BillDeletion[] }> {
  await ensureDb();
  const marked = await db
    .select()
    .from(billDeletions)
    .where(eq(billDeletions.status, "marked"))
    .orderBy(billDeletions.markedAt);
  const history = await db
    .select()
    .from(billDeletions)
    .where(inArray(billDeletions.status, ["deleted", "cancelled"]))
    .orderBy(desc(billDeletions.id))
    .limit(historyLimit);
  return { marked: marked.map((r) => toDeletion(r, false)), history: history.map((r) => toDeletion(r, true)) };
}

/**
 * Deleted bills whose vendor invoice number, or JobTread id, is one of these
 * (Bill Clones' pairing: a clone carries the original's number, or its id when
 * it had none, plus "-B").
 */
export async function deletedByExternalIds(keys: string[]): Promise<BillDeletion[]> {
  const ids = [...new Set(keys.map((e) => e.trim()).filter(Boolean))];
  if (ids.length === 0) return [];
  await ensureDb();
  const rows = await db
    .select()
    .from(billDeletions)
    .where(
      and(
        or(inArray(billDeletions.externalId, ids), inArray(billDeletions.docId, ids)),
        eq(billDeletions.status, "deleted"),
      ),
    );
  return rows.map((r) => toDeletion(r, false));
}

/** One row with its snapshot. */
export async function getDeletion(id: number): Promise<BillDeletion | null> {
  await ensureDb();
  const [r] = await db.select().from(billDeletions).where(eq(billDeletions.id, id)).limit(1);
  return r ? toDeletion(r, true) : null;
}

/**
 * Mark a bill for deletion. A bill already marked keeps its first mark (the
 * person and the time), and only takes the new reason when it had none.
 */
export async function markForDeletion(args: {
  docId: string;
  reason: string;
  by: string;
  summary: DeletionSummary;
}): Promise<BillDeletion> {
  const existing = await openMarkFor(args.docId);
  if (existing) {
    if (!existing.reason && args.reason) {
      await db.update(billDeletions).set({ reason: args.reason }).where(eq(billDeletions.id, existing.id));
      return { ...existing, reason: args.reason };
    }
    return existing;
  }
  const [r] = await db
    .insert(billDeletions)
    .values({ docId: args.docId, status: "marked", reason: args.reason, markedBy: args.by, markedAt: now(), ...args.summary })
    .returning();
  return toDeletion(r, false);
}

/** Take a mark back. Only an open mark can be cancelled. */
export async function cancelMark(id: number, by: string): Promise<BillDeletion | null> {
  await ensureDb();
  const [r] = await db
    .update(billDeletions)
    .set({ status: "cancelled", cancelledBy: by, cancelledAt: now() })
    .where(and(eq(billDeletions.id, id), eq(billDeletions.status, "marked")))
    .returning();
  return r ? toDeletion(r, false) : null;
}

/**
 * Step one of a delete: save the whole bill on its open mark, or on a new mark
 * made now when nobody marked it. Returns the row id the delete finishes on.
 */
export async function saveSnapshotBeforeDelete(args: {
  docId: string;
  reason: string;
  by: string;
  snapshot: BillSnapshot;
  summary: DeletionSummary;
}): Promise<number> {
  const existing = await openMarkFor(args.docId);
  const fields = { ...args.summary, snapshot: JSON.stringify(args.snapshot), lastError: "" };
  if (existing) {
    await db
      .update(billDeletions)
      .set({ ...fields, ...(args.reason && !existing.reason ? { reason: args.reason } : {}) })
      .where(eq(billDeletions.id, existing.id));
    return existing.id;
  }
  const [r] = await db
    .insert(billDeletions)
    .values({ docId: args.docId, status: "marked", reason: args.reason, markedBy: args.by, markedAt: now(), ...fields })
    .returning({ id: billDeletions.id });
  return r.id;
}

/** Step two: JobTread confirmed the bill is gone. */
export async function finishDelete(id: number, by: string, pdfUrl: string): Promise<void> {
  await db
    .update(billDeletions)
    .set({ status: "deleted", deletedBy: by, deletedAt: now(), pdfUrl, lastError: "" })
    .where(eq(billDeletions.id, id));
}

/** The delete did not happen. The mark stays open, with why. */
export async function recordDeleteError(id: number, error: string): Promise<void> {
  try {
    await db.update(billDeletions).set({ lastError: error.slice(0, 500) }).where(eq(billDeletions.id, id));
  } catch {
    /* the error the caller returns is the one that matters */
  }
}
