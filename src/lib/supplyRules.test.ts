import { describe, expect, it } from "vitest";

import { cleanDelta, cleanSupplyInput, isLow, lowFinding, qty, qtyWithUnit, restockRequest, type Supply } from "./supplyRules";
import { viewIdForPath, ROLE_VIEWS } from "./views";

const gloves: Supply = {
  id: 7,
  area: "shop",
  name: "Nitrile gloves (L)",
  unit: "boxes",
  onHand: 2,
  reorderAt: 5,
  location: "Shelf B",
  requestedAt: "",
  updatedAt: "",
  updatedBy: "",
};

describe("cleanSupplyInput", () => {
  it("needs a name for a new supply", () => {
    expect(cleanSupplyInput({ name: "  " }, true).error).toBe("Give the supply a name.");
    expect(cleanSupplyInput({ onHand: "3" }, false).error).toBeUndefined();
  });

  it("trims text and reads counts from strings", () => {
    expect(cleanSupplyInput({ name: " Tape ", onHand: "3.456", reorderAt: "" }, true).values).toEqual({
      name: "Tape",
      onHand: 3.46,
      reorderAt: 0,
    });
  });

  it("refuses a negative or silly count", () => {
    expect(cleanSupplyInput({ name: "Tape", onHand: -1 }, true).error).toMatch(/On hand/);
    expect(cleanSupplyInput({ name: "Tape", reorderAt: "lots" }, true).error).toMatch(/Reorder at/);
    expect(cleanSupplyInput({ name: "Tape", onHand: 1e7 }, true).error).toMatch(/On hand/);
  });
});

describe("cleanDelta", () => {
  it("takes a whole, non-zero step", () => {
    expect(cleanDelta(-1)).toBe(-1);
    expect(cleanDelta("2")).toBe(2);
    expect(cleanDelta(0)).toBeNull();
    expect(cleanDelta(1.5)).toBeNull();
    expect(cleanDelta(5000)).toBeNull();
  });
});

describe("isLow", () => {
  it("is at or under the reorder level, never with no level set", () => {
    expect(isLow({ onHand: 5, reorderAt: 5 })).toBe(true);
    expect(isLow({ onHand: 6, reorderAt: 5 })).toBe(false);
    expect(isLow({ onHand: 0, reorderAt: 0 })).toBe(false);
  });
});

describe("qty", () => {
  it("drops needless decimals", () => {
    expect(qty(12)).toBe("12");
    expect(qty(2.5)).toBe("2.5");
    expect(qty(2.25)).toBe("2.25");
  });
});

describe("qtyWithUnit", () => {
  it("reads naturally at one", () => {
    expect(qtyWithUnit(1, "boxes")).toBe("1 box");
    expect(qtyWithUnit(1, "rolls")).toBe("1 roll");
    expect(qtyWithUnit(1, "batteries")).toBe("1 battery");
    expect(qtyWithUnit(1, "gal")).toBe("1 gal");
    expect(qtyWithUnit(3, "boxes")).toBe("3 boxes");
    expect(qtyWithUnit(3, "")).toBe("3");
  });
});

describe("restockRequest", () => {
  it("files materials for the shop with what is left", () => {
    expect(restockRequest(gloves, "10")).toEqual({
      title: "Restock: Nitrile gloves (L)",
      type: "Materials",
      priority: "Normal",
      deliverTo: "The shop",
      description: "Shop supplies: Nitrile gloves (L) (Shelf B). 2 boxes on hand, reorder at 5. Get 10 boxes.",
    });
  });

  it("is urgent when none are left", () => {
    expect(restockRequest({ ...gloves, onHand: 0, area: "office" }, "").priority).toBe("Urgent");
  });
});

describe("lowFinding", () => {
  it("is keyed by id and links to the supply's own list", () => {
    const f = lowFinding(gloves);
    expect(f.key).toBe("7");
    expect(f.link).toBe("/supplies");
    expect(f.title).toBe("Shop supplies: Nitrile gloves (L) is low: 2 boxes left, reorder at 5");
    expect(lowFinding({ ...gloves, area: "office", onHand: 0 }).link).toBe("/office");
  });

  it("says when a requisition was filed", () => {
    expect(lowFinding({ ...gloves, requestedAt: "2026-11-30T18:00:00.000Z" }).title).toContain(
      "\nRequisition filed Nov 30, 2026.",
    );
  });
});

describe("gates", () => {
  it("puts shop supplies on every role and office supplies behind the office view", () => {
    expect(viewIdForPath("/supplies")).toBe("supplies");
    expect(viewIdForPath("/api/supplies")).toBe("supplies");
    expect(viewIdForPath("/api/office/supplies")).toBe("office");
    expect(ROLE_VIEWS.field).toContain("supplies");
    expect(ROLE_VIEWS.field).not.toContain("office");
  });
});
