/**
 * Imported punch lists (owner, 2026-12-04): a Google Sheet the office copied
 * from a customer, brought into the app so the crew can work it on a phone.
 *
 * THE APP HOLDS A WORKING COPY. Each item keeps two sets of cell values:
 *
 *   cells — what the app shows now (the crew's edits land here at once)
 *   base  — what the linked sheet held the last time the two agreed
 *
 * A cell whose `cells` differs from its `base` is waiting to be sent to the
 * sheet (`pendingWrites`). A pull from the sheet (`mergePull`) compares three
 * values per cell — sheet, base, app — and takes the sheet's value only where
 * the app has not changed it. Where both changed, the app keeps its value and
 * the item carries a conflict ("the sheet says …") for someone to settle.
 *
 * Columns are counted from 0 (A = 0), sheet rows from 1, as in the sheet.
 *
 * Pure. Unit-tested in punchSheet.test.ts. The routes are
 * src/app/api/punch-list/sheets/**; the Apps Script side is PunchSheets.js.
 */

export type ColumnKind = "text" | "long" | "choice" | "date" | "hidden";

export interface SheetColumn {
  index: number;
  header: string;
  kind: ColumnKind;
  /** The dropdown's choices, for a `choice` column. */
  options: string[];
}

/** Which column plays which part. -1 = none. */
export interface SheetSetup {
  /** 1-based sheet row holding the headers. Items start under it. */
  headerRow: number;
  /** The item's name, shown as each card's heading. */
  titleCol: number;
  /** A column whose value names the row ("#"), so a row moved in the sheet still matches. */
  keyCol: number;
  /** Group the list by this column (a section or area). */
  groupCol: number;
  /** The item's status. */
  statusCol: number;
  /** Status values that mean the item is finished. */
  doneValues: string[];
  /** Filled with today's date when the status turns to a finished value. */
  closedDateCol: number;
}

export interface SheetItem {
  id: string;
  /** The key column's value at the last sync ("" when there is no key column). */
  key: string;
  /** The sheet row last seen. 0 = added in the app, not in the sheet yet. */
  row: number;
  cells: string[];
  base: string[];
  /** Column → what the sheet says, where the sheet and the app both changed it. */
  conflicts?: Record<string, string>;
  /** JobTread user ids of the crew on this item. */
  crew: string[];
  /** The JobTread to-do made from this item. */
  taskId?: string;
  /** The row is no longer in the sheet. */
  gone?: boolean;
  /** Who last changed the status ("sheet" = it came in from the sheet), and when. */
  statusBy?: string;
  statusAt?: string;
  /**
   * Cells changed in the app (column → the value before, the value now, who,
   * when), so the admin knows what to copy into the owner's own sheet
   * (src/lib/punchSheetOwner.ts). Dropped when the sheet or the owner's value
   * replaces the cell, or once the owner's sheet shows the same value.
   */
  appEdits?: Record<string, AppEdit>;
  /** The item was added in the app, and the owner's sheet does not have it yet. */
  appAdded?: { by: string; at: string };
  updatedAt: string;
  updatedBy: string;
}

export interface AppEdit {
  from: string;
  to: string;
  by: string;
  at: string;
}

/** Record the app's changes to an item's cells: every column that differs between `before` and `after`. */
export function withAppEdits(item: SheetItem, before: string[], after: string[], by: string, at: string): SheetItem {
  const edits = { ...item.appEdits };
  let changed = false;
  for (let c = 0; c < after.length; c++) {
    const was = s(before[c]);
    const now = s(after[c]);
    if (was === now) continue;
    const prior = edits[String(c)];
    const from = prior ? prior.from : was;
    if (from === now) delete edits[String(c)];
    else edits[String(c)] = { from, to: now, by, at };
    changed = true;
  }
  if (!changed) return item;
  return { ...item, appEdits: Object.keys(edits).length ? edits : undefined };
}

/** Forget the app's change to these columns (the sheet's or the owner's value replaced it). */
export function dropAppEdits(item: SheetItem, cols: number[]): SheetItem {
  if (!item.appEdits || !cols.some((c) => item.appEdits![String(c)])) return item;
  const edits = { ...item.appEdits };
  for (const c of cols) delete edits[String(c)];
  return { ...item, appEdits: Object.keys(edits).length ? edits : undefined };
}

/** App changes still to copy into the owner's sheet: changed cells, plus items added in the app. */
export function appChangeCount(state: PunchSheetState): number {
  let n = 0;
  for (const i of state.items) {
    if (i.gone) continue;
    if (i.appAdded) {
      n++;
      continue;
    }
    for (const [c, e] of Object.entries(i.appEdits ?? {})) if (s(i.cells[Number(c)]) === e.to) n++;
  }
  return n;
}

export interface PunchSheetState {
  columns: SheetColumn[];
  setup: SheetSetup;
  items: SheetItem[];
  pulledAt: string;
  pushedAt: string;
  /** The last send's failure, shown until a send works. */
  pushError: string;
  /** An ISO time while a send is running, so two sends do not add a new row twice. */
  pushLock?: string;
  /** The owner's-sheet comparison (src/lib/punchSheetOwner.ts): its tab and the admin's choices. */
  owner?: OwnerLink;
}

/** Differences the admin said ours is right on, by keep key: the owner's value (t) and ours (o) when chosen. */
export type OwnerKeep = Record<string, { t: string; o: string }>;

export interface OwnerLink {
  /** The tab, in the linked spreadsheet, that mirrors the owner's own sheet. */
  gid: string;
  keep: OwnerKeep;
}

/** What the Apps Script read returns (getPunchSheet). */
export interface SheetRead {
  values: string[][];
  /** Column index → that column's dropdown choices. */
  options: Record<string, string[]>;
}

export type SheetOp =
  | { op: "set"; id: string; col: number; value: string }
  | { op: "crew"; id: string; crew: string[] }
  /** `owner`: taken from the owner's sheet (the compare), so not an app change to copy back. */
  | { op: "add"; id: string; cells: string[]; owner?: boolean }
  | { op: "resolve"; id: string; col: number; use: "sheet" | "mine" }
  | { op: "dismiss"; id: string }
  | { op: "setup"; columns: SheetColumn[]; setup: SheetSetup }
  // Admin only (the owner's-sheet comparison):
  | { op: "adopt"; id: string; values: Record<string, string> }
  | { op: "owner-tab"; gid: string }
  | { op: "owner-keep"; key: string; theirs: string; ours: string }
  | { op: "owner-unkeep"; key: string };

/** Ops only an admin may send. */
export const ADMIN_OPS: SheetOp["op"][] = ["adopt", "owner-tab", "owner-keep", "owner-unkeep"];

const KINDS: ColumnKind[] = ["text", "long", "choice", "date", "hidden"];
const MAX_COLS = 40;
const s = (v: unknown) => (v == null ? "" : String(v));
const norm = (v: string) => v.trim().toLowerCase();

/** "Dec 4, 2026" — how the app writes a date into the sheet. */
export function sheetDate(d: Date = new Date()): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" });
}

/** The spreadsheet id and tab id in a Google Sheets link, or a bare id. */
export function parseSheetUrl(input: string): { spreadsheetId: string; gid: string } | null {
  const text = input.trim();
  const m = text.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,80})/);
  const id = m ? m[1] : /^[A-Za-z0-9_-]{20,80}$/.test(text) ? text : "";
  if (!id) return null;
  const g = text.match(/[#&?]gid=(\d+)/);
  return { spreadsheetId: id, gid: g ? g[1] : "" };
}

const filled = (row: string[] | undefined) => (row ?? []).filter((v) => s(v).trim() !== "").length;

/**
 * The header row (1-based): the first of the top 20 rows that is at least 60%
 * as full as the fullest one. A title and a note above the headers are skipped.
 */
export function detectHeaderRow(values: string[][]): number {
  const top = values.slice(0, 20);
  const most = Math.max(0, ...top.map(filled));
  if (most === 0) return 1;
  const need = Math.max(2, Math.ceil(most * 0.6));
  const i = top.findIndex((r) => filled(r) >= need);
  return i < 0 ? 1 : i + 1;
}

const colLetter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `C${i + 1}`);

/** Every column with a header or any value, up to 40. */
function sheetWidth(values: string[][], headerRow: number): number {
  let w = 0;
  for (const row of values.slice(headerRow - 1)) {
    for (let c = row.length - 1; c >= 0; c--) {
      if (s(row[c]).trim()) {
        w = Math.max(w, c + 1);
        break;
      }
    }
  }
  return Math.min(w, MAX_COLS);
}

const distinct = (vals: string[]) => [...new Set(vals.map((v) => v.trim()).filter(Boolean))];

/** A first guess at each column's kind and part, from its header and values. */
export function guessLayout(read: SheetRead): { columns: SheetColumn[]; setup: SheetSetup } {
  const headerRow = detectHeaderRow(read.values);
  const width = sheetWidth(read.values, headerRow);
  const headers = read.values[headerRow - 1] ?? [];
  const data = read.values.slice(headerRow).filter((r) => filled(r) > 0);
  const setup: SheetSetup = {
    headerRow,
    titleCol: -1,
    keyCol: -1,
    groupCol: -1,
    statusCol: -1,
    doneValues: [],
    closedDateCol: -1,
  };
  const columns: SheetColumn[] = [];
  for (let c = 0; c < width; c++) {
    const header = s(headers[c]).trim() || `Column ${colLetter(c)}`;
    const h = norm(header);
    const vals = data.map((r) => s(r[c]));
    const dropdown = read.options[String(c)] ?? [];
    let kind: ColumnKind = "text";
    let options: string[] = [];
    if (dropdown.length) {
      kind = "choice";
      options = distinct([...dropdown, ...vals]);
    } else if (/status|state|stage/.test(h)) {
      kind = "choice";
      options = distinct(vals);
    } else if (/date|target|due|when|done on|closed/.test(h)) kind = "date";
    else if (/note|comment|detail|description/.test(h) && setup.titleCol >= 0) kind = "long";

    if (setup.keyCol < 0 && /^(#|no\.?|num(ber)?|id|item ?#)$/.test(h)) {
      const keys = vals.map((v) => v.trim()).filter(Boolean);
      if (keys.length === new Set(keys).size) setup.keyCol = c;
    }
    if (setup.titleCol < 0 && /^(item|task|description|issue|punch( item)?|work|what)$/.test(h)) setup.titleCol = c;
    if (setup.groupCol < 0 && /section|area|category|trade|phase|room|group/.test(h)) setup.groupCol = c;
    if (setup.statusCol < 0 && kind === "choice" && /status|state|stage/.test(h)) setup.statusCol = c;
    if (setup.closedDateCol < 0 && kind === "date" && /done|closed|complete/.test(h)) setup.closedDateCol = c;
    columns.push({ index: c, header, kind, options });
  }
  // No header said "item": take the column with the longest text on average.
  if (setup.titleCol < 0) {
    let best = -1;
    let bestLen = 0;
    for (const col of columns) {
      if (col.index === setup.keyCol || col.kind !== "text") continue;
      const len = data.reduce((n, r) => n + s(r[col.index]).length, 0) / Math.max(1, data.length);
      if (len > bestLen) {
        bestLen = len;
        best = col.index;
      }
    }
    setup.titleCol = best;
  }
  if (setup.statusCol >= 0) {
    setup.doneValues = columns[setup.statusCol].options.filter((o) =>
      /done|complete|closed|accepted|n\/a|finished|resolved|approved/i.test(o),
    );
  }
  return { columns, setup };
}

const pad = (row: string[] | undefined, width: number) =>
  Array.from({ length: width }, (_, i) => s(row?.[i]));

/** The sheet's data rows: [sheet row number, values], empty rows left out. */
function dataRows(values: string[][], setup: SheetSetup, width: number): [number, string[]][] {
  const out: [number, string[]][] = [];
  for (let r = setup.headerRow; r < values.length; r++) {
    const row = pad(values[r], width);
    if (row.some((v) => v.trim())) out.push([r + 1, row]);
  }
  return out;
}

const keyOf = (setup: SheetSetup, cells: string[]) => (setup.keyCol >= 0 ? s(cells[setup.keyCol]).trim() : "");

/** A new imported list from the first read and the office's chosen layout. */
export function importState(
  read: SheetRead,
  columns: SheetColumn[],
  setup: SheetSetup,
  by: string,
  at: string,
  newId: () => string,
): PunchSheetState {
  const width = columns.length;
  const items = dataRows(read.values, setup, width).map(([row, cells]) => ({
    id: newId(),
    key: keyOf(setup, cells),
    row,
    cells,
    base: [...cells],
    crew: [],
    updatedAt: at,
    updatedBy: by,
  }));
  return { columns, setup, items, pulledAt: at, pushedAt: "", pushError: "" };
}

export interface PullSummary {
  updated: number;
  added: number;
  conflicts: number;
  gone: number;
}

/**
 * Bring the sheet's current values in. Per cell: the sheet's change wins where
 * the app did not change the cell; where both changed, the app keeps its value
 * and the item records a conflict. Rows new in the sheet become items. An item
 * whose row left the sheet is marked gone, never deleted.
 */
export function mergePull(
  state: PunchSheetState,
  read: SheetRead,
  by: string,
  at: string,
  newId: () => string,
): { state: PunchSheetState; summary: PullSummary } {
  const { setup } = state;
  // A column added to the sheet joins the list as plain text.
  const width = Math.max(state.columns.length, sheetWidth(read.values, setup.headerRow));
  const headers = read.values[setup.headerRow - 1] ?? [];
  const columns: SheetColumn[] = Array.from({ length: width }, (_, c) => {
    const had = state.columns[c];
    const header = s(headers[c]).trim() || had?.header || `Column ${colLetter(c)}`;
    const col: SheetColumn = had ? { ...had, header } : { index: c, header, kind: "text", options: [] };
    const sheetOpts = read.options[String(c)] ?? [];
    if (col.kind === "choice" && sheetOpts.length) col.options = distinct([...sheetOpts, ...col.options]);
    return col;
  });

  const rows = dataRows(read.values, setup, width);
  // A key can sit on more than one row (the owner numbers two items "9"):
  // each item takes its own row when that row still holds the key, else the
  // first one no other item has taken.
  const byKey = new Map<string, [number, string[]][]>();
  const byRow = new Map<number, [number, string[]]>();
  for (const r of rows) {
    const k = keyOf(setup, r[1]);
    if (k) byKey.set(k, [...(byKey.get(k) ?? []), r]);
    byRow.set(r[0], r);
  }
  const used = new Set<number>();
  const claimed = new Set<number>();
  for (const item of state.items) {
    const k = setup.keyCol >= 0 ? keyOf(setup, pad(item.cells, width)) || item.key : "";
    const own = k && item.row > 0 ? byKey.get(k)?.find((r) => r[0] === item.row) : undefined;
    if (own) claimed.add(own[0]);
  }
  const keyHit = (k: string, row: number) => {
    const list = byKey.get(k);
    if (!list) return undefined;
    return list.find((r) => r[0] === row && row > 0) ?? list.find((r) => !used.has(r[0]) && !claimed.has(r[0]));
  };
  const summary: PullSummary = { updated: 0, added: 0, conflicts: 0, gone: 0 };

  const items = state.items.map((item) => {
    const cells = pad(item.cells, width);
    const base = pad(item.base, width);
    const k = setup.keyCol >= 0 ? keyOf(setup, cells) || item.key : "";
    let hit: [number, string[]] | undefined;
    if (k) hit = keyHit(k, item.row) ?? (item.key ? keyHit(item.key, item.row) : undefined);
    else if (item.row > 0) hit = byRow.get(item.row);
    if (!hit || used.has(hit[0])) {
      if (item.row > 0 && !item.gone) {
        summary.gone++;
        return { ...item, cells, base, gone: true };
      }
      return { ...item, cells, base };
    }
    used.add(hit[0]);
    const [row, sheet] = hit;
    // Added in the app and found in the sheet: the sheet's row is the base.
    const fresh = item.row === 0;
    const conflicts: Record<string, string> = {};
    let changed = false;
    // A hand edit in our sheet replaced the app's value: nothing of the app's to copy any more.
    const fromSheet: number[] = [];
    for (let c = 0; c < width; c++) {
      const sv = sheet[c];
      const b = fresh ? sv : base[c];
      const m = cells[c];
      // A conflict is re-judged from scratch each pull: base stays where the
      // two last agreed until someone settles it.
      if (sv === b) {
        base[c] = sv;
      } else if (m === b) {
        cells[c] = sv;
        base[c] = sv;
        changed = true;
        fromSheet.push(c);
      } else if (m === sv) {
        base[c] = sv;
      } else {
        conflicts[String(c)] = sv;
      }
    }
    const newConflicts = Object.keys(conflicts).filter((c) => item.conflicts?.[c] !== conflicts[c]).length;
    summary.conflicts += newConflicts;
    if (changed) summary.updated++;
    const next: SheetItem = {
      ...dropAppEdits(item, fromSheet),
      key: keyOf(setup, sheet),
      row,
      cells,
      base,
      gone: undefined,
      conflicts: Object.keys(conflicts).length ? conflicts : undefined,
    };
    if (changed) {
      next.updatedAt = at;
      next.updatedBy = by;
    }
    if (setup.statusCol >= 0 && cells[setup.statusCol] !== item.cells[setup.statusCol]) {
      next.statusBy = "sheet";
      next.statusAt = at;
    }
    return next;
  });

  for (const [row, sheet] of rows) {
    if (used.has(row)) continue;
    summary.added++;
    items.push({
      id: newId(),
      key: keyOf(setup, sheet),
      row,
      cells: sheet,
      base: [...sheet],
      crew: [],
      updatedAt: at,
      updatedBy: by,
    });
  }
  items.sort((a, b) => (a.row || 1e9) - (b.row || 1e9));
  return { state: { ...state, columns, items, pulledAt: at }, summary };
}

/** Columns of an item waiting to go to the sheet. */
export function pendingCols(item: SheetItem): number[] {
  if (item.row === 0 || item.gone) return [];
  const out: number[] = [];
  for (let c = 0; c < item.cells.length; c++) {
    if (item.conflicts?.[String(c)] !== undefined) continue;
    if (s(item.cells[c]) !== s(item.base[c])) out.push(c);
  }
  return out;
}

export const isPending = (item: SheetItem) => !item.gone && (item.row === 0 || pendingCols(item).length > 0);

export interface PendingWrites {
  cells: { id: string; row: number; col: number; key: string; value: string }[];
  appends: { ref: string; values: string[] }[];
}

/** Everything waiting to be written to the sheet. */
export function pendingWrites(state: PunchSheetState): PendingWrites {
  const out: PendingWrites = { cells: [], appends: [] };
  for (const item of state.items) {
    if (item.gone) continue;
    if (item.row === 0) {
      out.appends.push({ ref: item.id, values: [...item.cells] });
      continue;
    }
    for (const col of pendingCols(item)) {
      out.cells.push({ id: item.id, row: item.row, col, key: item.key, value: item.cells[col] });
    }
  }
  return out;
}

export interface WriteResult {
  cells: { ok: boolean; row?: number; error?: string }[];
  appends: { ref: string; ok: boolean; row?: number; error?: string }[];
}

/**
 * Record what the sheet accepted: each written cell's base becomes the value
 * sent (the sheet now holds it), and each appended row gets its row number.
 * Applied to the state as stored NOW, so an edit made during the send stays
 * pending. Returns the first failure's message, or "".
 */
export function applyWriteResult(
  state: PunchSheetState,
  sent: PendingWrites,
  result: WriteResult,
  at: string,
): { state: PunchSheetState; error: string } {
  const byId = new Map(state.items.map((i) => [i.id, { ...i, base: [...i.base] }]));
  let error = "";
  sent.cells.forEach((c, n) => {
    const r = result.cells[n];
    const item = byId.get(c.id);
    if (!r?.ok) {
      error ||= r?.error || "The sheet did not take a change.";
      return;
    }
    if (!item) return;
    item.base[c.col] = c.value;
    if (r.row) item.row = r.row;
  });
  sent.appends.forEach((a, n) => {
    const r = result.appends[n];
    const item = byId.get(a.ref);
    if (!r?.ok || !r.row) {
      error ||= r?.error || "The sheet did not take a new item.";
      return;
    }
    if (!item) return;
    item.row = r.row;
    item.base = [...a.values];
    item.key = keyOf(state.setup, a.values);
  });
  return {
    state: {
      ...state,
      items: state.items.map((i) => byId.get(i.id) ?? i),
      pushedAt: error ? state.pushedAt : at,
      pushError: error,
    },
    error,
  };
}

export const isDone = (state: PunchSheetState, item: SheetItem) =>
  state.setup.statusCol >= 0 &&
  state.setup.doneValues.map(norm).includes(norm(s(item.cells[state.setup.statusCol])));

/** The next key for an item added in the app: one past the highest number. */
export function nextKey(state: PunchSheetState): string {
  const { keyCol } = state.setup;
  if (keyCol < 0) return "";
  const keys = state.items.map((i) => s(i.cells[keyCol]).trim()).filter(Boolean);
  if (!keys.every((k) => /^\d+$/.test(k))) return "";
  return String(keys.reduce((m, k) => Math.max(m, Number(k)), 0) + 1);
}

/** One change, applied to the state as stored. `today` fills the date-closed column. */
export function applySheetOp(
  state: PunchSheetState,
  op: SheetOp,
  by: string,
  at: string,
  today: string,
): PunchSheetState {
  const stamp = { updatedAt: at, updatedBy: by };
  const edit = (id: string, f: (i: SheetItem) => SheetItem) => ({
    ...state,
    items: state.items.map((i) => (i.id === id ? { ...f(i), ...stamp } : i)),
  });
  switch (op.op) {
    case "set": {
      if (op.col < 0 || op.col >= state.columns.length) return state;
      return edit(op.id, (i) => {
        const cells = pad(i.cells, state.columns.length);
        const before = cells[op.col];
        cells[op.col] = op.value;
        const { statusCol, closedDateCol } = state.setup;
        if (op.col === statusCol && closedDateCol >= 0) {
          const doneNow = isDone(state, { ...i, cells });
          const doneBefore = isDone(state, i);
          if (doneNow && !doneBefore && !cells[closedDateCol].trim()) cells[closedDateCol] = today;
          if (!doneNow && doneBefore && before !== op.value && cells[closedDateCol] === today) cells[closedDateCol] = "";
        }
        const stat = op.col === statusCol && before !== op.value ? { statusBy: by, statusAt: at } : {};
        // An item added in the app is listed whole; its cells need no edit log.
        const logged = i.appAdded ? i : withAppEdits(i, pad(i.cells, cells.length), cells, by, at);
        return { ...logged, cells, ...stat };
      });
    }
    case "crew":
      return edit(op.id, (i) => ({ ...i, crew: distinct(op.crew).slice(0, 20) }));
    case "resolve":
      return edit(op.id, (i) => {
        const theirs = i.conflicts?.[String(op.col)];
        if (theirs === undefined) return i;
        const conflicts = { ...i.conflicts };
        delete conflicts[String(op.col)];
        const cells = [...i.cells];
        const base = [...i.base];
        base[op.col] = theirs;
        const kept = op.use === "sheet" ? dropAppEdits(i, [op.col]) : i;
        if (op.use === "sheet") cells[op.col] = theirs;
        return { ...kept, cells, base, conflicts: Object.keys(conflicts).length ? conflicts : undefined };
      });
    case "dismiss":
      return { ...state, items: state.items.filter((i) => !(i.id === op.id && (i.gone || i.row === 0))) };
    case "add": {
      if (state.items.some((i) => i.id === op.id)) return state;
      const cells = pad(op.cells, state.columns.length);
      if (state.setup.keyCol >= 0 && !cells[state.setup.keyCol].trim()) cells[state.setup.keyCol] = nextKey(state);
      if (!cells.some((v) => v.trim())) return state;
      return {
        ...state,
        items: [
          ...state.items,
          {
            id: op.id,
            key: "",
            row: 0,
            cells,
            base: cells.map(() => ""),
            crew: [],
            ...(op.owner ? {} : { appAdded: { by, at } }),
            ...stamp,
          },
        ],
      };
    }
    case "setup":
      return { ...state, columns: op.columns, setup: op.setup };
    case "adopt":
      // The owner's values, as they are: no closed-date fill (their row has its own).
      return edit(op.id, (i) => {
        const cells = pad(i.cells, state.columns.length);
        const { statusCol } = state.setup;
        let stat = {};
        for (const [c, v] of Object.entries(op.values)) {
          const col = Number(c);
          if (col < 0 || col >= cells.length) continue;
          if (col === statusCol && cells[col] !== v) stat = { statusBy: by, statusAt: at };
          cells[col] = v;
        }
        return { ...dropAppEdits(i, Object.keys(op.values).map(Number)), cells, ...stat };
      });
    case "owner-tab":
      return { ...state, owner: { gid: op.gid, keep: state.owner?.keep ?? {} } };
    case "owner-keep":
      return {
        ...state,
        owner: { gid: state.owner?.gid ?? "", keep: { ...state.owner?.keep, [op.key]: { t: op.theirs, o: op.ours } } },
      };
    case "owner-unkeep": {
      if (!state.owner?.keep[op.key]) return state;
      const keep = { ...state.owner.keep };
      delete keep[op.key];
      return { ...state, owner: { ...state.owner, keep } };
    }
  }
}

const int = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.slice(0, max) : null);
const strs = (v: unknown, max = 200) =>
  Array.isArray(v) ? v.slice(0, max).map((x) => s(x).slice(0, 2000)) : null;

export function asColumns(v: unknown): SheetColumn[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_COLS) return null;
  const out: SheetColumn[] = [];
  for (let i = 0; i < v.length; i++) {
    const c = v[i] as Partial<SheetColumn> | null;
    if (!c || typeof c !== "object") return null;
    const kind = KINDS.includes(c.kind as ColumnKind) ? (c.kind as ColumnKind) : "text";
    out.push({
      index: i,
      header: (str(c.header, 200) ?? "").trim() || `Column ${colLetter(i)}`,
      kind,
      options: distinct(strs(c.options, 100) ?? []),
    });
  }
  return out;
}

export function asSetup(v: unknown, width: number): SheetSetup | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const col = (x: unknown) => {
    const n = int(x, -1, width - 1);
    return n === null ? -1 : n;
  };
  const headerRow = int(o.headerRow, 1, 1000);
  if (headerRow === null) return null;
  return {
    headerRow,
    titleCol: col(o.titleCol),
    keyCol: col(o.keyCol),
    groupCol: col(o.groupCol),
    statusCol: col(o.statusCol),
    doneValues: distinct(strs(o.doneValues, 50) ?? []),
    closedDateCol: col(o.closedDateCol),
  };
}

/** A posted op, checked, or null. Ids are the app's own (letters, digits, dashes). */
export function asSheetOp(v: unknown): SheetOp | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = typeof o.id === "string" && /^[A-Za-z0-9-]{4,64}$/.test(o.id) ? o.id : null;
  switch (o.op) {
    case "set": {
      const col = int(o.col, 0, MAX_COLS - 1);
      const value = str(o.value, 5000);
      return id && col !== null && value !== null ? { op: "set", id, col, value } : null;
    }
    case "crew": {
      const crew = strs(o.crew, 20);
      return id && crew ? { op: "crew", id, crew } : null;
    }
    case "add": {
      const cells = strs(o.cells, MAX_COLS);
      return id && cells ? { op: "add", id, cells, ...(o.owner === true ? { owner: true } : {}) } : null;
    }
    case "resolve": {
      const col = int(o.col, 0, MAX_COLS - 1);
      return id && col !== null && (o.use === "sheet" || o.use === "mine") ? { op: "resolve", id, col, use: o.use } : null;
    }
    case "dismiss":
      return id ? { op: "dismiss", id } : null;
    case "setup": {
      const columns = asColumns(o.columns);
      const setup = columns && asSetup(o.setup, columns.length);
      return columns && setup ? { op: "setup", columns, setup } : null;
    }
    case "adopt": {
      if (!id || !o.values || typeof o.values !== "object") return null;
      const values: Record<string, string> = {};
      for (const [c, v] of Object.entries(o.values as Record<string, unknown>)) {
        const col = int(c, 0, MAX_COLS - 1);
        const value = str(v, 5000);
        if (col === null || value === null) return null;
        values[String(col)] = value;
      }
      return Object.keys(values).length ? { op: "adopt", id, values } : null;
    }
    case "owner-tab":
      return typeof o.gid === "string" && /^\d{1,12}$/.test(o.gid) ? { op: "owner-tab", gid: o.gid } : null;
    case "owner-keep": {
      const key = str(o.key, 300);
      const theirs = str(o.theirs, 5000);
      const ours = str(o.ours, 5000);
      return key && theirs !== null && ours !== null ? { op: "owner-keep", key, theirs, ours } : null;
    }
    case "owner-unkeep": {
      const key = str(o.key, 300);
      return key ? { op: "owner-unkeep", key } : null;
    }
    default:
      return null;
  }
}

/** A stored state, read defensively. */
export function asSheetState(v: unknown): PunchSheetState {
  const o = (v && typeof v === "object" ? v : {}) as Partial<PunchSheetState>;
  const columns = asColumns(o.columns) ?? [];
  const setup = asSetup(o.setup, columns.length) ?? {
    headerRow: 1,
    titleCol: -1,
    keyCol: -1,
    groupCol: -1,
    statusCol: -1,
    doneValues: [],
    closedDateCol: -1,
  };
  return {
    columns,
    setup,
    items: Array.isArray(o.items) ? o.items : [],
    pulledAt: s(o.pulledAt),
    pushedAt: s(o.pushedAt),
    pushError: s(o.pushError),
    pushLock: o.pushLock ? s(o.pushLock) : undefined,
    owner: asOwnerLink(o.owner),
  };
}

/** A stored owner link, read defensively. */
export function asOwnerLink(v: unknown): OwnerLink | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const gid = typeof o.gid === "string" && /^\d{1,12}$/.test(o.gid) ? o.gid : "";
  const keep: OwnerKeep = {};
  if (o.keep && typeof o.keep === "object") {
    for (const [k, val] of Object.entries(o.keep as Record<string, unknown>).slice(0, 2000)) {
      const x = val as { t?: unknown; o?: unknown } | null;
      if (x && typeof x === "object") keep[k.slice(0, 300)] = { t: s(x.t).slice(0, 5000), o: s(x.o).slice(0, 5000) };
    }
  }
  return gid || Object.keys(keep).length ? { gid, keep } : undefined;
}

/** The to-do's name and description for a JobTread to-do made from an item. */
export function taskText(state: PunchSheetState, item: SheetItem, listTitle: string): { name: string; description: string } {
  const { titleCol, keyCol } = state.setup;
  const title = titleCol >= 0 ? s(item.cells[titleCol]).trim() : "";
  const key = keyCol >= 0 ? s(item.cells[keyCol]).trim() : "";
  const name = (title || state.columns.map((c) => s(item.cells[c.index]).trim()).find(Boolean) || "Punch list item").slice(0, 200);
  const lines = state.columns
    .filter((c) => c.index !== titleCol && c.kind !== "hidden" && s(item.cells[c.index]).trim())
    .map((c) => `${c.header}: ${s(item.cells[c.index]).trim()}`);
  lines.push(`From the punch list "${listTitle}"${key ? `, item ${key}` : ""}.`);
  return { name: `Punch: ${name}`, description: lines.join("\n") };
}

/** Counts for a list card: open, finished, waiting for the sheet, conflicts. */
export function sheetCounts(state: PunchSheetState) {
  const live = state.items.filter((i) => !i.gone);
  return {
    total: live.length,
    done: live.filter((i) => isDone(state, i)).length,
    pending: live.filter(isPending).length,
    conflicts: live.filter((i) => i.conflicts && Object.keys(i.conflicts).length).length,
  };
}
