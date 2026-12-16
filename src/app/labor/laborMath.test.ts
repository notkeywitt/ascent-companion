import { describe, expect, it } from "vitest";
import { expectedCents, laborHours, rateMismatch, sumCost, sumHours, toCents } from "./laborMath";

// Cedar: 4.7 sick (unpaid) + 2h13m safety + 1h23m office admin = 8h18m (8.3 hrs), $270.00
const sick = { hours: 4.7, cost: 0, hourlyRate: null };
const safety = { hours: 133 / 60, cost: 166.25, hourlyRate: 75 };
const admin = { hours: 83 / 60, cost: 103.75, hourlyRate: 75 };

describe("labor hours", () => {
  it("shows hours and minutes, never a rounded decimal", () => {
    expect(laborHours(133 / 60)).toBe("2 hrs 13 min");
    expect(laborHours(83 / 60)).toBe("1 hr 23 min");
    expect(laborHours(1)).toBe("1 hr");
    expect(laborHours(0.75)).toBe("45 min");
    expect(laborHours(0)).toBe("0 min");
  });
  it("adds whole minutes so fractional hours do not drift", () => {
    expect(laborHours(sumHours([sick, safety, admin]))).toBe("8 hrs 18 min");
    expect(sumHours([sick, safety, admin])).toBeCloseTo(8.3, 10);
    expect(sumHours([{ hours: 2.2, cost: 0 }, { hours: 1.4, cost: 0 }, { hours: 4.7, cost: 0 }])).toBeCloseTo(8.3, 10);
  });
});

describe("labor dollars", () => {
  it("adds in cents so a total is exactly its rows", () => {
    expect(sumCost([sick, safety, admin])).toBe(270);
    expect(sumCost([{ hours: 1, cost: 0.1 }, { hours: 1, cost: 0.2 }])).toBe(0.3);
    expect(toCents(166.25)).toBe(16625);
  });
  it("hours x rate from whole minutes", () => {
    expect(expectedCents(2.2, 75)).toBe(16500);
    expect(expectedCents(133 / 60, 75)).toBe(16625);
  });
  it("group totals equal the sum of their rows", () => {
    const rows = [safety, admin, sick];
    const parts = rows.map((r) => toCents(r.cost)).reduce((a, b) => a + b, 0);
    expect(sumCost(rows) * 100).toBe(parts);
  });
});

describe("rate mismatch note", () => {
  it("is quiet when the amount is hours x rate", () => {
    expect(rateMismatch(safety)).toBeNull();
    expect(rateMismatch(admin)).toBeNull();
    expect(rateMismatch(sick)).toBeNull();
  });
  it("says so in plain English when JobTread's amount differs", () => {
    expect(rateMismatch({ hours: 2, cost: 151.25, hourlyRate: 75 })).toBe("Amount is $1.25 more than hours × rate");
    expect(rateMismatch({ hours: 2, cost: 148.75, hourlyRate: 75 })).toBe("Amount is $1.25 less than hours × rate");
    expect(rateMismatch({ hours: 2, cost: 50, hourlyRate: null })).toBe("Has a dollar amount but no pay rate");
  });
});
