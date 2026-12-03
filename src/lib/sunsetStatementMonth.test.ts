import { describe, expect, it } from "vitest";
import { isSunsetStatementBill } from "./jobtread";
import {
  approvalStatusFor,
  monthKeyLabel,
  statementBillPaid,
  statementMonthKey,
  sunsetMonthFixes,
  sunsetMonthPlan,
} from "./sunsetStatementMonth";
import { defaultPushToQuickBooks } from "./jobtread/billIngestion";

describe("sunsetMonthFixes", () => {
  const inv = { docId: "i1", number: "722479", jobName: "Otis Perkins Addition", status: "draft", name: "Bill", qboIsIgnored: false };
  it("is green when invoices push as Bills and no statement bill pushes", () => {
    expect(sunsetMonthFixes([inv], [{ expId: "11543_Nov2026", docId: "s1", status: "draft", qboIsIgnored: true }])).toEqual([]);
  });
  it("lists each fix with the setting it writes", () => {
    const fixes = sunsetMonthFixes(
      [{ ...inv, name: "Expense", qboIsIgnored: true }, { ...inv, docId: "i2", status: "pending", qboIsIgnored: true }],
      [
        { expId: "11958_Nov2026", docId: "s1", status: "draft", qboIsIgnored: false },
        { expId: "11958_Nov2026", docId: "s2", status: "denied", qboIsIgnored: false },
      ],
    );
    expect(fixes.map((f) => [f.docId, f.change])).toEqual([
      ["i1", { name: "Bill" }],
      ["i1", { qboIsIgnored: false }],
      ["s1", { qboIsIgnored: true }],
    ]);
  });
});

describe("sunsetMonthPlan", () => {
  const rc = (over: object) => ({
    month: "11", year: "2026", invoiceCount: 2, creditCount: 0, netTotal: 100, hasLineItems: true, statementTotal: 100,
    match: { matched: [{ docId: "a", docIds: ["a", "a-cr"] }, { docId: "b" }], missing: [], mismatched: [], extra: [] },
    ...over,
  });
  it("sends every bill behind a green statement's lines, parts included", () => {
    const p = sunsetMonthPlan({ "11958_Nov2026": rc({}), "11543_Oct2026": rc({ month: "10" }) }, "2026-11");
    expect(p.expIds).toEqual(["11958_Nov2026"]);
    expect(p.docIds).toEqual(["a", "a-cr", "b"]);
    expect(p.notGreen).toEqual([]);
    expect(p.statementTotal).toBe(100);
  });
  it("refuses a reconcile that does not list split parts", () => {
    const old = rc({ match: { matched: [{ docId: "a" }], missing: [], mismatched: [], extra: [] } });
    expect(sunsetMonthPlan({ "11958_Nov2026": old }, "2026-11").partsListed).toBe(false);
  });
  it("holds back a statement that is off", () => {
    expect(sunsetMonthPlan({ "11543_Nov2026": rc({ netTotal: 90.01 }) }, "2026-11").notGreen).toEqual(["11543_Nov2026"]);
  });
});

describe("defaultPushToQuickBooks", () => {
  it("keeps statement bills out of QuickBooks, and pushes invoices", () => {
    expect(defaultPushToQuickBooks({ externalId: "722479" })).toBe(true);
    expect(defaultPushToQuickBooks({ externalId: "11543_Nov2026" })).toBe(false);
    expect(defaultPushToQuickBooks({ externalId: "STMT-5279e4f4" })).toBe(false);
  });
});

describe("statementMonthKey", () => {
  it("reads a day or a month", () => {
    expect(statementMonthKey("2026-10-31")).toBe("2026-10");
    expect(statementMonthKey("2026-10")).toBe("2026-10");
  });
  it("refuses junk", () => {
    expect(statementMonthKey("")).toBe("");
    expect(statementMonthKey("2026-13-01")).toBe("");
  });
  it("labels a key", () => {
    expect(monthKeyLabel("2026-10")).toBe("October 2026");
  });
});

describe("statementBillPaid", () => {
  it("is paid when money is applied and nothing is owed", () => {
    expect(statementBillPaid({ amountPaid: 731.01, balance: 0 })).toBe(true);
  });
  it("is not paid as a draft (0 / 0) or partly paid", () => {
    expect(statementBillPaid({ amountPaid: 0, balance: 0 })).toBe(false);
    expect(statementBillPaid({ amountPaid: 100, balance: 50 })).toBe(false);
  });
  it("is not paid when voided", () => {
    expect(statementBillPaid({ amountPaid: 10, balance: 0, status: "denied" })).toBe(false);
  });
});

describe("approvalStatusFor", () => {
  it("sends a Bill to pending and an Expense to approved", () => {
    expect(approvalStatusFor("Bill")).toBe("pending");
    expect(approvalStatusFor("Expense")).toBe("approved");
  });
});

describe("isSunsetStatementBill", () => {
  it("knows both ID formats", () => {
    expect(isSunsetStatementBill("STMT-5279e4f4")).toBe(true);
    expect(isSunsetStatementBill("11543_Oct2026")).toBe(true);
    expect(isSunsetStatementBill("11543_Oct2026_2")).toBe(true);
  });
  it("does not take an invoice number", () => {
    expect(isSunsetStatementBill("715451")).toBe(false);
    expect(isSunsetStatementBill("22PfZeNdFq6u")).toBe(false);
  });
});
