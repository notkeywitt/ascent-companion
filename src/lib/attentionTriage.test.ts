import { describe, expect, it } from "vitest";

import { ageNote, itemTier, splitItems, splitNote, tierCount, tierOf, triage } from "./attentionTriage";

const item = (source: string, severity: string, ageDays = 0, verdict: string | null = null) => ({ source, severity, ageDays, verdict });

describe("attention tiers", () => {
  it("puts cash and order queues in Needs action today", () => {
    expect(tierOf({ key: "to-log", count: 12 })).toBe("urgent");
    expect(tierOf({ key: "requisitions", count: 5 })).toBe("urgent");
    expect(tierOf({ key: "stuck", count: 3 })).toBe("urgent");
    expect(tierOf({ key: "bill-deletions", count: 1 })).toBe("housekeeping");
    expect(tierOf({ key: "time-off", count: 2 })).toBe("review");
  });

  it("tiers each warning item on its own", () => {
    expect(itemTier(item("draft-bills", "error"))).toBe("urgent");
    expect(itemTier(item("draft-bills", "warning", 13))).toBe("review");
    expect(itemTier(item("draft-bills", "warning", 14))).toBe("urgent");
    expect(itemTier(item("coi-no-expiry", "warning", 29))).toBe("housekeeping");
    expect(itemTier(item("coi-no-expiry", "warning", 30))).toBe("review");
    expect(itemTier(item("supplies", "info"))).toBe("housekeeping");
  });

  it("never ages invoice problems up, and follows the Mac check's reading", () => {
    expect(itemTier(item("invoice-review", "warning", 40))).toBe("review");
    expect(itemTier(item("invoice-review", "info", 40))).toBe("housekeeping");
    expect(itemTier(item("invoice-review", "error", 0, "probably-fine"))).toBe("housekeeping");
    expect(itemTier(item("invoice-review", "warning", 0, "confirmed"))).toBe("urgent");
  });

  it("shows 3 real invoice problems as 3, not 59", () => {
    const items = [
      ...Array.from({ length: 3 }, () => item("invoice-review", "error")),
      ...Array.from({ length: 40 }, () => item("invoice-review", "warning", 20)),
      ...Array.from({ length: 16 }, () => item("invoice-review", "info")),
    ];
    const row = { key: "w:invoice-review", count: 59, split: splitItems(items) };
    expect(tierOf(row)).toBe("urgent");
    expect(tierCount(row)).toBe(3);
    expect(splitNote(row)).toBe("3 need action · 40 to review · 16 housekeeping");
    expect(triage([row])[0].count).toBe(3);
  });

  it("writes new today first, else oldest once a week old", () => {
    expect(ageNote({ newToday: 4, oldestDays: 40 })).toBe("4 new today");
    expect(ageNote({ newToday: 0, oldestDays: 18 })).toBe("oldest 18d");
    expect(ageNote({ oldestDays: 6 })).toBe("");
  });

  it("drops empty tiers and sorts new today, then oldest, then the incoming order", () => {
    const r = (key: string, newToday: number, oldestDays: number) => ({
      key,
      count: 1,
      split: { urgent: 0, review: 1, housekeeping: 0 },
      newToday,
      oldestDays,
    });
    const groups = triage([r("a", 0, 2), r("b", 2, 1), r("c", 0, 9), r("d", 0, 2)]);
    expect(groups.map((g) => g.tier)).toEqual(["review"]);
    expect(groups[0].rows.map((x) => x.key)).toEqual(["b", "c", "a", "d"]);
    expect(groups[0].newToday).toBe(2);
  });
});
