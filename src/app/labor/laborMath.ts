/**
 * LABOR MONEY MATH, in whole cents and whole minutes.
 *
 * JobTread stores each time entry's cost (minutes x the pay type's rate) and
 * the rate it used. The Labor card used to add those dollar amounts as plain
 * decimals and show hours rounded to one decimal, so "2 hrs 13 min at $75/h"
 * read "2.2 hrs ... $166.25" and looked $1.25 wrong. Nothing was wrong with the
 * dollars: the rounded hours hid the extra minutes. Hours now show as hours and
 * minutes, and every total is added in cents so a group's total is always the
 * sum of its rows.
 *
 * Pure, so laborMath.test.ts pins it.
 */

export const toCents = (dollars: number | null | undefined): number =>
  Number.isFinite(dollars as number) ? Math.round((dollars as number) * 100) : 0;

/** Whole minutes in an hours figure (JobTread keeps entries to the minute). */
export const toMinutes = (hours: number | null | undefined): number =>
  Number.isFinite(hours as number) ? Math.round((hours as number) * 60) : 0;

interface Money {
  hours: number;
  cost: number;
  hourlyRate?: number | null;
}

/** A group's dollars: each entry rounded to the cent first, then added as cents. */
export function sumCost(rows: Money[]): number {
  return rows.reduce((a, e) => a + toCents(e.cost), 0) / 100;
}

/** A group's hours: added as whole minutes, so 2.2167 + 1.4 never drifts. */
export function sumHours(rows: Money[]): number {
  return rows.reduce((a, e) => a + toMinutes(e.hours), 0) / 60;
}

/** "8 hrs 18 min", "2 hrs 13 min", "1 hr", "45 min". Exact to the minute. */
export function laborHours(hours: number): string {
  const total = toMinutes(hours);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hPart = h === 1 ? "1 hr" : `${h} hrs`;
  if (h === 0) return `${m} min`;
  return m === 0 ? hPart : `${hPart} ${m} min`;
}

/** What hours x rate comes to, in cents, from whole minutes. */
export function expectedCents(hours: number, rate: number | null | undefined): number {
  return Math.round((toMinutes(hours) * toCents(rate)) / 60);
}

/**
 * Does the entry's stored amount agree with its hours x its rate? Returns a
 * plain-English note when it is off by more than a cent, else null. A $0 entry
 * (sick time, unpaid) with no rate is fine. Nothing is changed in JobTread.
 */
export function rateMismatch(e: Money): string | null {
  const rate = e.hourlyRate;
  if (!rate) return toCents(e.cost) !== 0 ? "Has a dollar amount but no pay rate" : null;
  const diff = toCents(e.cost) - expectedCents(e.hours, rate);
  if (Math.abs(diff) <= 1) return null;
  const amt = `$${(Math.abs(diff) / 100).toFixed(2)}`;
  return `Amount is ${amt} ${diff > 0 ? "more" : "less"} than hours × rate`;
}
