/**
 * THE QUICKBOOKS LOCK — a bill or invoice that already exists in QuickBooks is
 * frozen. No role may edit it, and no role may delete it. Owner's rule,
 * 2026-09-09.
 *
 * ## The one exception: re-coding
 *
 * Moving a line to another cost code moves no money, and JobTread allows it in
 * any status — QuickBooks holds the amount, not the code. So /api/code skips
 * this lock when EVERY change in the save is a pure re-code (`isRecodeOnly` in
 * src/lib/billLineMath.ts: `jobCostItemId` set, name/quantity/unitCost/
 * description all absent). Owner, 2026-09-11. One cost edit anywhere in the
 * save re-arms the lock for the whole save.
 *
 * ## What "already in QuickBooks" means
 *
 * `document.qboId` is the QBO mirror id — JobTread fills it in when the document
 * pushes, and it stays filled forever. Probed against the live org on
 * 2026-09-09: every `draft` vendor bill reads `qboId: null`, and every `pending`
 * or `approved` one carries an id (the push happens on approve-for-payment). So
 * `qboId != null` IS the question "does this exist in QuickBooks", answered by
 * JobTread itself rather than inferred from a status.
 *
 * A status test would have been the wrong test. `pending` and `approved` are
 * JobTread's own workflow, and a document can sit in either without a push —
 * the `qboIsIgnored` toggle (Push-to-QB = !qboIsIgnored) exists precisely so a
 * bill can be finalized and deliberately kept out of QuickBooks. Such a bill is
 * still editable here, and it should be: nothing downstream has seen it.
 *
 * ## Why this is a server guard and not a disabled button
 *
 * It used to be a disabled button. `linesEditable` in the bill page greys out
 * quantity/unitCost/description once a bill leaves draft, and that was the whole
 * defence — every write route accepted any docId and wrote. So the lock held
 * only for as long as a person used the UI as drawn.
 *
 * ## Fail CLOSED
 *
 * If the QBO id cannot be read, the write is refused. A JobTread hiccup then
 * blocks bill editing until it passes, which is the cheap failure; the expensive
 * one is editing a bill the accountant has already reconciled. Retry, don't
 * loosen this.
 */
import { NextResponse } from "next/server";

import { pageAll, pave, type PaveConfig } from "@/lib/jobtread";

/**
 * The ids in `costItemIds` that are NOT lines of document `docId`, or null when
 * the lines could not be read. A save names one bill; the lock checks that
 * bill, so every line it writes must sit on it.
 */
export async function linesOffDocument(cfg: PaveConfig, docId: string, costItemIds: string[]): Promise<string[] | null> {
  const ids = [...new Set(costItemIds)];
  try {
    const rows = await pageAll<{ id: string }>(cfg, {
      label: "document.costItems (lines on this bill)",
      query: (args) => ({
        document: { $: { id: docId }, costItems: { $: { where: ["id", "in", ids], ...args }, nextPage: {}, nodes: { id: {} } } },
      }),
      pick: (r) => r?.document?.costItems,
    });
    const on = new Set(rows.map((r) => r.id));
    return ids.filter((id) => !on.has(id));
  } catch {
    return null;
  }
}

/**
 * The ids in `leafIds` that are NOT cost items of one job, or null when they
 * could not be read. The job is a bill's (`docId`) or named (`jobId`). A
 * re-code may point a bill line or a time entry only at its own job's budget.
 */
export async function leavesOffJob(
  cfg: PaveConfig,
  on: { docId: string } | { jobId: string },
  leafIds: string[],
): Promise<string[] | null> {
  const ids = [...new Set(leafIds)];
  if (!ids.length) return [];
  const costItems = (args: Record<string, unknown>) => ({
    $: { where: ["id", "in", ids], ...args },
    nextPage: {},
    nodes: { id: {} },
  });
  try {
    const rows = await pageAll<{ id: string }>(cfg, {
      label: "job.costItems (re-code targets on this job)",
      query: (args) =>
        "docId" in on
          ? { document: { $: { id: on.docId }, job: { id: {}, costItems: costItems(args) } } }
          : { job: { $: { id: on.jobId }, id: {}, costItems: costItems(args) } },
      pick: (r) => ("docId" in on ? r?.document?.job?.costItems : r?.job?.costItems),
    });
    const found = new Set(rows.map((r) => r.id));
    return ids.filter((id) => !found.has(id));
  } catch {
    return null;
  }
}

/** Name the document either directly, or by any ONE of its lines. */
export interface BillRef {
  docId?: string;
  /** A cost item on the bill — used by the line routes, which carry no docId. */
  costItemId?: string;
  /**
   * Every line the write will change. When set, `docId` is required and each
   * line must sit on that document: otherwise a write could name an unlocked
   * bill and touch a locked bill's line, and the lock would check the wrong
   * bill.
   */
  costItemIds?: string[];
  /**
   * The route writes vendor bills only. Refuse any other document type (a
   * client invoice id would otherwise pass) and a voided (`denied`) bill.
   */
  billOnly?: boolean;
}

export interface QboState {
  /** The QuickBooks mirror id, or "" when the document has never pushed. */
  qboId: string;
  /** True when the id could not be read at all — callers must refuse. */
  unknown: boolean;
  /** JobTread document type (`vendorBill`, `customerInvoice`, …); "" when unknown. */
  type: string;
  /** JobTread document status (`draft`, `pending`, `approved`, `denied`, …); "" when unknown. */
  status: string;
}

/** Why a document is not a live vendor bill, or null when it is. */
export function liveBillRefusal(state: Pick<QboState, "type" | "status">): string | null {
  if (state.type !== "vendorBill") return "This is not a vendor bill, so nothing was changed.";
  if (state.status === "denied") return "This bill is void, so nothing was changed.";
  return null;
}

/** Read a document's QuickBooks mirror id, by docId or by one of its lines. */
export async function readQboState(cfg: PaveConfig, ref: BillRef): Promise<QboState> {
  const docId = (ref.docId ?? "").trim();
  const costItemId = (ref.costItemId ?? "").trim();
  const none = { qboId: "", unknown: true, type: "", status: "" };
  if (!docId && !costItemId) return none;
  const fields = { id: {}, qboId: {}, type: {}, status: {} };
  const query = docId
    ? { document: { $: { id: docId }, ...fields } }
    : { costItem: { $: { id: costItemId }, document: fields } };
  try {
    const r: any = await pave(cfg, query);
    const doc = docId ? r?.document : r?.costItem?.document;
    // A document that does not resolve is not a document we may write to.
    if (!doc?.id) return none;
    return {
      qboId: String(doc.qboId ?? ""),
      unknown: false,
      type: String(doc.type ?? ""),
      status: String(doc.status ?? ""),
    };
  } catch {
    return none;
  }
}

const unreadable = () =>
  NextResponse.json(
    {
      error:
        "Could not check whether this document is in QuickBooks, so the change was not made. Try again.",
      qboLocked: true,
    },
    { status: 502 },
  );

/**
 * For a write that changes no money but must still land on a live vendor bill
 * (attaching a PDF): 502 when the document can't be read, 409 when it is not
 * a vendor bill or is void, null when the write may proceed. No QuickBooks test.
 */
export async function requireLiveBill(cfg: PaveConfig, ref: BillRef): Promise<NextResponse | null> {
  const state = await readQboState(cfg, ref);
  if (state.unknown) return unreadable();
  const refusal = liveBillRefusal(state);
  return refusal ? NextResponse.json({ error: refusal }, { status: 409 }) : null;
}

/**
 * The one line every bill/invoice write route runs before it writes:
 *
 *   const lock = await qboLock(cfg, { docId });
 *   if (lock) return lock;
 *
 * A route that changes named lines passes them too — `{ docId, costItemIds }` —
 * and gets a 400 for a line that is not on `docId` (502 if they can't be read).
 * A vendor-bill route passes `billOnly: true` and gets a 409 for a client
 * invoice or a voided bill.
 *
 * Returns a 409 when the document is already in QuickBooks, a 502 when its
 * state could not be read, and `null` when the write may proceed.
 */
export async function qboLock(cfg: PaveConfig, ref: BillRef): Promise<NextResponse | null> {
  if (ref.costItemIds) {
    const docId = (ref.docId ?? "").trim();
    const lines = ref.costItemIds.map((id) => String(id ?? "").trim()).filter(Boolean);
    if (!docId || !lines.length) {
      return NextResponse.json({ error: "docId and the lines to change are required." }, { status: 400 });
    }
    // Fail closed, like the lock itself.
    const stray = await linesOffDocument(cfg, docId, lines);
    if (stray === null) {
      return NextResponse.json(
        { error: "Could not read this bill's lines, so nothing was changed. Try again." },
        { status: 502 },
      );
    }
    if (stray.length) {
      return NextResponse.json(
        { error: `These lines are not on this bill: ${stray.join(", ")}. Nothing was changed.` },
        { status: 400 },
      );
    }
  }
  const state = await readQboState(cfg, ref);
  const { qboId, unknown } = state;
  if (unknown) return unreadable();
  const refusal = ref.billOnly ? liveBillRefusal(state) : null;
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 });
  if (!qboId) return null;
  return NextResponse.json(
    {
      error:
        "This document is already in QuickBooks and can no longer be changed here. Flag it as Needs review so the office can correct it in QuickBooks.",
      qboLocked: true,
      qboId,
    },
    { status: 409 },
  );
}
