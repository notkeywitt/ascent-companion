/**
 * NEEDS ATTENTION, SORTED BY HOW SOON IT MATTERS (owner, 2026-12-15).
 *
 * Still one row per kind. Each row lands in one of three tiers; Home's bar,
 * its side sheet and the warnings page all read these rules, so a kind sits in
 * the same tier everywhere. Pure: no reads, no clock (`now` is passed in).
 *
 * A row's tier starts from what kind of work it is, then moves up when it has
 * waited too long:
 *   • "Needs action today": a warning marked as an error, a queue that holds
 *     up cash or orders (invoices to log, requisitions, bills stuck before JobTread), or anything in Watch
 *     & review whose oldest item is 14 days old or more.
 *   • "Watch & review": the ordinary warnings, and any Housekeeping row whose
 *     oldest item is 30 days old or more.
 *   • "Housekeeping": notes (severity info) and routine cleanup.
 */

export type Tier = "urgent" | "review" | "housekeeping";

export const TIERS: { key: Tier; label: string; short: string }[] = [
  { key: "urgent", label: "Needs action today", short: "action today" },
  { key: "review", label: "Watch & review", short: "to review" },
  { key: "housekeeping", label: "Housekeeping", short: "housekeeping" },
];

/** Queues that hold up cash or orders (invoices to log, requisitions, bills that can't reach JobTread). */
const URGENT_KEYS = new Set(["to-log", "requisitions", "stuck"]);
/** Routine cleanup: rows that are never urgent on their own. */
const HOUSEKEEPING_KEYS = new Set(["w:coi-no-expiry", "bill-deletions"]);

export const URGENT_DAYS = 14;
export const STALE_DAYS = 30;
const SHOW_OLDEST_DAYS = 7;

/** The part of an attention row that triage reads. */
export interface TriageRow {
  key: string;
  count: number;
  /** The worst severity among a warnings row's items. A work queue has none. */
  severity?: "error" | "warning" | "info";
  /** Items first seen in the last 24 hours. */
  newToday?: number;
  /** Whole days since the oldest item was first seen. */
  oldestDays?: number;
}

export function tierOf(r: TriageRow): Tier {
  if (r.severity === "error" || URGENT_KEYS.has(r.key)) return "urgent";
  const days = r.oldestDays ?? 0;
  if (r.severity === "info" || HOUSEKEEPING_KEYS.has(r.key)) return days >= STALE_DAYS ? "review" : "housekeeping";
  return days >= URGENT_DAYS ? "urgent" : "review";
}

/** "4 new today", else "oldest 18d" once something is a week old, else "". */
export function ageNote(r: Pick<TriageRow, "newToday" | "oldestDays">): string {
  if (r.newToday && r.newToday > 0) return `${r.newToday} new today`;
  if (r.oldestDays !== undefined && r.oldestDays >= SHOW_OLDEST_DAYS) return `oldest ${r.oldestDays}d`;
  return "";
}

export interface TierGroup<T> {
  tier: Tier;
  label: string;
  short: string;
  rows: T[];
  /** Items in the tier (the sum of its rows' counts). */
  count: number;
  newToday: number;
}

/**
 * The non-empty tiers, most urgent first. Inside a tier: most new today, then
 * oldest, then the order the rows came in (money first, lib/homeAttention).
 */
export function triage<T extends TriageRow>(rows: T[]): TierGroup<T>[] {
  const by = new Map<Tier, T[]>();
  for (const r of rows) by.set(tierOf(r), [...(by.get(tierOf(r)) ?? []), r]);
  return TIERS.flatMap((t) => {
    const mine = by.get(t.key);
    if (!mine?.length) return [];
    // Array.prototype.sort is stable, so equal rows keep their money-first order.
    const sorted = [...mine].sort(
      (a, b) => (b.newToday ?? 0) - (a.newToday ?? 0) || (b.oldestDays ?? 0) - (a.oldestDays ?? 0),
    );
    return [
      {
        tier: t.key,
        label: t.label,
        short: t.short,
        rows: sorted,
        count: sorted.reduce((n, r) => n + r.count, 0),
        newToday: sorted.reduce((n, r) => n + (r.newToday ?? 0), 0),
      },
    ];
  });
}
