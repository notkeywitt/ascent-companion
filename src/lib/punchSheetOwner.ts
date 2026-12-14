/**
 * Imported punch lists: the owner's sheet against ours (owner, 2026-12-13).
 *
 * The customer keeps their own punch list. The office's copy (the one the app
 * is linked to, src/lib/punchSheet.ts) holds a tab that mirrors the customer's
 * sheet live (an IMPORTRANGE formula). An admin compares that tab with the
 * app's list item by item, and for each difference picks:
 *
 *   • the owner's value — the app takes it (an `adopt` op), and the usual send
 *     writes it into our sheet;
 *   • ours — recorded as a "keep", and listed under "Update the owner's sheet"
 *     until someone types it into the customer's sheet by hand. The app never
 *     writes the customer's sheet.
 *
 * Items are matched by their title text, not their "#": the customer renumbers
 * and splits items. Pure. Unit-tested in punchSheetOwner.test.ts.
 */

import { detectHeaderRow, dropAppEdits, type AppEdit, type OwnerKeep, type PunchSheetState, type SheetRead } from "@/lib/punchSheet";

export interface OwnerDiff {
  col: number;
  header: string;
  ours: string;
  theirs: string;
  keepKey: string;
  kept: boolean;
  /** Changed in the app (ours is still the app's value). */
  app?: AppEdit;
  /** Changed in the app while the owner's sheet still has the old value: copy it over, nothing to choose. */
  fromApp: boolean;
}

export interface OwnerChanged {
  itemId: string;
  title: string;
  key: string;
  ownerRow: number;
  diffs: OwnerDiff[];
}

export interface OwnerOnly {
  ownerRow: number;
  title: string;
  key: string;
  /** The owner's row in our column order, ready for an `add`. */
  cells: string[];
  keepKey: string;
  kept: boolean;
}

export interface OursOnly {
  itemId: string;
  title: string;
  key: string;
  keepKey: string;
  kept: boolean;
  /** Added in the app: copy it over, nothing to choose. */
  added?: { by: string; at: string };
}

export interface OwnerCompare {
  changed: OwnerChanged[];
  ownerOnly: OwnerOnly[];
  oursOnly: OursOnly[];
  same: number;
  /** "" when the owner's tab reads fine, else why it cannot be compared. */
  problem: string;
  /** App changes the owner's sheet now shows, so the app can forget them. */
  caughtUp: { cells: { itemId: string; col: number }[]; added: string[] };
}

const s = (v: unknown) => (v == null ? "" : String(v));
const squash = (v: string) => s(v).replace(/\s+/g, " ").trim();
const low = (v: string) => squash(v).toLowerCase();

/** "2026-12-03" for a value that reads as a date with a year, else "". */
function day(v: string): string {
  const t = squash(v);
  if (!/\d{4}/.test(t) || !/[/a-z-]/i.test(t)) return "";
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Same value for our purposes: spacing ignored, and "12/3/2026" = "Dec 3, 2026". */
export function sameValue(a: string, b: string): boolean {
  if (squash(a) === squash(b)) return true;
  const da = day(a);
  return Boolean(da) && da === day(b);
}

const words = (v: string) => new Set(low(v).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(Boolean));

/** Share of words two titles have in common (0–1). */
export function titleScore(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

const MATCH_AT = 0.5;

/** Why the owner's tab cannot be read, or "". */
export function ownerTabProblem(read: SheetRead): string {
  // The first filled cell: the tab may start with blank rows (room to tap A1 on a phone).
  const first = read.values.flat().map((v) => s(v).trim()).find(Boolean) ?? "";
  const filledCells = read.values.reduce((n, r) => n + r.filter((v) => s(v).trim()).length, 0);
  if (/^#REF!/.test(first) && filledCells <= 1) {
    return "The owner's copy tab is not connected yet. Open that tab in Google Sheets, click the cell showing #REF! and choose Allow access.";
  }
  if (/^#(REF|N\/A|ERROR)/.test(first) && filledCells <= 1) return `The owner's copy tab shows an error (${first}).`;
  if (filledCells === 0) return "The owner's copy tab is empty.";
  return "";
}

/** The owner's header row: the first of the top 20 holding our title column's header, else the usual guess. */
function ownerHeaderRow(state: PunchSheetState, values: string[][]): number {
  const want = low(state.columns[state.setup.titleCol]?.header ?? "");
  if (want) {
    const i = values.slice(0, 20).findIndex((r) => r.some((v) => low(v) === want));
    if (i >= 0) return i + 1;
  }
  return detectHeaderRow(values);
}

const titleOf = (state: PunchSheetState, cells: string[]) => {
  const { titleCol } = state.setup;
  return squash((titleCol >= 0 ? cells[titleCol] : "") || cells.find((v) => s(v).trim()) || "");
};
const keyOf = (state: PunchSheetState, cells: string[]) => {
  const { keyCol } = state.setup;
  return keyCol >= 0 ? squash(cells[keyCol]) : "";
};

export const cellKeepKey = (itemId: string, col: number) => `cell:${itemId}:${col}`;
export const ownerOnlyKeepKey = (title: string) => `new:${low(title)}`;
export const oursOnlyKeepKey = (itemId: string) => `ours:${itemId}`;

const kept = (keep: OwnerKeep, key: string, theirs: string, ours: string) => {
  const k = keep[key];
  return Boolean(k) && k.t === theirs && k.o === ours;
};

/** The owner's tab against the app's list. */
export function compareOwner(state: PunchSheetState, read: SheetRead, keep: OwnerKeep = {}): OwnerCompare {
  const empty: OwnerCompare = {
    changed: [],
    ownerOnly: [],
    oursOnly: [],
    same: 0,
    problem: "",
    caughtUp: { cells: [], added: [] },
  };
  const problem = ownerTabProblem(read);
  if (problem) return { ...empty, problem };
  if (state.setup.titleCol < 0) return { ...empty, problem: "Pick this list's item column first (Settings)." };

  const headerRow = ownerHeaderRow(state, read.values);
  const headers = (read.values[headerRow - 1] ?? []).map(low);
  // Our column → the owner's column with the same header (else the same place).
  const map = state.columns.map((c) => {
    const at = headers.indexOf(low(c.header));
    return at >= 0 ? at : headers.length ? -1 : c.index;
  });
  if (map[state.setup.titleCol] < 0) {
    return { ...empty, problem: `The owner's copy has no "${state.columns[state.setup.titleCol].header}" column.` };
  }

  const owner: { row: number; cells: string[] }[] = [];
  for (let r = headerRow; r < read.values.length; r++) {
    const raw = read.values[r] ?? [];
    if (!raw.some((v) => s(v).trim())) continue;
    owner.push({ row: r + 1, cells: map.map((m) => (m >= 0 ? s(raw[m]) : "")) });
  }
  const ours = state.items.filter((i) => !i.gone);

  // Match: the same title first, then the closest title (best pairs first).
  const pairs = new Map<string, number>();
  const taken = new Set<number>();
  for (const item of ours) {
    const t = low(titleOf(state, item.cells));
    const at = owner.findIndex((o, n) => !taken.has(n) && low(titleOf(state, o.cells)) === t);
    if (at >= 0) {
      pairs.set(item.id, at);
      taken.add(at);
    }
  }
  const scored: { id: string; at: number; score: number }[] = [];
  for (const item of ours) {
    if (pairs.has(item.id)) continue;
    owner.forEach((o, at) => {
      if (taken.has(at)) return;
      let score = titleScore(titleOf(state, item.cells), titleOf(state, o.cells));
      if (score < MATCH_AT) return;
      if (keyOf(state, item.cells) === keyOf(state, o.cells)) score += 0.01;
      scored.push({ id: item.id, at, score });
    });
  }
  scored.sort((a, b) => b.score - a.score);
  for (const p of scored) {
    if (pairs.has(p.id) || taken.has(p.at)) continue;
    pairs.set(p.id, p.at);
    taken.add(p.at);
  }

  const out: OwnerCompare = { ...empty, caughtUp: { cells: [], added: [] } };
  for (const item of ours) {
    const at = pairs.get(item.id);
    if (at === undefined) {
      const keepKey = oursOnlyKeepKey(item.id);
      out.oursOnly.push({
        itemId: item.id,
        title: titleOf(state, item.cells),
        key: keyOf(state, item.cells),
        keepKey,
        kept: kept(keep, keepKey, "", titleOf(state, item.cells)),
        ...(item.appAdded ? { added: item.appAdded } : {}),
      });
      continue;
    }
    if (item.appAdded) out.caughtUp.added.push(item.id);
    const o = owner[at];
    const diffs: OwnerDiff[] = [];
    for (const col of state.columns) {
      if (col.kind === "hidden" || map[col.index] < 0) continue;
      const mine = s(item.cells[col.index]);
      const theirs = s(o.cells[col.index]);
      const edit = item.appEdits?.[String(col.index)];
      if (sameValue(mine, theirs)) {
        if (edit) out.caughtUp.cells.push({ itemId: item.id, col: col.index });
        continue;
      }
      const keepKey = cellKeepKey(item.id, col.index);
      const app = edit && edit.to === mine ? edit : undefined;
      diffs.push({
        col: col.index,
        header: col.header,
        ours: mine,
        theirs,
        keepKey,
        kept: kept(keep, keepKey, theirs, mine),
        ...(app ? { app } : {}),
        fromApp: Boolean(app && sameValue(app.from, theirs)),
      });
    }
    if (!diffs.length) {
      out.same++;
      continue;
    }
    out.changed.push({ itemId: item.id, title: titleOf(state, item.cells), key: keyOf(state, item.cells), ownerRow: o.row, diffs });
  }
  owner.forEach((o, at) => {
    if (taken.has(at)) return;
    const title = titleOf(state, o.cells);
    const keepKey = ownerOnlyKeepKey(title);
    out.ownerOnly.push({
      ownerRow: o.row,
      title,
      key: keyOf(state, o.cells),
      cells: o.cells,
      keepKey,
      kept: kept(keep, keepKey, o.cells.join("\t"), ""),
    });
  });
  return out;
}

const toCopy = (d: OwnerDiff) => d.kept || d.fromApp;
const oursToCopy = (o: OursOnly) => o.kept || Boolean(o.added);

/**
 * What to type into the owner's sheet: every change made in the app that the
 * owner's sheet does not show yet, and every difference the admin said ours
 * is right on.
 */
export function ownerTodo(c: OwnerCompare) {
  return {
    cells: c.changed.flatMap((ch) => ch.diffs.filter(toCopy).map((d) => ({ ...d, item: ch }))),
    ownerOnly: c.ownerOnly.filter((o) => o.kept),
    oursOnly: c.oursOnly.filter(oursToCopy),
  };
}

/** Differences still waiting for a choice. */
export function openCount(c: OwnerCompare): number {
  return (
    c.changed.reduce((n, ch) => n + ch.diffs.filter((d) => !toCopy(d)).length, 0) +
    c.ownerOnly.filter((o) => !o.kept).length +
    c.oursOnly.filter((o) => !oursToCopy(o)).length
  );
}

/** Forget the app changes the owner's sheet now shows. Returns the same state when there are none. */
export function forgetCaughtUp(state: PunchSheetState, c: OwnerCompare): PunchSheetState {
  const { cells, added } = c.caughtUp;
  if (!cells.length && !added.length) return state;
  return {
    ...state,
    items: state.items.map((i) => {
      const cols = cells.filter((x) => x.itemId === i.id).map((x) => x.col);
      let next = cols.length ? dropAppEdits(i, cols) : i;
      if (added.includes(i.id) && next.appAdded) {
        const { appAdded: _drop, ...rest } = next;
        void _drop;
        next = rest;
      }
      return next;
    }),
  };
}
