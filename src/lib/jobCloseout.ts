/**
 * A job's Closeout checklist (owner, 2026-12-13) — the Jobs page's Closeout
 * tab, beside the Punch List. One `CloseoutState` per job in the companion DB
 * (`job_closeouts`); nothing here is written to JobTread.
 *
 * Each item: done, a date, and who ticked it. "Final lien waivers" also ticks
 * itself when every tracked vendor on the job has an unconditional waiver on
 * its last bill (lib/lienWaivers `finalWaivers`, worked out by the route).
 * Eleven months after the warranty start date the warnings inbox says to book
 * the one-year walk-through, until that item is ticked. Pure. Unit-tested.
 */

export const CLOSEOUT_ITEMS = [
  { key: "punch", label: "Final punch list done" },
  { key: "inspection", label: "Final inspection passed" },
  { key: "waivers", label: "Final lien waivers from every sub and supplier" },
  { key: "warranty-letter", label: "Warranty letter sent" },
  { key: "warranty-start", label: "Warranty start date" },
  { key: "house-manual", label: "House manual published" },
  { key: "final-invoice", label: "Deposit used up and final invoice sent" },
  { key: "photos", label: "Closeout photos taken" },
  { key: "walkthrough", label: "One-year walk-through booked" },
] as const;
export type CloseoutKey = (typeof CLOSEOUT_ITEMS)[number]["key"];
const KEYS = new Set<string>(CLOSEOUT_ITEMS.map((i) => i.key));

export type CloseoutItem = { done: boolean; date: string; by: string; at: string };
export type CloseoutState = {
  /** The job's name when last saved, for the warning's wording. */
  jobName: string;
  items: Partial<Record<CloseoutKey, CloseoutItem>>;
};
export type CloseoutOp = { op: "set"; key: CloseoutKey; done: boolean; date: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const emptyCloseout = (): CloseoutState => ({ jobName: "", items: {} });

/** A stored value as a CloseoutState. Unknown shapes read as empty. */
export function asCloseoutState(v: unknown): CloseoutState {
  const o = (v && typeof v === "object" ? v : {}) as { jobName?: unknown; items?: unknown };
  const items: CloseoutState["items"] = {};
  if (o.items && typeof o.items === "object")
    for (const [k, raw] of Object.entries(o.items as Record<string, unknown>)) {
      if (!KEYS.has(k) || !raw || typeof raw !== "object") continue;
      const i = raw as Record<string, unknown>;
      items[k as CloseoutKey] = {
        done: i.done === true,
        date: typeof i.date === "string" && DATE.test(i.date) ? i.date : "",
        by: String(i.by ?? ""),
        at: String(i.at ?? ""),
      };
    }
  return { jobName: typeof o.jobName === "string" ? o.jobName : "", items };
}

/** An op from the browser, checked. Null when it is not one. */
export function asCloseoutOp(v: unknown): CloseoutOp | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (o.op !== "set" || typeof o.key !== "string" || !KEYS.has(o.key)) return null;
  const date = typeof o.date === "string" ? o.date : "";
  if (date && !DATE.test(date)) return null;
  return { op: "set", key: o.key as CloseoutKey, done: o.done === true, date };
}

/** The state after one op, stamped with who and when. */
export function applyCloseoutOp(s: CloseoutState, op: CloseoutOp, by: string, at: string): CloseoutState {
  const items = { ...s.items };
  if (!op.done && !op.date) delete items[op.key];
  else items[op.key] = { done: op.done, date: op.date, by, at };
  return { ...s, items };
}

/** The date `months` after `iso` ("YYYY-MM-DD"), clamped to the month's end. */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** Months after the warranty start that the walk-through warning shows. */
export const WALKTHROUGH_MONTHS = 11;

/**
 * The walk-through warning for one job, or null: the warranty start date is
 * set, 11 months have passed, and the walk-through is not ticked.
 */
export function walkthroughFinding(
  jobId: string,
  s: CloseoutState,
  todayIso: string,
): { key: string; kind: string; subject: string; title: string; link: string } | null {
  const start = s.items["warranty-start"]?.date ?? "";
  if (!start || s.items.walkthrough?.done) return null;
  if (addMonths(start, WALKTHROUGH_MONTHS) > todayIso) return null;
  const job = s.jobName || "this job";
  return {
    key: jobId,
    kind: "walkthrough",
    subject: job,
    title: `Book the one-year walk-through for ${job}`,
    link: `/jobs-hub?jobId=${encodeURIComponent(jobId)}`,
  };
}
