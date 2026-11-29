import { describe, expect, it } from "vitest";
import { orgMonthWindow } from "./timeEntries";

describe("orgMonthWindow", () => {
  const oct = orgMonthWindow(2026, 10);
  const nov = orgMonthWindow(2026, 11);

  it("counts a 5:30 PM PDT Oct 31 shift in October, not November", () => {
    expect(oct.inMonth("2026-11-01T00:30:00Z")).toBe(true);
    expect(nov.inMonth("2026-11-01T00:30:00Z")).toBe(false);
  });

  it("counts a 7:00 AM PST Nov 1 shift in November, not October", () => {
    expect(nov.inMonth("2026-11-01T15:00:00Z")).toBe(true);
    expect(oct.inMonth("2026-11-01T15:00:00Z")).toBe(false);
  });

  it("counts a 6:00 PM PST Nov 30 shift in November, not December", () => {
    const dec = orgMonthWindow(2026, 12);
    expect(nov.inMonth("2026-12-01T02:00:00Z")).toBe(true);
    expect(dec.inMonth("2026-12-01T02:00:00Z")).toBe(false);
  });

  it("skips a missing or invalid startedAt", () => {
    expect(oct.inMonth(null)).toBe(false);
    expect(oct.inMonth(undefined)).toBe(false);
    expect(oct.inMonth("not a date")).toBe(false);
  });

  it("widens the API filter one day each side, across year ends too", () => {
    expect(oct.where).toEqual({
      and: [
        ["startedAt", ">=", "2026-09-30"],
        ["startedAt", "<=", "2026-11-01T23:59:59"],
      ],
    });
    expect(orgMonthWindow(2026, 12).where.and[1][2]).toBe("2027-01-01T23:59:59");
    expect(orgMonthWindow(2026, 1).where.and[0][2]).toBe("2025-12-31");
  });
});
