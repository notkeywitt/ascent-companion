import { describe, expect, it } from "vitest";

import {
  applySheetOp,
  applyWriteResult,
  asSheetOp,
  detectHeaderRow,
  guessLayout,
  importState,
  isDone,
  mergePull,
  nextKey,
  parseSheetUrl,
  pendingWrites,
  sheetCounts,
  taskText,
  type SheetRead,
} from "./punchSheet";

// The shape of the Berger bunkhouse punch list (2026-12-04): a title, a note,
// a blank row, then the headers on row 4.
const HEAD = ["#", "Section", "Item", "Location", "Responsible", "Status", "Target", "Notes", "Date done"];
const read = (rows: string[][]): SheetRead => ({
  values: [["Bunkhouse Final Punch List"], ["Updated Dec 3 · Pick Status from the dropdown"], [], HEAD, ...rows],
  options: { "5": ["Open", "Scheduled", "In progress", "Done", "Accepted as-is"] },
});
const ROWS = [
  ["1", "Interior", "Fix scuffs on bathroom door", "Bathroom", "Ascent / Painters", "Open", "TBD"],
  ["2", "Interior", "Install final screws on towel bar", "Bathroom", "Ascent", "Open", "TBD"],
  ["3", "MEP", "Program switches", "Addition", "Tommy / Ascent", "Done", "", "", "Dec 3, 2026"],
];
let n = 0;
const newId = () => `item-${++n}`;
const AT = "2026-12-04T18:00:00.000Z";
const TODAY = "Dec 4, 2026";

function fresh() {
  n = 0;
  const r = read(ROWS);
  const { columns, setup } = guessLayout(r);
  return importState(r, columns, setup, "office", AT, newId);
}

describe("reading the sheet", () => {
  it("finds the header row under a title and a note", () => {
    expect(detectHeaderRow(read(ROWS).values)).toBe(4);
  });

  it("guesses each column's part", () => {
    const { columns, setup } = guessLayout(read(ROWS));
    expect(setup).toMatchObject({ headerRow: 4, keyCol: 0, groupCol: 1, titleCol: 2, statusCol: 5, closedDateCol: 8 });
    expect(setup.doneValues).toEqual(["Done", "Accepted as-is"]);
    expect(columns[5]).toMatchObject({ kind: "choice", header: "Status" });
    expect(columns[6].kind).toBe("date");
    expect(columns[7].kind).toBe("long");
    expect(columns).toHaveLength(9);
  });

  it("reads a sheet link", () => {
    expect(parseSheetUrl("https://docs.google.com/spreadsheets/d/1LmuusQUWZfaBPzwQstEog97msNcWT7ekrjpMlfB3SA8/edit?gid=0#gid=0")).toEqual({
      spreadsheetId: "1LmuusQUWZfaBPzwQstEog97msNcWT7ekrjpMlfB3SA8",
      gid: "0",
    });
    expect(parseSheetUrl("not a link")).toBeNull();
  });

  it("imports every item with nothing waiting", () => {
    const s = fresh();
    expect(s.items.map((i) => [i.key, i.row])).toEqual([["1", 5], ["2", 6], ["3", 7]]);
    expect(pendingWrites(s)).toEqual({ cells: [], appends: [] });
    expect(sheetCounts(s)).toMatchObject({ total: 3, done: 1, pending: 0 });
  });
});

describe("editing", () => {
  it("a status change is waiting for the sheet, and Done fills the date", () => {
    const s = applySheetOp(fresh(), { op: "set", id: "item-1", col: 5, value: "Done" }, "crew", AT, TODAY);
    expect(isDone(s, s.items[0])).toBe(true);
    expect(pendingWrites(s).cells).toEqual([
      { id: "item-1", row: 5, col: 5, key: "1", value: "Done" },
      { id: "item-1", row: 5, col: 8, key: "1", value: TODAY },
    ]);
    // Back to Open the same day clears the date it filled.
    const back = applySheetOp(s, { op: "set", id: "item-1", col: 5, value: "Open" }, "crew", AT, TODAY);
    expect(pendingWrites(back).cells).toEqual([]);
  });

  it("records who changed the status, and not who changed anything else", () => {
    let s = applySheetOp(fresh(), { op: "set", id: "item-1", col: 7, value: "note" }, "ann@x.com", AT, TODAY);
    expect(s.items[0].statusBy).toBeUndefined();
    s = applySheetOp(s, { op: "set", id: "item-1", col: 5, value: "Scheduled" }, "bo@x.com", AT, TODAY);
    expect(s.items[0]).toMatchObject({ statusBy: "bo@x.com", statusAt: AT });
    // Setting the same value again is not a change.
    const again = applySheetOp(s, { op: "set", id: "item-1", col: 5, value: "Scheduled" }, "cy@x.com", "later", TODAY);
    expect(again.items[0].statusBy).toBe("bo@x.com");
  });

  it("marks a status that came in from the sheet", () => {
    const sheet = ROWS.map((r) => [...r]);
    sheet[1][5] = "Scheduled";
    const { state } = mergePull(fresh(), read(sheet), "office@x.com", AT, newId);
    expect(state.items[1]).toMatchObject({ statusBy: "sheet", statusAt: AT });
    expect(state.items[0].statusBy).toBeUndefined();
  });

  it("a new item takes the next number and is appended", () => {
    const s = fresh();
    expect(nextKey(s)).toBe("4");
    const added = applySheetOp(s, { op: "add", id: "new-1", cells: ["", "Exterior", "Paint gate"] }, "crew", AT, TODAY);
    expect(pendingWrites(added).appends).toEqual([
      { ref: "new-1", values: ["4", "Exterior", "Paint gate", "", "", "", "", "", ""] },
    ]);
  });

  it("a write the sheet took stops waiting; an edit made during it keeps waiting", () => {
    let s = applySheetOp(fresh(), { op: "set", id: "item-2", col: 7, value: "Screws in truck" }, "crew", AT, TODAY);
    const sent = pendingWrites(s);
    s = applySheetOp(s, { op: "set", id: "item-2", col: 7, value: "Screws in van" }, "crew", AT, TODAY);
    const { state, error } = applyWriteResult(s, sent, { cells: [{ ok: true, row: 6 }], appends: [] }, AT);
    expect(error).toBe("");
    expect(pendingWrites(state).cells).toEqual([{ id: "item-2", row: 6, col: 7, key: "2", value: "Screws in van" }]);
  });
});

describe("pulling from the sheet", () => {
  it("takes the sheet's change where the app did not change the cell", () => {
    const sheet = ROWS.map((r) => [...r]);
    sheet[1][6] = "Dec 9";
    const { state, summary } = mergePull(fresh(), read(sheet), "office", AT, newId);
    expect(state.items[1].cells[6]).toBe("Dec 9");
    expect(summary).toMatchObject({ updated: 1, conflicts: 0 });
    expect(pendingWrites(state).cells).toEqual([]);
  });

  it("keeps the app's value and flags a conflict when both changed", () => {
    const s = applySheetOp(fresh(), { op: "set", id: "item-1", col: 5, value: "In progress" }, "crew", AT, TODAY);
    const sheet = ROWS.map((r) => [...r]);
    sheet[0][5] = "Scheduled";
    const { state, summary } = mergePull(s, read(sheet), "office", AT, newId);
    expect(summary.conflicts).toBe(1);
    expect(state.items[0].cells[5]).toBe("In progress");
    expect(state.items[0].conflicts).toEqual({ "5": "Scheduled" });
    expect(pendingWrites(state).cells).toEqual([]); // not sent until settled
    const mine = applySheetOp(state, { op: "resolve", id: "item-1", col: 5, use: "mine" }, "o", AT, TODAY);
    expect(pendingWrites(mine).cells.map((c) => c.value)).toEqual(["In progress"]);
    const theirs = applySheetOp(state, { op: "resolve", id: "item-1", col: 5, use: "sheet" }, "o", AT, TODAY);
    expect(theirs.items[0].cells[5]).toBe("Scheduled");
    expect(pendingWrites(theirs).cells).toEqual([]);
  });

  it("follows a row moved by hand, adds new rows and marks removed ones", () => {
    const sheet = [["9", "Closeout", "Final cleaning", "Addition", "Ascent", "Open", "TBD"], ROWS[1], ROWS[0]];
    const { state, summary } = mergePull(fresh(), read(sheet), "office", AT, newId);
    expect(summary).toMatchObject({ added: 1, gone: 1 });
    const one = state.items.find((i) => i.key === "1");
    expect(one?.row).toBe(7);
    expect(state.items.find((i) => i.id === "item-3")?.gone).toBe(true);
  });
});

describe("the rest", () => {
  it("writes a to-do from an item", () => {
    const s = fresh();
    const t = taskText(s, s.items[0], "Berger Punch List");
    expect(t.name).toBe("Punch: Fix scuffs on bathroom door");
    expect(t.description).toContain("Location: Bathroom");
    expect(t.description).toContain('From the punch list "Berger Punch List", item 1.');
  });

  it("refuses a malformed op", () => {
    expect(asSheetOp({ op: "set", id: "item-1", col: 99, value: "x" })).toBeNull();
    expect(asSheetOp({ op: "set", id: "x", col: 1, value: "x" })).toBeNull();
    expect(asSheetOp({ op: "resolve", id: "item-1", col: 1, use: "sheet" })).toEqual({
      op: "resolve",
      id: "item-1",
      col: 1,
      use: "sheet",
    });
  });
});
