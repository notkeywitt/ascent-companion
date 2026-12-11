/**
 * The tracking-sheet month close — the rules. Client-safe and pure; pinned by
 * `monthClose.test.ts`.
 *
 * A wired job's month closes when its tracking sheet's CURRENT INVOICE is
 * copied into the next free record block (Apps Script op `finalize`). The
 * preview (`/api/month-close`) decides, per sheet, whether the close copies,
 * leaves a block that already holds the month, or skips a broken sheet. These
 * functions make that decision; the route only gathers the facts.
 *
 * Two month labels, one month apart:
 *   - the Labor tab's A1 names the BILLING month's labor file: "October '26 Labor";
 *   - a record block is named for the INVOICING month: October files as
 *     "November '26" (`_tsInvoicePeriodOf` in ascent-appscript TrackingSheets.js).
 */
import { readLabor, type Grid } from "@/lib/invoiceReview/sheetCompare";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE_RE = /^\d{2} \d{2} \d{2}$/;

export function isYm(v: unknown): v is string {
  return typeof v === "string" && YM.test(v);
}

/** "2026-10" → "2026-11". */
export function nextMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** "2026-10" → "2026-09". */
export function prevMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** "2026-10" → "October '26", the way the sheets write a month. */
export function shortMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} '${String(y).slice(-2)}` : ym;
}

/** The label the record block for billing month `ym` carries: "2026-10" → "November '26". */
export function recordsLabel(ym: string): string {
  return isYm(ym) ? shortMonth(nextMonth(ym)) : ym;
}

/** The label the Labor tab's A1 must show for billing month `ym`: "October '26 Labor". */
export function laborLabel(ym: string): string {
  return `${shortMonth(ym)} Labor`;
}

// ---------------------------------------------------------------- labor month

/** How far the Labor tab's hours may sit from JobTread's: rounding only. */
const LABOR_HOURS_SLACK = 0.05;

export interface LaborMonthCheck {
  ok: boolean;
  /** What A1 shows now. */
  label: string;
  problems: string[];
}

const norm = (s: string) => s.replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** "10/1/2026" → "2026-10"; anything else → null. */
function ymOfDate(v: unknown): string | null {
  const m = String(v ?? "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[1].padStart(2, "0")}`;
}

/**
 * Does the sheet's Labor tab hold billing month `ym`? `labor` is the tab's
 * display values from A1 (`readTrackingSheet`). The tab pulls one month's labor
 * file by IMPORTRANGE, and a person points its A1 at that file by hand, so a
 * sheet can hold this month's bills beside another month's labor. Two checks:
 * A1 names the month's file, and every row's first and last work date falls
 * inside the month.
 *
 * With `jtHours` (JobTread's hours on the job for the month) a third check:
 * the tab's hours must match, or the close would save stale or missing labor.
 * A tab that lost its link to the labor file shows #REF! and no rows, which
 * passes the first two checks; this one catches it. `null` = JobTread could
 * not be read, so nothing can be checked and the close waits.
 */
export function checkLaborMonth(labor: Grid | null | undefined, ym: string, jtHours?: number | null): LaborMonthCheck {
  if (!labor || labor.length === 0) {
    return { ok: false, label: "", problems: ["The sheet has no Labor tab."] };
  }
  const label = String(labor[0]?.[0] ?? "").trim();
  const want = laborLabel(ym);
  const problems: string[] = [];
  if (!label) problems.push(`Labor tab A1 is empty. Point it at "${want}".`);
  else if (norm(label) !== norm(want)) problems.push(`Labor tab A1 points at "${label}", not "${want}".`);

  const month = shortMonth(ym).replace(/ '\d\d$/, "");
  const outside: string[] = [];
  for (let r = 1; r < labor.length; r++) {
    const code = String(labor[r]?.[0] ?? "").trim();
    if (!CODE_RE.test(code)) continue;
    for (const c of [2, 3]) {
      const d = labor[r]?.[c];
      const dym = ymOfDate(d);
      if (dym && dym !== ym) {
        outside.push(`row ${r + 1} (${code}) ${String(d).trim()}`);
        break;
      }
    }
  }
  if (outside.length) {
    const shown = outside.slice(0, 3).join("; ");
    problems.push(
      `Labor tab has work outside ${month}: ${shown}${outside.length > 3 ? ` and ${outside.length - 3} more` : ""}.`,
    );
  }
  if (jtHours === null) {
    problems.push("Could not read JobTread's labor to check the Labor tab. Try again.");
  } else if (jtHours !== undefined) {
    const tab = readLabor(labor);
    // The tab shows each code's hours to 2 places; their sum can drift a few hundredths from JobTread's.
    if (Math.abs(tab.hoursTotal - jtHours) > LABOR_HOURS_SLACK) {
      const err = tab.errors.find((e) => /#REF!/.test(e));
      problems.push(
        err && tab.hoursTotal === 0
          ? `The Labor tab cannot read the labor file (${err}). Open the sheet and allow access if it asks, then close.`
          : `The Labor tab has ${tab.hoursTotal} hours; JobTread has ${Math.round(jtHours * 100) / 100} for ${month}. Re-run the month's Labor Report, then close.`,
      );
    }
  }
  return { ok: problems.length === 0, label, problems };
}

// ---------------------------------------------------------------- one sheet

/** What a finalize dry run reports about the block the copy would land in. */
export interface FinalizeDryRun {
  mode?: string;
  overwroteValues?: boolean;
  monthLabel?: string;
  targetRange?: string;
  labelCell?: string;
  blocksRemaining?: number;
}

/**
 * "keep" when the sheet already has a block for the month that holds figures:
 * a copy would replace a record, so the block is left as it is. "copy"
 * otherwise (a free block, or a labelled block that is still empty).
 */
export function planCopy(dry: FinalizeDryRun): "keep" | "copy" {
  return dry.mode === "overwrote-existing-month-block" && dry.overwroteValues === true ? "keep" : "copy";
}

export type SheetAction =
  /** Refresh the bills from JobTread, then copy CURRENT INVOICE into a block. */
  | "copy"
  /** The month's block already holds figures: leave it. The job counts as closed. */
  | "filed"
  /** Something is wrong with this sheet: name it, close the others. */
  | "skip";

export interface SheetPlanInput {
  /** The sheet is wired to more than one job. */
  shared: boolean;
  /** `readTrackingSheet` failed. */
  readError?: string;
  /** The finalize dry run failed (no free block, renamed tab, …). */
  finalizeError?: string;
  dry?: FinalizeDryRun;
  labor: LaborMonthCheck;
}

export interface SheetPlan {
  action: SheetAction;
  /** Why it skips, or what to know. Empty for a clean copy. */
  reasons: string[];
}

export function planSheet(i: SheetPlanInput): SheetPlan {
  if (i.shared) {
    return { action: "skip", reasons: ["This sheet is wired to more than one job. Wire it to one job."] };
  }
  const broken = [i.readError, i.finalizeError].filter((e): e is string => !!e);
  if (broken.length) return { action: "skip", reasons: broken };
  if (!i.dry) return { action: "skip", reasons: ["The sheet's record blocks could not be read."] };
  if (planCopy(i.dry) === "keep") {
    return {
      action: "filed",
      reasons: [`"${i.dry.monthLabel ?? ""}" already holds figures. It stays as it is.`],
    };
  }
  if (!i.labor.ok) return { action: "skip", reasons: i.labor.problems };
  const reasons: string[] = [];
  if (i.dry.mode === "overwrote-existing-month-block") {
    reasons.push(`"${i.dry.monthLabel ?? ""}" is labelled but empty. The copy fills it.`);
  }
  if (typeof i.dry.blocksRemaining === "number" && i.dry.blocksRemaining <= 1) {
    reasons.push(
      i.dry.blocksRemaining <= 0
        ? "This is the sheet's last free record block."
        : "One free record block is left after this one.",
    );
  }
  return { action: "copy", reasons };
}

/**
 * Why a sync's answer must stop a copy, or "": a cost code with money that has
 * no column on the sheet, or a column that lost its formulas, never reaches
 * CURRENT INVOICE, so the record would be short by that much.
 */
export function syncLosses(s: Record<string, unknown>): string {
  const list = [...((s.unmatched as { csi?: string; amount?: number }[]) ?? []), ...((s.deadColumns as { csi?: string; amount?: number }[]) ?? [])];
  if (!list.length) return "";
  const total = Math.round(list.reduce((t, c) => t + (Number(c.amount) || 0), 0) * 100) / 100;
  return (
    `${list.map((c) => c.csi).join(", ")} ($${total.toFixed(2)}) would not reach the sheet: ` +
    "the code has no column on the Sub/Vendor Invoices tab, or its column lost its formulas. Fix the sheet, then close."
  );
}

// ---------------------------------------------------------------- the month

/**
 * How far the month's close has got: a job is closed once its block is filed
 * (stamped `finalize`, or found already holding the month).
 */
export function closeProgress(jobIds: string[], closed: Set<string>): { closed: number; total: number; done: boolean } {
  const n = jobIds.filter((id) => closed.has(id)).length;
  return { closed: n, total: jobIds.length, done: jobIds.length > 0 && n === jobIds.length };
}

/**
 * The issue dates that make a client invoice billing month `ym`'s: the month's
 * last day (the office's date rule) up to, not including, the next month's last
 * day. `from` inclusive, `before` exclusive. Matches the date part of
 * `_misInvoiceInMonth` in ascent-appscript MonthlyInvoicingSummary.js, which
 * decides the Invoice Status cards. "2026-10" → 2026-10-31 to before 2026-11-30.
 */
export function invoiceDateWindow(ym: string): { from: string; before: string } {
  const last = (v: string) => {
    const [y, m] = v.split("-").map(Number);
    return `${v}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  };
  return { from: last(ym), before: last(nextMonth(ym)) };
}

/**
 * The wired jobs that must close month `ym` before the sheets move on: those
 * with a client invoice for the month. A job with none (a finished job, a quiet
 * one) has nothing to file and never appears on Invoice Status, so it must not
 * hold the month. `invoiced` null means JobTread could not be read: then every
 * job holds it, as before.
 */
export function jobsHoldingMonth<J extends { jtJobId: string }>(jobs: J[], invoiced: Set<string> | null): J[] {
  return invoiced ? jobs.filter((j) => invoiced.has(j.jtJobId)) : jobs;
}

/**
 * A hub action that writes a tracking sheet runs only for the sheets' month.
 * A later month is not open yet. An earlier month is closed and its record
 * block stays as filed, except on a sheet the close skipped: `filed` false
 * lets that one sheet close the month just before the sheets' month late.
 * Returns why the write is unavailable, or "" when it may run.
 */
export function sheetWriteBlocked(hubYm: string, sheetsYm: string, filed?: boolean): string {
  if (!isYm(hubYm) || !isYm(sheetsYm) || hubYm === sheetsYm) return "";
  if (hubYm > sheetsYm) {
    return `The tracking sheets are on ${shortMonth(sheetsYm)}. ${shortMonth(hubYm)} opens when ${shortMonth(sheetsYm)} closes.`;
  }
  if (filed === false && hubYm === prevMonth(sheetsYm)) return "";
  return `${shortMonth(hubYm)} is closed on the tracking sheets. Its record block stays as filed.`;
}

/**
 * Home's billing month set to a month the sheets have closed: the warning to
 * show, or "". New bills file into Home's month, and a bill filed into a closed
 * month is not in that month's record block.
 */
export function closedMonthWarning(ym: string, sheetsYm: string): string {
  if (!isYm(ym) || !isYm(sheetsYm) || ym >= sheetsYm) return "";
  return `${shortMonth(ym)} is closed on the tracking sheets. A bill filed into it is not in its record block.`;
}

/**
 * The month the sheets should be on when the stored month has fallen behind:
 * the month before Home's billing month. Null when the stored month is not
 * behind it. One-time catch-up; after it, only the close moves the month.
 */
export function sheetsCatchUp(sheetsYm: string, homeYm: string): string | null {
  if (!isYm(sheetsYm) || !isYm(homeYm)) return null;
  const want = prevMonth(homeYm);
  return sheetsYm < want ? want : null;
}
