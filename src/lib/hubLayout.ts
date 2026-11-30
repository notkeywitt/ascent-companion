/**
 * A hub page's card arrangement (HubTemplate): which column each card sits in,
 * its place in that column, and which cards are hidden. Saved per person and
 * per hub (lib/homeLayoutStore `readHubLayout`). Client-safe: no DB import.
 *
 * The Menu card is not in here: it always sits at the top of the first column.
 */

export interface HubLayout {
  cols: string[][];
  hidden: string[];
}

/**
 * Anything stored → a layout that names each of the page's cards once. An
 * unknown id drops; a card added since the layout was saved joins the end of
 * its default column, shown.
 */
export function normalizeHubLayout(raw: unknown, defaults: string[][]): HubLayout {
  const all = new Set(defaults.flat());
  const seen = new Set<string>();
  const r = (raw && typeof raw === "object" ? raw : {}) as { cols?: unknown; hidden?: unknown };
  const saved = Array.isArray(r.cols) ? r.cols : [];
  const cols = defaults.map((_, i) => {
    const col = Array.isArray(saved[i]) ? (saved[i] as unknown[]) : [];
    const out: string[] = [];
    for (const id of col) {
      if (typeof id === "string" && all.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  });
  defaults.forEach((col, i) => col.forEach((id) => !seen.has(id) && cols[i].push(id)));
  const hidden = Array.isArray(r.hidden) ? r.hidden.filter((id): id is string => all.has(id as string)) : [];
  return { cols, hidden: [...new Set(hidden)] };
}

/** Move a card one place up (-1) or down (1) inside its column. */
export function moveInColumn(l: HubLayout, id: string, by: -1 | 1): HubLayout {
  const cols = l.cols.map((col) => {
    const i = col.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= col.length) return col;
    const next = [...col];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  return { ...l, cols };
}

/** Move a card to the bottom of another column. */
export function moveToColumn(l: HubLayout, id: string, to: number): HubLayout {
  if (to < 0 || to >= l.cols.length || l.cols[to].includes(id)) return l;
  const cols = l.cols.map((col, i) => (i === to ? [...col, id] : col.filter((x) => x !== id)));
  return { ...l, cols };
}

/** A posted layout, made safe to store: short ids, small lists, nothing else. */
export function cleanHubLayout(raw: unknown): HubLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { cols?: unknown; hidden?: unknown };
  const ids = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[a-z0-9-]{1,40}$/.test(x)).slice(0, 40) : [];
  if (!Array.isArray(r.cols) || r.cols.length > 6) return null;
  return { cols: r.cols.map(ids), hidden: ids(r.hidden) };
}
