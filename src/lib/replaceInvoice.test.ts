import { describe, expect, it } from "vitest";
import { planReplace } from "./replaceInvoice";

const lines = [
  { id: "a", name: "Framing labor", quantity: 1, unitCost: 1000 },
  { id: "b", name: "Materials", quantity: 2, unitCost: 50 },
];

describe("planReplace", () => {
  it("drops untouched rows and keeps only changed fields", () => {
    const p = planReplace(
      { edits: [{ id: "a", name: "Framing labor", quantity: 1, unitCost: 1200 }, { id: "b", name: "Materials", quantity: 2, unitCost: 50 }] },
      lines,
    );
    expect(p).toEqual({ edits: [{ id: "a", unitCost: 1200 }], deletes: [], adds: [] });
  });

  it("a removed line is not also edited", () => {
    const p = planReplace({ edits: [{ id: "b", unitCost: 60 }], deletes: ["b"] }, lines);
    expect(p).toEqual({ edits: [], deletes: ["b"], adds: [] });
  });

  it("adds default to quantity 1 and need an amount", () => {
    expect(planReplace({ adds: [{ name: "Extra", unitCost: 75 }] }, lines)).toEqual({
      edits: [],
      deletes: [],
      adds: [{ name: "Extra", quantity: 1, unitCost: 75 }],
    });
    expect(planReplace({ adds: [{ name: "Extra" }] }, lines)).toHaveProperty("error");
  });

  it("refuses a line that is not on the bill", () => {
    expect(planReplace({ deletes: ["zzz"] }, lines)).toHaveProperty("error");
    expect(planReplace({ edits: [{ id: "zzz", unitCost: 1 }] }, lines)).toHaveProperty("error");
  });

  it("refuses a bill emptied with nothing put back", () => {
    expect(planReplace({ deletes: ["a", "b"] }, lines)).toHaveProperty("error");
    expect(planReplace({ deletes: ["a", "b"], adds: [{ unitCost: 5 }] }, lines)).not.toHaveProperty("error");
  });

  it("refuses an amount that is not a number", () => {
    expect(planReplace({ edits: [{ id: "a", unitCost: "abc" }] }, lines)).toHaveProperty("error");
  });
});
