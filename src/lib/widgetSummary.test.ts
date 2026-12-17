import { describe, expect, it } from "vitest";

import { cleanCount, daysUntilDayOfMonth, settledValue, shapeWidgetSummary } from "./widgetSummary";

// Noon UTC is the same calendar day in the company's timezone.
const day = (iso: string) => new Date(`${iso}T20:00:00Z`);

describe("daysUntilDayOfMonth", () => {
  it("counts to a later day this month", () => {
    expect(daysUntilDayOfMonth(day("2026-12-05"), 10)).toBe(5);
  });
  it("is 0 on the day itself", () => {
    expect(daysUntilDayOfMonth(day("2026-12-15"), 15)).toBe(0);
  });
  it("rolls to next month once the day has passed", () => {
    expect(daysUntilDayOfMonth(day("2026-12-17"), 10)).toBe(24);
  });
  it("rolls over the new year", () => {
    expect(daysUntilDayOfMonth(day("2026-12-20"), 15)).toBe(26);
  });
  it("uses the last day of a short month", () => {
    expect(daysUntilDayOfMonth(day("2027-02-20"), 31)).toBe(8);
  });
});

describe("shapeWidgetSummary", () => {
  const now = day("2026-12-17");

  it("passes real counts through and is not partial", () => {
    const s = shapeWidgetSummary(
      { billsToReview: 4, billsToApprove: 2, billsMissingFromJobTread: 1, sopsToReview: 3, sopsEditedInDrive: 0 },
      now,
      10,
      15,
    );
    expect(s).toMatchObject({ billsToReview: 4, billsToApprove: 2, billsMissingFromJobTread: 1, sopsToReview: 3, sopsEditedInDrive: 0, daysToCutoff: 24, daysToInvoiceSend: 29, partial: false });
    expect(s.updatedAt).toBe(now.toISOString());
  });

  it("falls back to null, never a wrong 0, when nothing could be read", () => {
    const s = shapeWidgetSummary({}, now, 10, 15);
    expect(s.billsToReview).toBeNull();
    expect(s.billsToApprove).toBeNull();
    expect(s.billsMissingFromJobTread).toBeNull();
    expect(s.sopsToReview).toBeNull();
    expect(s.sopsEditedInDrive).toBeNull();
    expect(s.partial).toBe(true);
    expect(s.daysToCutoff).toBe(24);
  });

  it("keeps good counts when only some reads failed", () => {
    const s = shapeWidgetSummary({ billsToReview: 7, billsToApprove: undefined, sopsToReview: 2 }, now, 10, 15);
    expect(s.billsToReview).toBe(7);
    expect(s.billsToApprove).toBeNull();
    expect(s.partial).toBe(true);
  });

  it("always returns every field, so the widget never meets a missing one", () => {
    expect(Object.keys(shapeWidgetSummary({}, now, 10, 15)).sort()).toEqual(
      ["billsMissingFromJobTread", "billsToApprove", "billsToReview", "daysToCutoff", "daysToInvoiceSend", "partial", "sopsEditedInDrive", "sopsToReview", "updatedAt"],
    );
  });

  it("carries no extra fields from the reads (counts only)", () => {
    const s = shapeWidgetSummary({ billsToReview: 1, vendor: "Acme", amount: 99 } as never, now, 10, 15);
    expect(JSON.stringify(s)).not.toMatch(/Acme|99/);
  });
});

describe("cleanCount", () => {
  it("accepts whole numbers of zero or more", () => {
    expect(cleanCount(0)).toBe(0);
    expect(cleanCount(12)).toBe(12);
    expect(cleanCount(3.9)).toBe(3);
  });
  it("turns anything else into null", () => {
    for (const v of [-1, NaN, Infinity, "5", null, undefined, {}]) expect(cleanCount(v)).toBeNull();
  });
});

describe("settledValue", () => {
  it("gives the value of a finished read and undefined for a failed one", () => {
    expect(settledValue({ status: "fulfilled", value: 5 })).toBe(5);
    expect(settledValue({ status: "rejected", reason: new Error("x") })).toBeUndefined();
  });
});
