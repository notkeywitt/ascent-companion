import { describe, expect, it } from "vitest";

import { ageNote, tierOf, triage } from "./attentionTriage";

describe("attention tiers", () => {
  it("puts errors and cash or order queues in Needs action today", () => {
    expect(tierOf({ key: "w:x", count: 1, severity: "error" })).toBe("urgent");
    expect(tierOf({ key: "to-log", count: 12 })).toBe("urgent");
    expect(tierOf({ key: "requisitions", count: 5 })).toBe("urgent");
    expect(tierOf({ key: "stuck", count: 3 })).toBe("urgent");
  });

  it("keeps ordinary warnings in Watch & review until the oldest is 14 days old", () => {
    expect(tierOf({ key: "w:invoice-review", count: 59, severity: "warning", oldestDays: 13 })).toBe("review");
    expect(tierOf({ key: "w:invoice-review", count: 59, severity: "warning", oldestDays: 14 })).toBe("urgent");
  });

  it("keeps housekeeping quiet until the oldest is 30 days old, then moves it to Watch & review", () => {
    expect(tierOf({ key: "w:coi-no-expiry", count: 17, oldestDays: 29 })).toBe("housekeeping");
    expect(tierOf({ key: "w:coi-no-expiry", count: 17, oldestDays: 30 })).toBe("review");
    expect(tierOf({ key: "bill-deletions", count: 1 })).toBe("housekeeping");
    expect(tierOf({ key: "w:y", count: 1, severity: "info" })).toBe("housekeeping");
  });

  it("writes new today first, else oldest once a week old", () => {
    expect(ageNote({ newToday: 4, oldestDays: 40 })).toBe("4 new today");
    expect(ageNote({ newToday: 0, oldestDays: 18 })).toBe("oldest 18d");
    expect(ageNote({ oldestDays: 6 })).toBe("");
    expect(ageNote({})).toBe("");
  });

  it("drops empty tiers and sorts new today, then oldest, then the incoming order", () => {
    const groups = triage([
      { key: "w:a", count: 3, severity: "warning" as const, newToday: 0, oldestDays: 2 },
      { key: "w:b", count: 5, severity: "warning" as const, newToday: 2, oldestDays: 1 },
      { key: "w:c", count: 1, severity: "warning" as const, newToday: 0, oldestDays: 9 },
      { key: "w:d", count: 1, severity: "warning" as const, newToday: 0, oldestDays: 2 },
    ]);
    expect(groups.map((g) => g.tier)).toEqual(["review"]);
    expect(groups[0].rows.map((r) => r.key)).toEqual(["w:b", "w:c", "w:a", "w:d"]);
    expect(groups[0].count).toBe(10);
    expect(groups[0].newToday).toBe(2);
  });
});
