/**
 * The Shop buyback target lock (QBO_MONEY_AUDIT 2.12). A buyback line used to
 * land on a "-BB" Shop bill in ANY status: an approved one already in
 * QuickBooks, or a voided one where the cost vanished.
 */
import { describe, expect, it } from "vitest";

import { pickBuybackTarget } from "./billIngestion";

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
