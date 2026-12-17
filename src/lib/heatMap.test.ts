import { describe, expect, it } from "vitest";

import { buildHeat, heatCaption, HEAT_COLS } from "./heatMap";

// Two spots about a mile apart on Lopez, and one well off the island.
const A = { lat: 48.5, lng: -122.88 };
const B = { lat: 48.45, lng: -122.9 };

describe("buildHeat", () => {
  it("adds up the weights of points in the same square", () => {
    const h = buildHeat([
      { id: "1", name: "Berger", ...A, weight: 100 },
      { id: "2", name: "Smith", ...A, weight: 50 },
      { id: "3", name: "Lopez", ...B, weight: 25 },
    ]);
    expect(h.status).toBe("ok");
    expect(h.placed).toBe(3);
    expect(h.cells).toHaveLength(2);
    expect(h.hottest?.total).toBe(150);
    expect(h.hottest?.names).toEqual(["Berger", "Smith"]);
  });

  it("scores the busiest square 1 and eases the quiet ones up", () => {
    const h = buildHeat([
      { id: "1", name: "Big", ...A, weight: 100 },
      { id: "2", name: "Small", ...B, weight: 1 },
    ]);
    const small = h.cells.find((c) => c.names[0] === "Small")!;
    expect(h.hottest?.intensity).toBe(1);
    expect(small.intensity).toBeCloseTo(0.1, 5); // square root of 1/100
  });

  it("draws the coolest squares first so the hottest sits on top", () => {
    const h = buildHeat([
      { id: "1", name: "Big", ...A, weight: 9 },
      { id: "2", name: "Small", ...B, weight: 1 },
    ]);
    expect(h.cells.map((c) => c.total)).toEqual([1, 9]);
  });

  it("keeps every square inside the grid", () => {
    const h = buildHeat([{ id: "1", name: "Edge", lat: 48.5728118, lng: -122.8001947, weight: 1 }]);
    expect(h.cells[0].col).toBeLessThan(HEAT_COLS);
  });

  it("counts points with no usable address instead of drawing them", () => {
    const h = buildHeat([
      { id: "1", name: "Placed", ...A, weight: 10 },
      { id: "2", name: "No address", lat: null, lng: null, weight: 10 },
      { id: "3", name: "Off island", lat: 47.6, lng: -122.3, weight: 10 },
    ]);
    expect(h.status).toBe("ok");
    expect(h.placed).toBe(1);
    expect(h.offMap).toBe(2);
  });

  it("ignores zero, negative and broken weights", () => {
    const h = buildHeat([
      { id: "1", name: "Zero", ...A, weight: 0 },
      { id: "2", name: "Credit", ...A, weight: -5 },
      { id: "3", name: "Broken", ...A, weight: NaN },
    ]);
    expect(h.status).toBe("nothing");
    expect(h.offMap).toBe(0);
  });
});

describe("fallback states", () => {
  it("says nothing happened when there are no points", () => {
    const h = buildHeat([]);
    expect(h.status).toBe("nothing");
    expect(h.cells).toEqual([]);
    expect(heatCaption(h, "money")).toBe("No bills or labor to show yet this month.");
    expect(heatCaption(h, "jobs")).toBe("No jobs to show yet.");
  });

  it("says so when there is activity but no address on the island", () => {
    const h = buildHeat([{ id: "1", name: "Nowhere", lat: null, lng: null, weight: 5 }]);
    expect(h.status).toBe("noPlaces");
    expect(h.offMap).toBe(1);
    expect(heatCaption(h, "jobs")).toBe("None of these have an address on the island yet, so there is nothing to draw.");
  });

  it("names the busiest job and how many were left off", () => {
    const h = buildHeat([
      { id: "1", name: "Berger", ...A, weight: 5 },
      { id: "2", name: "Lost", lat: null, lng: null, weight: 5 },
    ]);
    expect(heatCaption(h, "jobs")).toBe("Busiest: Berger. 1 has no address on the island and is left off.");
  });
});
