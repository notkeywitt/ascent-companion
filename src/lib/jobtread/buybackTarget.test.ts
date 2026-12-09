/**
 * The Shop buyback target lock (QBO_MONEY_AUDIT 2.12). A buyback line used to
 * land on a "-BB" Shop bill in ANY status: an approved one already in
 * QuickBooks, or a voided one where the cost vanished.
 */
import { describe, expect, it } from "vitest";

import { pickBuybackTarget } from "./billIngestion";
import { buybackUnitCost } from "./sunsetStatements";

const EXT = "724560-BB";

describe("pickBuybackTarget", () => {
  it("creates a new Shop bill when none exists", () => {
    expect(pickBuybackTarget([], EXT)).toBeNull();
  });

  it("adds to an open draft with no QuickBooks id", () => {
    expect(pickBuybackTarget([{ id: "D1", status: "draft", qboId: "" }], EXT)).toEqual({ id: "D1" });
  });

  it("prefers the open draft when a voided copy sits beside it", () => {
    const r = pickBuybackTarget(
      [
        { id: "V1", status: "denied", qboId: "" },
        { id: "D1", status: "draft", qboId: "" },
      ],
      EXT,
    );
    expect(r).toEqual({ id: "D1" });
  });

  it.each([
    [{ id: "A1", status: "approved", qboId: "47586" }, /already in QuickBooks \(47586\)/],
    [{ id: "P1", status: "pending", qboId: "" }, /approved for payment/],
    [{ id: "V1", status: "denied", qboId: "" }, /voided/],
    [{ id: "X1", status: "draft", qboId: "purchase:1" }, /already in QuickBooks/],
  ])("refuses %o", (m, why) => {
    const r = pickBuybackTarget([m], EXT);
    expect(r && "refuse" in r).toBe(true);
    if (r && "refuse" in r) {
      expect(r.refuse).toMatch(why);
      expect(r.refuse).toContain("the line was not moved");
      expect(r.refuse).toContain(EXT);
    }
  });
});

describe("buybackUnitCost (security audit 14)", () => {
  it("moves the line's JobTread cost when the screen agrees", () => {
    expect(buybackUnitCost({ lineCost: 123.456, legacyTax: 0 }, 123.46)).toEqual({ unitCost: 123.46 });
  });

  it("refuses a browser figure that differs from JobTread", () => {
    const r = buybackUnitCost({ lineCost: 100, legacyTax: 0 }, 1000);
    expect("refuse" in r && r.refuse).toContain("$100.00");
    expect("refuse" in buybackUnitCost({ lineCost: 100, legacyTax: 0 }, Number.NaN)).toBe(true);
  });

  it("refuses a line it could not read, and a bill on the old tax field", () => {
    expect("refuse" in buybackUnitCost({ lineCost: null, legacyTax: 0 }, 5)).toBe(true);
    expect("refuse" in buybackUnitCost({ lineCost: 5, legacyTax: 1 }, 5)).toBe(true);
  });
});
