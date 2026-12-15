/**
 * NEEDS ATTENTION, SORTED BY HOW SOON IT MATTERS (owner, 2026-12-15).
 *
 * Still one row per kind. Each WARNING ITEM gets a tier of its own
 * (`itemTier`); a kind's row sits in the tier of its most pressing item, and
 * its count there is only the items in that tier. So 3 real invoice problems
 * among 59 show as "3", not "59" (owner, 2026-12-15: one error had dragged all
 * 59 into Needs action today). Home's bar, its side sheet and the warnings page
 * all read these rules. Pure: no reads, no clock (ages are passed in).
 *
 *   • "Needs action today": an item marked as an error (or that the Mac check
 *     confirmed), a queue that holds up cash or orders (requisitions,
 *      bills that can't reach JobTread), or an ordinary warning
 *     14 days old or more.
 *   • "Watch & review": the ordinary warnings, and housekeeping 30 days old or
 *     more.
 *   • "Housekeeping": notes (severity info), routine cleanup, and invoice
 *     problems the Mac check read as probably fine.
 *
 * Invoice problems never move up by age: they belong to a billing month and
 * matter by its send date, not by how long ago they were first spotted.
 */

export type Tier = "urgent" | "review" | "housekeeping";

export const TIERS: { key: Tier; label: string; short: string }[] = [
  { key: "urgent", label: "Needs action today", short: "action today" },
  { key: "review", label: "Watch & review", short: "to review" },
  { key: "housekeeping", label: "Housekeeping", short: "housekeeping" },
];

/** Queues that hold up cash or orders. */
const URGENT_KEYS = new Set(["requisitions", "stuck"]);
/** Routine cleanup: never urgent on its own. */
const HOUSEKEEPING_KEYS = new Set(["bill-deletions"]);
const HOUSEKEEPING_SOURCES = new Set(["coi-no-expiry"]);
/** Kinds whose items never move up by age. */
const NO_AGING = new Set(["invoice-review"]);

export const URGENT_DAYS = 14;
export const STALE_DAYS = 30;
const SHOW_OLDEST_DAYS = 7;

/** One warning item, as tiering reads it. */
export interface TriageItem {
  source: string;
  severity?: string;
  /** Whole days since it was first seen. */
  ageDays: number;
  /** The Mac check's reading of an invoice problem, when it has one. */
  verdict?: string | null;
  /** An invoice problem's tier from the Checks page's own lists
   *  (lib/invoiceReview/current.ts). Wins over everything above. */
  tier?: Tier | null;
}

export function itemTier(i: TriageItem): Tier {
  if (i.tier) return i.tier;
  if (i.verdict === "probably-fine") return "housekeeping";
  if (i.verdict === "confirmed" || i.severity === "error") return "urgent";
  const aging = !NO_AGING.has(i.source);
  if (i.severity === "info" || HOUSEKEEPING_SOURCES.has(i.source))
    return aging && i.ageDays >= STALE_DAYS ? "review" : "housekeeping";
  return aging && i.ageDays >= URGENT_DAYS ? "urgent" : "review";
}

export type TierSplit = Record<Tier, number>;

/** How many of a kind's items land in each tier. */
export function splitItems(items: TriageItem[]): TierSplit {
  const s: TierSplit = { urgent: 0, review: 0, housekeeping: 0 };
  for (const i of items) s[itemTier(i)] += 1;
  return s;
}

const DAY = 86_400_000;

/**
 * A kind's triage facts from its items: how many land in each tier, how many
 * were first seen in the last 24 hours, and the oldest one's age in days.
 * Home (lib/homeAttention) and the warnings page both build their rows here.
 */
export function kindFacts(
  items: { source: string; severity?: string; firstSeenAt: string; verdict?: string | null; tier?: Tier | null }[],
  now: number,
): { split: TierSplit; newToday: number; oldestDays: number } {
  const ages = items.map((i) => Math.max(0, now - Date.parse(i.firstSeenAt)) || 0);
  return {
    split: splitItems(items.map((i, n) => ({ ...i, ageDays: Math.floor(ages[n] / DAY) }))),
    newToday: ages.filter((a) => a < DAY).length,
    oldestDays: Math.floor(Math.max(0, ...ages) / DAY),
  };
}

/** The part of an attention row that triage reads. */
export interface TriageRow {
  key: string;
  count: number;
  /** Warnings rows: their items by tier. A work queue has none. */
  split?: TierSplit;
  /** Items first seen in the last 24 hours. */
  newToday?: number;
  /** Whole days since the oldest item was first seen. */
  oldestDays?: number;
}

export function tierOf(r: TriageRow): Tier {
  if (r.split) return TIERS.find((t) => r.split![t.key] > 0)?.key ?? "housekeeping";
  if (URGENT_KEYS.has(r.key)) return "urgent";
  if (HOUSEKEEPING_KEYS.has(r.key)) return "housekeeping";
  return "review";
}

/** The row's count in its own tier: the items that put it there. */
export function tierCount(r: TriageRow): number {
  return r.split ? r.split[tierOf(r)] : r.count;
}

/** "3 need action · 56 to review · 12 housekeeping" when a kind spans tiers, else "". */
export function splitNote(r: TriageRow): string {
  if (!r.split) return "";
  const parts = [
    r.split.urgent && `${r.split.urgent} need action`,
    r.split.review && `${r.split.review} to review`,
    r.split.housekeeping && `${r.split.housekeeping} housekeeping`,
  ].filter(Boolean);
  return parts.length > 1 ? parts.join(" · ") : "";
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
  /** Items in the tier (each row's `tierCount`). */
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
        count: sorted.reduce((n, r) => n + tierCount(r), 0),
        newToday: sorted.reduce((n, r) => n + (r.newToday ?? 0), 0),
      },
    ];
  });
}
