/**
 * JOB DEPOSITS — the companion database's side: the deposit amount and the
 * payments that paid it (`deposit_links`, one row per job) and its draws
 * (`deposit_draws`). Rules in src/lib/deposits.ts.
 */
import { and, eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { depositDraws, depositLinks } from "@/db/schema";
import { importOldDeposit, type DepositLine, type StoredDeposit, type StoredDraw } from "@/lib/deposits";

const r2 = (n: number) => Math.round(n * 100) / 100;
const now = () => new Date().toISOString();

function parseIds(v: string | null | undefined): string[] {
  try {
    const a = JSON.parse(v || "[]");
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
}

export async function readStoredDeposit(jobId: string): Promise<StoredDeposit & { updatedAt: string; updatedBy: string }> {
  await ensureDb();
  const [[row], draws] = await Promise.all([
    db.select().from(depositLinks).where(eq(depositLinks.jobId, jobId)),
    db.select().from(depositDraws).where(eq(depositDraws.jobId, jobId)),
  ]);
  return {
    amount: typeof row?.depositAmount === "number" ? row.depositAmount : null,
    paymentIds: parseIds(row?.depositPaymentIds),
    draws: draws.map((d): StoredDraw => ({ id: d.id, amount: d.amount, date: d.date, note: d.note, lineId: d.lineId })),
    updatedAt: row?.updatedAt ?? "",
    updatedBy: row?.updatedBy ?? "",
  };
}

/**
 * Move a job's deposit from the 2026-10 model, once (`importOldDeposit`). The
 * claim on `draws_imported` makes it run once even when two reads race. A job
 * with no row and nothing in JobTread gets no row.
 */
export async function importIfNeeded(
  jobId: string,
  lines: DepositLine[],
  payments: { invoiceId: string; paymentId: string }[],
): Promise<void> {
  await ensureDb();
  const [row] = await db.select().from(depositLinks).where(eq(depositLinks.jobId, jobId));
  if (row?.drawsImported) return;
  if (!row && lines.length === 0) return;
  if (!row) await db.insert(depositLinks).values({ jobId }).onConflictDoNothing();
  const claimed = await db
    .update(depositLinks)
    .set({ drawsImported: 1 })
    .where(and(eq(depositLinks.jobId, jobId), eq(depositLinks.drawsImported, 0)))
    .returning({ jobId: depositLinks.jobId });
  if (!claimed.length) return;
  const old = {
    amount: typeof row?.depositAmount === "number" ? row.depositAmount : null,
    previouslyApplied: row?.previouslyApplied ?? 0,
  };
  const moved = importOldDeposit(old, lines, payments);
  await db
    .update(depositLinks)
    .set({ depositAmount: moved.amount, depositPaymentIds: JSON.stringify(moved.paymentIds) })
    .where(eq(depositLinks.jobId, jobId));
  if (moved.draws.length) {
    await db
      .insert(depositDraws)
      .values(moved.draws.map((d) => ({ jobId, ...d, createdAt: now(), createdBy: "import" })));
  }
}

/** Set the deposit amount (null clears it) and the payments that paid it. */
export async function saveDeposit(jobId: string, amount: number | null, paymentIds: string[], by: string) {
  await ensureDb();
  const patch = {
    depositAmount: amount == null ? null : r2(amount),
    depositPaymentIds: JSON.stringify([...new Set(paymentIds)]),
    drawsImported: 1,
    updatedAt: now(),
    updatedBy: by,
  };
  await db.insert(depositLinks).values({ jobId, ...patch }).onConflictDoUpdate({ target: depositLinks.jobId, set: patch });
}

export async function addDraw(jobId: string, d: Omit<StoredDraw, "id">, by: string): Promise<number> {
  await ensureDb();
  // A new row marks the job as moved, so the import never adds a second copy.
  await db.insert(depositLinks).values({ jobId, drawsImported: 1 }).onConflictDoNothing();
  const [row] = await db
    .insert(depositDraws)
    .values({ jobId, amount: r2(d.amount), date: d.date, note: d.note.slice(0, 200), lineId: d.lineId, createdAt: now(), createdBy: by })
    .returning({ id: depositDraws.id });
  return row.id;
}

/** Change a draw: its amount, or the CD line it is attached to (null detaches). */
export async function updateDraw(jobId: string, id: number, patch: Partial<Pick<StoredDraw, "amount" | "lineId">>) {
  await ensureDb();
  const set = { ...patch, ...(patch.amount != null ? { amount: r2(patch.amount) } : {}) };
  await db.update(depositDraws).set(set).where(and(eq(depositDraws.jobId, jobId), eq(depositDraws.id, id)));
}

export async function removeDraw(jobId: string, id: number) {
  await ensureDb();
  await db.delete(depositDraws).where(and(eq(depositDraws.jobId, jobId), eq(depositDraws.id, id)));
}
