/**
 * HOW THE LABOR LIST NESTS, for each "Group by" choice.
 *
 * A group card is the first level. What sits inside it is every OTHER thing an
 * entry has (job, person, cost code), so no heading is ever repeated, and an
 * entry that is not under a heading for one of them says it on its own row.
 * Pure, so the unit suite can pin that every choice shows job, person, cost
 * code and date exactly once.
 */

export type LaborGroup = "none" | "date" | "employee" | "code" | "job";
export type LaborDim = "job" | "person" | "code";
/** A heading level inside a card, top to bottom. */
export type LaborLevel = "employee" | "job" | "code";

const DIM_OF_LEVEL: Record<LaborLevel, LaborDim> = { employee: "person", job: "job", code: "code" };

/** What the card itself stands for (nothing, for Date: the card is the day). */
export function cardDim(mode: LaborGroup): LaborDim | null {
  return mode === "job" ? "job" : mode === "employee" ? "person" : mode === "code" ? "code" : null;
}

/** The headings inside a card, top to bottom. Cost code is always last. */
export function levelsFor(mode: LaborGroup): LaborLevel[] {
  switch (mode) {
    case "job":
      return ["employee", "code"];
    case "code":
      return ["job"];
    case "employee":
      return ["job"];
    case "date":
      return [];
    default:
      return ["job", "employee", "code"];
  }
}

/** What each entry row must say itself: whatever no heading above it names. */
export function rowShows(mode: LaborGroup): Record<LaborDim, boolean> {
  const named = new Set<LaborDim>(levelsFor(mode).map((l) => DIM_OF_LEVEL[l]));
  const c = cardDim(mode);
  if (c) named.add(c);
  return { job: !named.has("job"), person: !named.has("person"), code: !named.has("code") };
}

/** The phone and the page say a row's pay rate itself once a heading no longer holds it. */
export function rowShowsRate(mode: LaborGroup): boolean {
  const s = rowShows(mode);
  return s.person || s.code;
}
