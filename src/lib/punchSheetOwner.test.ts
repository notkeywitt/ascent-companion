import { describe, expect, it } from "vitest";

import {
  appChangeCount,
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
import { compareOwner, forgetCaughtUp, openCount, ownerTabProblem, ownerTodo, sameValue, titleScore } from "./punchSheetOwner";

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

describe("tracking changes made in the app", () => {
  // Our list and the owner's in step, so every difference below is the app's.
  const SAME = OURS.slice(0, 3);
  function inStep(): PunchSheetState {
    n = 0;
    const r = sheet(SAME);
    const { columns, setup } = guessLayout(r);
    return importState(r, columns, setup, "office", AT, newId);
  }
  const setStatus = (s: PunchSheetState, id: string, value: string, by = "ty@example.com") =>
    applySheetOp(s, { op: "set", id, col: 5, value }, by, AT, "Dec 13, 2026");

  it("a change in the app goes straight to the owner's to-do, with who and the old value", () => {
    const s = setStatus(inStep(), "item-1", "In progress");
    expect(s.items[0].appEdits).toEqual({ "5": { from: "Open", to: "In progress", by: "ty@example.com", at: AT } });
    expect(appChangeCount(s)).toBe(1);
    const c = compareOwner(s, sheet(SAME));
    expect(openCount(c)).toBe(0);
    expect(ownerTodo(c).cells.map((d) => [d.header, d.ours, d.theirs, d.fromApp])).toEqual([["Status", "In progress", "Open", true]]);
  });

  it("Done also logs the date it filled in; changing it back forgets both", () => {
    const s1 = setStatus(inStep(), "item-1", "Done");
    expect(Object.keys(s1.items[0].appEdits!)).toEqual(["5", "8"]);
    expect(appChangeCount(s1)).toBe(2);
    const s2 = setStatus(s1, "item-1", "Open");
    expect(s2.items[0].appEdits).toBeUndefined();
    expect(appChangeCount(s2)).toBe(0);
  });

  it("two edits keep the first old value", () => {
    const s = setStatus(setStatus(inStep(), "item-1", "Scheduled"), "item-1", "In progress", "jo@example.com");
    expect(s.items[0].appEdits!["5"]).toMatchObject({ from: "Open", to: "In progress", by: "jo@example.com" });
  });

  it("when the owner's sheet catches up, the app forgets the change", () => {
    const s = setStatus(inStep(), "item-1", "In progress");
    const owner = SAME.map((r, i) => (i === 0 ? [...r.slice(0, 5), "In progress", ...r.slice(6)] : r));
    const c = compareOwner(s, sheet(owner));
    expect(c.caughtUp.cells).toEqual([{ itemId: "item-1", col: 5 }]);
    const after = forgetCaughtUp(s, c);
    expect(after.items[0].appEdits).toBeUndefined();
    expect(appChangeCount(after)).toBe(0);
    expect(forgetCaughtUp(after, compareOwner(after, sheet(owner)))).toBe(after);
  });

  it("when both sides changed, it is a choice, with a note that the app changed ours", () => {
    const s = setStatus(inStep(), "item-1", "In progress");
    const owner = SAME.map((r, i) => (i === 0 ? [...r.slice(0, 5), "Done", ...r.slice(6)] : r));
    const d = compareOwner(s, sheet(owner)).changed[0].diffs[0];
    expect(d).toMatchObject({ fromApp: false, app: { from: "Open", to: "In progress" } });
  });

  it("taking the owner's value, or our sheet's hand edit, forgets the app's change", () => {
    const s = setStatus(inStep(), "item-1", "In progress");
    const adopted = applySheetOp(s, { op: "adopt", id: "item-1", values: { "5": "Done" } }, "admin", AT, "");
    expect(adopted.items[0].appEdits).toBeUndefined();
    // The change reached our sheet, then someone typed over it there.
    const sent = { ...s, items: s.items.map((i) => (i.id === "item-1" ? { ...i, base: [...i.cells] } : i)) };
    const typed = SAME.map((r, i) => (i === 0 ? [...r.slice(0, 5), "Scheduled", ...r.slice(6)] : r));
    const pulled = mergePull(sent, sheet(typed), "office", AT, newId).state;
    expect(pulled.items[0].cells[5]).toBe("Scheduled");
    expect(pulled.items[0].appEdits).toBeUndefined();
  });

  it("an item added in the app is listed to add; one taken from the owner's sheet is not", () => {
    const s1 = applySheetOp(inStep(), { op: "add", id: "new-1", cells: ["", "Exterior", "Paint the shed"] }, "ty@example.com", AT, "");
    expect(s1.items.at(-1)!.appAdded).toEqual({ by: "ty@example.com", at: AT });
    const c = compareOwner(s1, sheet(SAME));
    expect(ownerTodo(c).oursOnly.map((o) => o.title)).toEqual(["Paint the shed"]);
    expect(openCount(c)).toBe(0);
    // Edits to it are not logged one by one: the whole item is listed.
    expect(applySheetOp(s1, { op: "set", id: "new-1", col: 5, value: "Open" }, "ty", AT, "").items.at(-1)!.appEdits).toBeUndefined();
    const s2 = applySheetOp(inStep(), { op: "add", id: "new-2", cells: ["", "Exterior", "Paint the shed"], owner: true }, "admin", AT, "");
    expect(s2.items.at(-1)!.appAdded).toBeUndefined();
    expect(appChangeCount(s2)).toBe(0);
  });
});
