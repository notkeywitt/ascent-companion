import { describe, expect, it } from "vitest";
import { evenSplit, lineCents, otherQty, pairCents, roundQty, splitGroups } from "./splitLine";

describe("splitGroups", () => {
  it("joins saved halves by name and price, keeping bill order", () => {
    const lines = [
      { name: "Labor", quantity: 93, unitCost: 75 },
      { name: "Material", quantity: 0.25, unitCost: 200 },
      { name: "Travel", quantity: 0.25, unitCost: 2340.9 },
      { name: "Labor", quantity: 31, unitCost: 75 },
      { name: "Material", quantity: 0.75, unitCost: 200 },
      // pairCents nudged this price so the pair adds up to the cent
      { name: "Travel", quantity: 0.75, unitCost: 1755.67 / 0.75 },
      { name: "Labor", quantity: 2, unitCost: 90 },
    ];
    expect(splitGroups(lines)).toEqual([[0, 3], [1, 4], [2, 5], [6]]);
  });
  it("leaves unnamed lines alone", () => {
    const blank = { name: "", quantity: 1, unitCost: 5 };
    expect(splitGroups([blank, blank])).toEqual([[0], [1]]);
  });
});

describe("evenSplit", () => {
  it("halves the quantity", () => {
    expect(evenSplit(1)).toEqual({ first: 0.5, second: 0.5 });
    expect(evenSplit(10)).toEqual({ first: 5, second: 5 });
  });
  it("the halves always add back up", () => {
    for (const q of [1, 3, 7.5, 0.3333, 12.0001]) {
      const s = evenSplit(q)!;
      expect(roundQty(s.first + s.second)).toBe(q);
    }
  });
  it("refuses nothing to split", () => {
    expect(evenSplit(0)).toBeNull();
    expect(evenSplit(-2)).toBeNull();
    expect(evenSplit(0.0001)).toBeNull();
  });
});

describe("otherQty", () => {
  it("gives the other line the rest", () => {
    expect(otherQty(1, "0.3")).toBe(0.7);
    expect(otherQty(10, "3")).toBe(7);
  });
  it("refuses a quantity the pair cannot take", () => {
    expect(otherQty(1, "")).toBeNull();
    expect(otherQty(1, "abc")).toBeNull();
    expect(otherQty(1, "0")).toBeNull();
    expect(otherQty(1, "1")).toBeNull();
    expect(otherQty(1, "1.5")).toBeNull();
    expect(otherQty(1, "-0.2")).toBeNull();
  });
});

describe("lineCents", () => {
  it("rounds halves up, as JobTread stores a cost", () => {
    expect(lineCents(0.5, 133.97)).toBe(6699);
    expect(lineCents(0.5, 180.75)).toBe(9038);
    expect(lineCents(0.25, 180.75)).toBe(4519);
    expect(lineCents(10, 12.5)).toBe(12500);
  });
});

describe("pairCents", () => {
  it("the two lines always add up to the original, to the cent", () => {
    for (const [q, u, q1] of [
      [1, 45.01, 0.5],
      [1, 133.97, 0.5],
      [1, 4501.37, 0.3],
      [10, 12.5, 3],
      [3, 19.99, 1.7],
      [0.5, 14350.1, 0.25],
    ]) {
      const p = pairCents(q, u, q1);
      expect(p.first + p.second).toBe(lineCents(q, u));
      // JobTread rounds the second line, at its unrounded price, to exactly the rest.
      expect(Math.round(p.secondQty * p.secondUnit * 100)).toBe(p.second);
    }
  });
  it("keeps the vendor's price when the halves land on whole cents", () => {
    expect(pairCents(10, 12.5, 3).secondUnit).toBe(12.5);
  });
});
