/**
 * The FINANCIAL JOURNAL wrapper for a bill HEADER write — the six routes that
 * change one field on one vendor bill (tax, issue date, vendor bill number,
 * status, the Bill/Expense + QuickBooks flags).
 *
 * All six had the same shape before this existed: validate, write, return. The
 * journal adds the same four steps to each — read the prior value, write, record
 * the change, record the failure if it throws — and copying that block six times
 * is how five of them end up subtly different. This is the one copy.
 *
 * WHAT IT GUARANTEES
 * - The actor is resolved from the session BEFORE the write, so a write that
 *   throws is still attributed.
 * - The prior value is read live (one small document read, not `getBillDetail`),
 *   so `beforeSource` is "read" rather than a browser's claim. A failed read is
 *   recorded as "none" and never blocks the write.
 * - A rejected write writes an `outcome: "error"` row and then rethrows
 *   unchanged, so each route's own error response is untouched.
 */
import { getBillJournalSnapshot, type PaveConfig } from "@/lib/jobtread";
import { openJournal, type Journal, type JournalEventInput } from "@/lib/financialJournal";
import { readQboState } from "@/lib/qboLock";

type BillSnapshot = NonNullable<Awaited<ReturnType<typeof getBillJournalSnapshot>>>;

/** The header fields a journalled write can name as its `before`. */
export type BillSnapshotField = Exclude<keyof BillSnapshot, "jobId">;

/**
 * Run one bill-header write, journalled.
 *
 * `field` is the JobTread field name as it goes in the journal row. `priorField`
 * is where to read the prior value from the snapshot — usually the same name,
 * but not always (the Bill/Expense toggle writes `name` and `qboDocumentType`).
 *
 * `before` overrides that read, for a value no single header field holds. Sales
 * tax is the case: it is the 88 80 00 LINE plus any legacy `nonRecoverableTax`,
 * so the caller resolves it from the bill's lines and passes it here. Passing it
 * still counts as `beforeSource: "read"` — the caller read it from JobTread, not
 * from the browser.
 */
export async function journalBillWrite<T>(args: {
  route: string;
  /** Dotted verb for the journal — "bill.status.set". */
  action: string;
  cfg: PaveConfig;
  docId: string;
  field: string;
  priorField: BillSnapshotField;
  /** Prior value the caller already read live; overrides `priorField`. */
  before?: unknown;
  /** The value being written — recorded as `after` if the write throws. */
  attempted: unknown;
  /** Dollars at stake, when the field is a figure. */
  amount?: number | null;
  run: () => Promise<T>;
  /** The saved value, read back off the write's own result. */
  after: (result: T) => unknown;
  /**
   * The write can send the document to QuickBooks (a status change, a void,
   * "don't push"). Reads the QuickBooks id before and after, and adds a
   * "QuickBooks: sent / not sent" row (QBO_MONEY_AUDIT 2.9).
   */
  qboEffect?: boolean;
}): Promise<T> {
  const j = await openJournal(args.route);
  const prior = await getBillJournalSnapshot(args.cfg, args.docId);
  const qboBefore = args.qboEffect ? await readQboText(args.cfg, args.docId) : null;
  const base: Omit<JournalEventInput, "after" | "outcome" | "error"> = {
    action: args.action,
    entity: "bill",
    entityId: args.docId,
    docId: args.docId,
    jobId: prior?.jobId ?? "",
    field: args.field,
    before: "before" in args ? args.before : prior?.[args.priorField],
    beforeSource: "before" in args || prior ? "read" : "none",
    amount: args.amount ?? null,
  };
  try {
    const result = await args.run();
    await j.record([{ ...base, after: args.after(result) }]);
    if (args.qboEffect) {
      await recordQboEffect(j, args.cfg, {
        docId: args.docId,
        jobId: base.jobId ?? "",
        trigger: args.action,
        before: qboBefore,
        amount: args.amount ?? prior?.cost ?? null,
      });
    }
    return result;
  } catch (e) {
    await j.record([
      {
        ...base,
        after: args.attempted,
        outcome: "error",
        error: e instanceof Error ? e.message : "Unknown error",
      },
    ]);
    throw e;
  }
}

// ── "QuickBooks: sent / not sent" (QBO_MONEY_AUDIT 2.9) ─────────────────────
//
// The journal recorded the JobTread field a write set, never whether the
// document then went to QuickBooks — the 2026-12-01 incident showed only
// "bill.void → denied". JobTread fills `qboId` when it sends a document and
// writes no event, so the id read back after the write is the only trace.
//
// It is read straight after the write. If JobTread sends a moment later, the
// row says "not sent (as of the change)" rather than claim more than it saw.

/** How a QuickBooks id reads in the journal. Pure. */
export function qboStateText(qboId: string | null | undefined, unknown = false): string {
  if (unknown) return "unknown (could not read)";
  const id = String(qboId ?? "").trim();
  return id ? `sent (${id})` : "not sent";
}

/** The journal row for a write's QuickBooks effect. Pure. */
export function qboEffectEvent(args: {
  docId: string;
  jobId: string;
  trigger: string;
  before: string | null;
  after: string;
  amount?: number | null;
  entity?: string;
}): JournalEventInput {
  const after = args.after === "not sent" ? "not sent (as of the change)" : args.after;
  return {
    action: "qbo.effect",
    entity: args.entity ?? "bill",
    entityId: args.docId,
    docId: args.docId,
    jobId: args.jobId,
    field: "QuickBooks",
    before: args.before ?? undefined,
    beforeSource: args.before == null ? "none" : "read",
    after,
    amount: args.amount ?? null,
    meta: { trigger: args.trigger, newlySent: args.before === "not sent" && args.after.startsWith("sent") },
  };
}

/** Read a document's QuickBooks state as journal text. */
export async function readQboText(cfg: PaveConfig, docId: string): Promise<string> {
  const s = await readQboState(cfg, { docId });
  return qboStateText(s.qboId, s.unknown);
}

/** Read the QuickBooks id back after a write and record the row. Never throws. */
export async function recordQboEffect(
  j: Pick<Journal, "record">,
  cfg: PaveConfig,
  args: { docId: string; jobId: string; trigger: string; before: string | null; amount?: number | null; entity?: string },
): Promise<void> {
  try {
    const after = await readQboText(cfg, args.docId);
    await j.record([qboEffectEvent({ ...args, after })]);
  } catch {
    /* the journal never breaks a write */
  }
}

// ── Journals for the money routes that had none (QBO_MONEY_AUDIT 2.9) ───────

/**
 * One journal row for a write that runs through Apps Script (a move, a vendor
 * change, a push that creates a bill). Apps Script answers `{ ok, error, … }`
 * with HTTP 200 either way, so the outcome is read from both the call and the
 * body. Pure.
 */
export function appsScriptWriteEvent(args: {
  action: string;
  entity?: string;
  entityId?: string;
  docId?: string;
  jobId?: string;
  field?: string;
  before?: unknown;
  beforeSource?: "read" | "client" | "none";
  after: unknown;
  amount?: number | null;
  result: { error?: string; data?: unknown };
  meta?: Record<string, unknown>;
}): JournalEventInput {
  const body = (args.result.data ?? {}) as { ok?: boolean; error?: unknown };
  const failed = Boolean(args.result.error) || body.ok === false;
  const error = args.result.error || (body.ok === false ? String(body.error ?? "Apps Script reported an error.") : "");
  return {
    action: args.action,
    entity: args.entity ?? "bill",
    entityId: args.entityId ?? "",
    docId: args.docId ?? "",
    jobId: args.jobId ?? "",
    field: args.field ?? "",
    before: args.before,
    beforeSource: args.beforeSource ?? (args.before === undefined ? "none" : "read"),
    after: args.after,
    amount: args.amount ?? null,
    outcome: failed ? "error" : "ok",
    error: failed ? error : undefined,
    meta: args.meta,
  };
}
