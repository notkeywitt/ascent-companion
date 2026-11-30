import { describe, expect, it } from "vitest";
import { cleanHubLayout, moveInColumn, moveToColumn, normalizeHubLayout } from "./hubLayout";

const DEFAULTS = [["a"], ["b", "c"], ["d"]];

describe("hub layout", () => {
  it("drops unknown ids and adds new cards to their default column", () => {
    const l = normalizeHubLayout({ cols: [["c", "zz"], ["a", "c"]], hidden: ["b", "zz"] }, DEFAULTS);
    expect(l.cols).toEqual([["c"], ["a", "b"], ["d"]]);
    expect(l.hidden).toEqual(["b"]);
  });

  it("falls back to the defaults for nothing saved", () => {
    expect(normalizeHubLayout(null, DEFAULTS)).toEqual({ cols: DEFAULTS, hidden: [] });
  });

  it("moves inside a column and across columns", () => {
    const l = normalizeHubLayout(null, DEFAULTS);
    expect(moveInColumn(l, "c", -1).cols[1]).toEqual(["c", "b"]);
    expect(moveInColumn(l, "b", -1)).toEqual(l);
    expect(moveToColumn(l, "a", 2).cols).toEqual([[], ["b", "c"], ["d", "a"]]);
  });

  it("refuses a posted layout that is not one", () => {
    expect(cleanHubLayout("x")).toBeNull();
    expect(cleanHubLayout({ cols: [["ok", "<bad>"]], hidden: 3 })).toEqual({ cols: [["ok"]], hidden: [] });
  });
});
