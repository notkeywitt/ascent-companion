import { describe, expect, it } from "vitest";
import { monthCreditsExternalId, monthCreditsLines, statementBillLines, statementIssueDate } from "./sunsetStatementBill";

describe("monthCreditsLines", () => {
  // November 2026: the statements print $13,452.92 with $260.97 of discounts; the
  // invoices behind their lines total $13,616.89 (Ferron carried −163.97 from October).
  const nov = [
    { total: "13721.59", discount: "260.97" },
    { total: "-268.67", discount: "" },
  ];
  it("brings the invoices down to the statements' net", () => {
    const r = monthCreditsLines(nov, 13616.89, "leaf", "88 70 00");
    expect(r.lines.map((l) => l.unitCost)).toEqual([-260.97, -163.97]);
    expect(r.net).toBe(-424.94);
    expect(Math.round((13616.89 + r.net) * 100) / 100).toBe(13191.95);
  });
  it("is empty when nothing is owed back", () => {
    expect(monthCreditsLines([{ total: "100", discount: "0" }], 100, "l", "c")).toEqual({ lines: [], net: 0 });
  });
  it("is not a statement bill's id", () => {
    expect(monthCreditsExternalId("2026-11")).toBe("SUNSET-CREDITS-2026-11");
  });
});

const stmt = {
  expId: "STMT-1a2b3c4d",
  project: "Smith - Remodel",
  statementDate: "2026-10-31",
  statementNumber: "123456",
  total: "1000.00",
  discount: "20.00",
};

describe("statementIssueDate", () => {
  it("keeps a full date", () => {
    expect(statementIssueDate("2026-10-31")).toBe("2026-10-31");
  });
  it("takes the last day of a month-only date", () => {
    expect(statementIssueDate("2026-09")).toBe("2026-09-30");
    expect(statementIssueDate("2028-2")).toBe("2028-02-29");
  });
  it("refuses a missing or odd date", () => {
    expect(statementIssueDate("")).toBe("");
    expect(statementIssueDate("2026")).toBe("");
    expect(statementIssueDate("2026-13")).toBe("");
  });
});

describe("statementBillLines", () => {
  it("bills the total and the discount as a negative line, both coded", () => {
    const r = statementBillLines(stmt, "leaf1", "88 70 00");
    if ("error" in r) throw new Error(r.error);
    expect(r.net).toBe(980);
    expect(r.lines.map((l) => l.unitCost)).toEqual([1000, -20]);
    expect(r.lines.every((l) => l.jobCostItemId === "leaf1" && l.costCode === "88 70 00")).toBe(true);
    expect(r.lines[0].name).toBe("Sunset statement 123456 — Smith - Remodel");
  });
  it("leaves out a zero or blank discount", () => {
    for (const discount of ["0", ""]) {
      const r = statementBillLines({ ...stmt, discount }, "leaf1", "88 70 00");
      if ("error" in r) throw new Error(r.error);
      expect(r.lines).toHaveLength(1);
      expect(r.net).toBe(1000);
    }
  });
  it("bills a credit statement as a negative bill with no discount", () => {
    const r = statementBillLines({ ...stmt, total: "-268.67", discount: "0" }, "leaf1", "88 70 00");
    if ("error" in r) throw new Error(r.error);
    expect(r.net).toBe(-268.67);
    expect(r.lines.map((l) => l.unitCost)).toEqual([-268.67]);
    expect(statementBillLines({ ...stmt, total: "-268.67", discount: "5" }, "l", "c")).toEqual({
      error: "a credit statement should have no discount",
    });
    expect(statementBillLines({ ...stmt, total: "0" }, "l", "c")).toEqual({ error: "the statement total is missing" });
  });
  it("refuses a statement it would bill wrong", () => {
    expect(statementBillLines({ ...stmt, total: "" }, "l", "c")).toEqual({ error: "the statement total is missing" });
    expect(statementBillLines({ ...stmt, discount: "abc" }, "l", "c")).toEqual({
      error: "the prompt discount did not read",
    });
    expect(statementBillLines({ ...stmt, discount: "1000" }, "l", "c")).toEqual({
      error: "the discount is not below the total",
    });
  });
});
