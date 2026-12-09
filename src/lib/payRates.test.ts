import { describe, expect, it } from "vitest";

import { entryForRole, laborByCodeForRole } from "./payRates";

const t = (id: string, code: string, employee: string, hours: number, cost: number, isApproved = true) => ({
  id,
  code,
  employee,
  startedAt: `2026-11-0${id.length}T08:00:00Z`,
  hours,
  cost,
  notes: "n",
  isApproved,
});

describe("entryForRole", () => {
  const e = { id: "1", hours: 2, cost: 170, hourlyRate: 85 };
  it("keeps the dollars for office and admin", () => {
    expect(entryForRole(e, "office")).toBe(e);
    expect(entryForRole(e, "admin")).toBe(e);
  });
  it("drops the rate and zeroes the cost below office", () => {
    for (const role of ["lead", "field", "", undefined]) {
      expect(entryForRole(e, role)).toEqual({ id: "1", hours: 2, cost: 0 });
    }
    expect(e.cost).toBe(170);
  });
});

describe("laborByCodeForRole", () => {
  const time = [t("a", "01", "Dan", 2, 170), t("bb", "01", "Ty", 1, 95, false), t("c", "02", "Dan", 3, 255)];
  it("keeps every entry for office", () => {
    expect(laborByCodeForRole(time, "office")).toBe(time);
  });
  it("sums by code with no employee below office", () => {
    const out = laborByCodeForRole(time, "lead");
    expect(out).toEqual([
      { id: "labor:01", code: "01", employee: "Labor", startedAt: time[1].startedAt, hours: 3, cost: 265, notes: "", isApproved: false },
      { id: "labor:02", code: "02", employee: "Labor", startedAt: time[2].startedAt, hours: 3, cost: 255, notes: "", isApproved: true },
    ]);
    expect(time[0].cost).toBe(170);
  });
});
