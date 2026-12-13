/**
 * SPLIT ONE BILL LINE INTO TWO JOINED LINES. Both keep the original unit price,
 * and their quantities always add up to the original quantity, so the pair
 * always totals the original line. Change one quantity and the other takes the
 * rest. A one-each line splits into 0.5 and 0.5; a 10-each line into 5 and 5.
 *
 * Quantities are kept to four decimal places, so a third of a unit still adds
 * back up to the whole.
 */
const PLACES = 1e4;
export const roundQty = (n: number) => Math.round(n * PLACES) / PLACES;

/** The even split. Null when there is nothing to split. */
export function evenSplit(total: number): { first: number; second: number } | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  const first = roundQty(total / 2);
  const second = roundQty(total - first);
  if (first <= 0 || second <= 0) return null;
  return { first, second };
}

/**
 * The other line's quantity once one line's quantity box reads `typed`.
 * Null while the box holds something the pair cannot take: not a number, zero
 * or less, or the whole quantity or more (each line keeps some).
 */
export function otherQty(total: number, typed: string): number | null {
  if (typed.trim() === "") return null;
  const q = roundQty(Number(typed));
  if (!Number.isFinite(q) || q <= 0) return null;
  const rest = roundQty(total - q);
  return rest > 0 ? rest : null;
}

/**
 * A line's cost in whole cents, as JobTread stores it: it rounds quantity ×
 * unit price to the cent, halves up (live probe 2026-12-10: 0.5 × $133.97 is
 * stored as $66.99). Split a $133.97 line into two 0.5 lines at one price and
 * JobTread holds $133.98.
 */
export function lineCents(qty: number, unit: number): number {
  const raw = roundQty(qty) * Math.round(unit * 100);
  return Math.round(Math.round(raw * 1e6) / 1e6);
}

/**
 * What each line of a split pair costs, in cents, so the two always add up to
 * the original line to the cent. The first line keeps the vendor's price and
 * JobTread rounds it; the second takes exactly what is left. `secondUnit` is
 * the price that makes JobTread store that: the shared price, nudged by a
 * fraction of a cent when the halves do not land on whole cents (JobTread
 * keeps a price to many decimals).
 */
export function pairCents(
  totalQty: number,
  unit: number,
  firstQty: number,
): { total: number; first: number; second: number; secondQty: number; secondUnit: number } {
  const total = lineCents(totalQty, unit);
  const first = lineCents(firstQty, unit);
  const second = total - first;
  const secondQty = roundQty(totalQty - firstQty);
  return { total, first, second, secondQty, secondUnit: secondQty > 0 ? second / 100 / secondQty : 0 };
}

/**
 * Split pairs on a SAVED bill. Once saved, a split is two ordinary JobTread
 * lines, so find them again: same name, and the later line's own quantity at
 * the first line's price comes to its cost within a cent (pairCents nudges the
 * second price by a fraction of a cent). Returns the line indexes in display
 * order: each group's lines together, in the bill's order.
 *
 * ponytail: matched by name and price, so two genuinely separate lines with
 * the same name and price also show joined. Store the pair at Save if that
 * ever misleads.
 */
export function splitGroups(
  lines: { name?: string | null; quantity?: number | null; unitCost?: number | null }[],
): number[][] {
  const same = (a: (typeof lines)[number], b: (typeof lines)[number]) => {
    const name = (a.name ?? "").trim();
    if (!name || name !== (b.name ?? "").trim()) return false;
    if (a.unitCost == null || b.unitCost == null || !b.quantity) return false;
    return Math.abs(b.quantity * a.unitCost - b.quantity * b.unitCost) <= 0.011;
  };
  const groups: number[][] = [];
  lines.forEach((l, i) => {
    const g = groups.find((g) => same(lines[g[0]], l));
    if (g) g.push(i);
    else groups.push([i]);
  });
  return groups;
}
