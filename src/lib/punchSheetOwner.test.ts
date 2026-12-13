import { describe, expect, it } from "vitest";

import {
  applySheetOp,
  asSheetOp,
  asSheetState,
  guessLayout,
  importState,
  mergePull,
  pendingWrites,
  type PunchSheetState,
  type SheetRead,
} from "./punchSheet";
import { compareOwner, openCount, ownerTabProblem, ownerTodo, sameValue, titleScore } from "./punchSheetOwner";

// Rows taken from the Berger bunkhouse lists (2026-12-13): ours, and the
// owner's, which split item 9, renumbered the closed items and added new ones.
const HEAD = ["#", "Section", "Item", "Location", "Responsible", "Status", "Target", "Notes", "Date done"];
const sheet = (rows: string[][]): SheetRead => ({
  values: [["Bunkhouse Final Punch List"], ["Updated Dec 3, 2026"], [], HEAD, ...rows],
  options: { "5": ["Open", "Scheduled", "In progress", "Done", "Accepted as-is"] },
});
const OURS = [
  ["3", "Interior", "Install final screws on towel bar", "Bathroom", "Ascent", "Open", "TBD"],
  ["9", "MEP", "Install fresh air vent (inside and outside)", "Den", "Ascent", "Open", "TBD"],
  ["11", "MEP", "Program switches", "Addition", "Tommy / Ascent", "Open", "TBD"],
  ["30", "Interior", "Redo grout and sealant on shower niche and curb", "Bathroom", "Josh (tile)", "Done", "", "Completed to satisfaction", "Dec 3, 2026"],
  ["31", "Exterior", "Paint the shed", "Site", "Ascent", "Open", "TBD"],
];
const OWNER = [
  ["3", "Interior", "Install final screws on towel bar", "Bathroom", "Ascent", "Done", "TBD"],
  ["9", "MEP", "Install fresh air vent (inside)", "Den", "Ascent", "Done", "TBD"],
  ["9", "MEP", "Install fresh air vent (outside)", "Den", "Ascent", "Open", "TBD"],
  ["11", "MEP", "Program switches", "Addition", "Tommy / Ascent", "Open", "TBD"],
  ["30", "Interior", "Install threshold", "Addition", "Ascent", "In progress", "TBD", "2 of 3 installed."],
  ["35", "Interior", "Redo grout and sealant on shower niche and curb", "Bathroom", "Josh (tile)", "Done", "", "Completed to satisfaction", "12/3/2026"],
];
let n = 0;
const newId = () => `item-${++n}`;
const AT = "2026-12-13T18:00:00.000Z";

function ours(): PunchSheetState {
  n = 0;
  const r = sheet(OURS);
  const { columns, setup } = guessLayout(r);
  return importState(r, columns, setup, "office", AT, newId);
}

describe("comparing with the owner's sheet", () => {
  it("matches by item text, not by number, and lists each difference", () => {
    const c = compareOwner(ours(), sheet(OWNER));
    expect(c.problem).toBe("");
    expect(c.same).toBe(1); // Program switches
    const byTitle = Object.fromEntries(c.changed.map((ch) => [ch.title, ch.diffs.map((d) => [d.header, d.ours, d.theirs])]));
    expect(byTitle["Install final screws on towel bar"]).toEqual([["Status", "Open", "Done"]]);
    // The renumbered item: only the "#" differs; "12/3/2026" is the same day as "Dec 3, 2026".
    expect(byTitle["Redo grout and sealant on shower niche and curb"]).toEqual([["#", "30", "35"]]);
    // The split item matches its closest half; the other half is new on the owner's side.
    expect(byTitle["Install fresh air vent (inside and outside)"]).toEqual([
      ["Item", "Install fresh air vent (inside and outside)", "Install fresh air vent (inside)"],
      ["Status", "Open", "Done"],
    ]);
    expect(c.ownerOnly.map((o) => o.title)).toEqual(["Install fresh air vent (outside)", "Install threshold"]);
    expect(c.oursOnly.map((o) => o.title)).toEqual(["Paint the shed"]);
    expect(openCount(c)).toBe(4 + 2 + 1);
  });

  it("taking the owner's values clears the difference and waits for our sheet", () => {
    const s0 = ours();
    const c = compareOwner(s0, sheet(OWNER));
    const grout = c.changed.find((ch) => ch.key === "30")!;
    const values = Object.fromEntries(grout.diffs.map((d) => [String(d.col), d.theirs]));
    const op = asSheetOp({ op: "adopt", id: grout.itemId, values });
    expect(op).toEqual({ op: "adopt", id: grout.itemId, values: { "0": "35" } });
    const s1 = applySheetOp(s0, op!, "admin", AT, "Dec 13, 2026");
    expect(compareOwner(s1, sheet(OWNER)).changed.some((ch) => ch.itemId === grout.itemId)).toBe(false);
    // Written by our sheet's own row, under its old number.
    expect(pendingWrites(s1).cells).toEqual([{ id: grout.itemId, row: 8, col: 0, key: "30", value: "35" }]);
  });

  it("an owner-only item added to our list matches it", () => {
    const s0 = ours();
    const threshold = compareOwner(s0, sheet(OWNER)).ownerOnly.find((o) => o.title === "Install threshold")!;
    const s1 = applySheetOp(s0, { op: "add", id: "new-threshold", cells: threshold.cells }, "admin", AT, "");
    const c = compareOwner(s1, sheet(OWNER));
    expect(c.ownerOnly.map((o) => o.title)).toEqual(["Install fresh air vent (outside)"]);
    expect(s1.items.at(-1)!.cells[0]).toBe("30");
  });

  it("ours is right: the difference moves to the owner's to-do until a side changes", () => {
    const s0 = ours();
    const screws = compareOwner(s0, sheet(OWNER)).changed.find((ch) => ch.key === "3")!.diffs[0];
    const s1 = applySheetOp(s0, { op: "owner-keep", key: screws.keepKey, theirs: screws.theirs, ours: screws.ours }, "admin", AT, "");
    const c1 = compareOwner(s1, sheet(OWNER), s1.owner!.keep);
    expect(ownerTodo(c1).cells.map((d) => [d.header, d.ours])).toEqual([["Status", "Open"]]);
    expect(openCount(c1)).toBe(6);
    // The owner changes it again: it needs a fresh look.
    const moved = OWNER.map((r) => (r[0] === "3" ? [...r.slice(0, 5), "Scheduled", ...r.slice(6)] : r));
    expect(ownerTodo(compareOwner(s1, sheet(moved), s1.owner!.keep)).cells).toEqual([]);
    // Undo.
    const s2 = applySheetOp(s1, { op: "owner-unkeep", key: screws.keepKey }, "admin", AT, "");
    expect(s2.owner!.keep).toEqual({});
  });

  it("keeps the owner link through a save and a read", () => {
    const s = applySheetOp(ours(), { op: "owner-tab", gid: "1636024121" }, "admin", AT, "");
    expect(asSheetState(JSON.parse(JSON.stringify(s))).owner).toEqual({ gid: "1636024121", keep: {} });
    expect(asSheetOp({ op: "owner-tab", gid: "abc" })).toBeNull();
  });

  it("says when the mirror tab is not connected yet", () => {
    expect(ownerTabProblem({ values: [["#REF!"]], options: {} })).toMatch(/Allow access/);
    expect(ownerTabProblem({ values: [[], [], [], ["#REF!"]], options: {} })).toMatch(/Allow access/);
    expect(compareOwner(ours(), { values: [["#REF!"]], options: {} }).problem).toMatch(/Allow access/);
    expect(ownerTabProblem(sheet(OWNER))).toBe("");
  });

  it("reads values and titles loosely", () => {
    expect(sameValue(" Done ", "Done")).toBe(true);
    expect(sameValue("Dec 3, 2026", "12/3/2026")).toBe(true);
    expect(sameValue("Dec 8", "Dec 9")).toBe(false);
    expect(titleScore("Install handrail", "Install handrail")).toBe(1);
    expect(titleScore("Install handrail", "Final cleaning")).toBe(0);
  });
});

describe("a pull with a number on two rows", () => {
  it("each item keeps its own row", () => {
    n = 0;
    const r = sheet([
      ["9", "MEP", "Install fresh air vent (inside)", "Den", "Ascent", "Open"],
      ["9", "MEP", "Install fresh air vent (outside)", "Den", "Ascent", "Open"],
    ]);
    const { columns, setup } = guessLayout(r);
    // guessLayout skips a "#" column with repeats; the office set it by hand.
    const s0 = importState(r, columns, { ...setup, keyCol: 0 }, "office", AT, newId);
    const { state, summary } = mergePull(s0, r, "office", AT, newId);
    expect(summary).toEqual({ updated: 0, added: 0, conflicts: 0, gone: 0 });
    expect(state.items.map((i) => [i.row, i.gone])).toEqual([[5, undefined], [6, undefined]]);
  });
});
