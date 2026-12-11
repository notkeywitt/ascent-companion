import { describe, expect, it } from "vitest";

import {
  checkCloseDollars,
  checkLaborMonth,
  closeProgress,
  closedMonthWarning,
  invoiceDateWindow,
  jobsHoldingMonth,
  laborRateMismatches,
  laborLabel,
  planCopy,
  planSheet,
  recordsLabel,
  sheetWriteBlocked,
  sheetsCatchUp,
  shortMonth,
  syncLosses,
  type LaborMonthCheck,
} from "./monthClose";

// Seely's Labor tab as readTrackingSheet returned it on 2026-11-14.
const seely = [
  ["October '26 Labor", "Seely - Apartment Remod"],
  ["", "sum ", "min ", "max ", "cost per hour", "total"],
  ["01 31 10", "2", "10/1/2026", "10/2/2026", "$90.00", "$180.00", "", "Total Labor Time", "10"],
  ["01 31 50", "8", "10/1/2026", "10/2/2026", "$75.00", "$600.00", "", "Total Labor Cost", "$780.00"],
  ["", "", "", "", "", "", "", "min ", "max "],
];
const okLabor: LaborMonthCheck = { ok: true, label: "October '26 Labor", problems: [] };
const badLabor: LaborMonthCheck = { ok: false, label: "x", problems: ["wrong"] };

describe("labels", () => {
  it("names the record block for the invoicing month and the labor file for the billing month", () => {
    expect(recordsLabel("2026-10")).toBe("November '26");
    expect(recordsLabel("2026-12")).toBe("January '27");
    expect(laborLabel("2026-10")).toBe("October '26 Labor");
    expect(shortMonth("2027-01")).toBe("January '27");
  });
});

describe("checkLaborMonth", () => {
  it("passes Seely's October tab", () => {
    expect(checkLaborMonth(seely, "2026-10")).toEqual(okLabor);
  });
  it("fails a tab pointed at another month", () => {
    const r = checkLaborMonth(seely, "2026-11");
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toBe(`Labor tab A1 points at "October '26 Labor", not "November '26 Labor".`);
    expect(r.problems[1]).toMatch(/work outside November: row 3 \(01 31 10\) 10\/1\/2026; row 4/);
  });
  it("fails an empty A1 and a missing tab", () => {
    expect(checkLaborMonth([[""]], "2026-10").problems[0]).toMatch(/A1 is empty/);
    expect(checkLaborMonth([], "2026-10").problems).toEqual(["The sheet has no Labor tab."]);
  });
  it("accepts a curly apostrophe and a month with no labor rows", () => {
    expect(checkLaborMonth([["October ’26 Labor"]], "2026-10").ok).toBe(true);
  });
});

describe("checkLaborMonth against JobTread", () => {
  it("passes when the tab's hours match JobTread's, give or take rounding", () => {
    expect(checkLaborMonth(seely, "2026-10", 10).ok).toBe(true);
    expect(checkLaborMonth(seely, "2026-10", 10.03).ok).toBe(true);
  });
  it("stops a tab with stale hours", () => {
    const c = checkLaborMonth(seely, "2026-10", 12.5);
    expect(c.ok).toBe(false);
    expect(c.problems.join(" ")).toMatch(/has 10 hours; JobTread has 12.5 for October/);
  });
  it("stops a tab that lost its link to the labor file", () => {
    // Gormley Studio, 2026-12-10, right after its Labor A1 moved to November.
    const broken = [["November '26 Labor", "Genna Gormley - Studio"], ["#REF!", "", "", "", "cost per hour", "total"]];
    const c = checkLaborMonth(broken, "2026-11", 40);
    expect(c.ok).toBe(false);
    expect(c.problems.join(" ")).toMatch(/cannot read the labor file/);
    expect(checkLaborMonth(broken, "2026-11", 0).ok).toBe(true);
  });
  it("waits when JobTread could not be read", () => {
    expect(checkLaborMonth(seely, "2026-10", null).problems.join(" ")).toMatch(/Could not read JobTread/);
  });
});

describe("syncLosses", () => {
  it("names codes that would not reach the sheet", () => {
    expect(syncLosses({ unmatched: [], deadColumns: [] })).toBe("");
    expect(syncLosses({})).toBe("");
    const why = syncLosses({ unmatched: [{ csi: "01 31 31", amount: 27.69 }], deadColumns: [{ csi: "06 10 20", amount: 10 }] });
    expect(why).toMatch(/^01 31 31, 06 10 20 \(\$37.69\) would not reach the sheet/);
  });
});

// A small Tracking Sheet tab from row 7, laid out like Gormley Studio's on
// 2026-12-11: section rows, a row whose code shows #N/A, a subtotal under each
// section, a blank row, then the total row and the markup row.
function trackingTab(over: Record<number, [string, string]> = {}) {
  const rows: [string, string, string][] = [
    ["01 00 00", "", ""],
    ["01 31 00", "$2,915.00", "$0.00"],
    ["01 31 31", "", "$100.00"],
    ["#N/A", "", ""],
    ["01 51 10", "$500.00", "$770.00"],
    ["", "$3,415.00", "$870.00"],
    ["", "", ""],
    ["48 00 00", "", ""],
    ["48 20 10", "", "$30.00"],
    ["", "$0.00", "$30.00"],
    ["", "", ""],
    ["", "$3,415.00", "$900.00"],
    ["", "$614.70", "$162.00"],
  ];
  for (const [i, [labor, bills]] of Object.entries(over)) rows[Number(i)] = [rows[Number(i)][0], labor, bills];
  return [
    ["CODE", "CURRENT INVOICE", ""],
    [],
    ["", "LABOR", "INVOICES"],
    ...rows,
  ];
}

describe("checkCloseDollars", () => {
  it("passes a sheet that matches JobTread", () => {
    expect(checkCloseDollars(trackingTab(), "2026-10", { bills: 900, labor: 3415 })).toEqual([]);
  });
  it("leaves the bills to JobTread unchecked before the refresh, and allows labor rounding", () => {
    expect(checkCloseDollars(trackingTab(), "2026-10", { labor: 3414.4 })).toEqual([]);
  });
  it("catches a total row that adds a row twice", () => {
    const p = checkCloseDollars(trackingTab({ 11: ["$3,415.00", "$1,670.00"] }), "2026-10", { bills: 900, labor: 3415 });
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/bills total \(C21\) shows \$1,670\.00, but the cost-code rows above it add to \$900\.00/);
  });
  it("catches bills that are not JobTread's", () => {
    const p = checkCloseDollars(trackingTab(), "2026-10", { bills: 800, labor: 3415 });
    expect(p).toEqual([expect.stringMatching(/bills come to \$900\.00; JobTread has \$800\.00 for October \(\$100\.00 over\)/)]);
  });
  it("catches labor priced at another rate", () => {
    const p = checkCloseDollars(trackingTab(), "2026-10", { bills: 900, labor: 3240 });
    expect(p).toEqual([expect.stringMatching(/labor comes to \$3,415\.00; JobTread has \$3,240\.00 for October \(\$175\.00 over\)/)]);
  });
  it("waits when JobTread could not be read", () => {
    expect(checkCloseDollars(trackingTab(), "2026-10", { bills: null })).toEqual([
      expect.stringMatching(/Could not read JobTread's bills/),
    ]);
  });
  it("names a broken cell", () => {
    const p = checkCloseDollars(trackingTab({ 2: ["", "#REF!"] }), "2026-10", { bills: 900 });
    expect(p).toEqual([expect.stringMatching(/bills cell C12 under CURRENT INVOICE shows #REF!/)]);
  });
  it("needs the CURRENT INVOICE columns", () => {
    const tab = trackingTab();
    tab[0] = ["CODE", "", ""];
    expect(checkCloseDollars(tab, "2026-10", {})).toHaveLength(2);
  });
});

// Gormley Studio's Labor tab and part of its JobTread time, November 2026, as
// read on 2026-12-11.
const studioLabor = [
  ["November '26 Labor", "Genna Gormley - Studio"],
  ["", "sum ", "min ", "max ", "cost per hour", "total"],
  ["01 31 00", "26.5", "11/3/2026", "11/30/2026", "$110.00", "$2,915.00"],
  ["01 31 10", "35.64", "11/3/2026", "11/30/2026", "$95.00", "$3,385.80"],
  ["01 31 20", "16.78", "11/2/2026", "11/25/2026", "$75.00", "$1,258.50"],
  ["33 99 99", "4.33", "11/20/2026", "11/20/2026", "", "0"],
];
const studioTime = [
  { code: "01 31 00", employee: "Casey", type: "Gormley Studio - Principal", hours: 26.5, hourlyRate: 110 },
  { code: "01 31 10", employee: "Ty O'Steen", type: "Gormley Studio - PM", hours: 15.5, hourlyRate: 95 },
  { code: "01 31 10", employee: "Ty O'Steen", type: "Gormley - PM", hours: 6, hourlyRate: 90 },
  { code: "01 31 10", employee: "Ty O'Steen", type: "Gormley - PM", hours: 4.5, hourlyRate: 90 },
  { code: "01 31 10", employee: "Seth June", type: "Berger - PM & Lead Carpenter", hours: 3.17, hourlyRate: 85 },
  { code: "01 31 20", employee: "Mehgan Alexandra", type: "Regular Pay", hours: 9.25, hourlyRate: 75 },
  { code: "33 99 99", employee: "Seth June", type: "Gormley - Lead Carpenter", hours: 4.33, hourlyRate: 90 },
  { code: "26 50 00", employee: "Tommy", type: "Gormley Studio - Electrical PM", hours: 2.85, hourlyRate: 95 },
];

describe("laborRateMismatches", () => {
  it("names each person off the sheet's rate, and codes the sheet has no rate or row for", () => {
    expect(laborRateMismatches(studioLabor, studioTime)).toEqual([
      `01 31 10: the sheet charges $95.00/h. In JobTread at another rate: Ty O'Steen 10.5 h at $90.00 ("Gormley - PM"); Seth June 3.17 h at $85.00 ("Berger - PM & Lead Carpenter").`,
      `26 50 00: the Labor tab has no row for this code. JobTread: Tommy 2.85 h at $95.00 ("Gormley Studio - Electrical PM").`,
      `33 99 99: the sheet has no rate for this code, so its hours count as $0 there. JobTread: Seth June 4.33 h at $90.00 ("Gormley - Lead Carpenter").`,
    ]);
  });
  it("lists the rates under a labor gap", () => {
    const p = checkCloseDollars(trackingTab(), "2026-10", { labor: 3240, laborRates: ["01 31 10: off"] });
    expect(p).toHaveLength(2);
    expect(p[0]).toMatch(/Check each against the contract/);
    expect(p[1]).toBe("01 31 10: off");
  });
  it("leaves the rates out when the labor matches", () => {
    expect(checkCloseDollars(trackingTab(), "2026-10", { labor: 3415, laborRates: ["01 31 10: off"] })).toEqual([]);
  });
});

describe("planCopy", () => {
  it("keeps a block that already holds the month", () => {
    expect(planCopy({ mode: "overwrote-existing-month-block", overwroteValues: true })).toBe("keep");
    expect(planCopy({ mode: "overwrote-existing-month-block", overwroteValues: false })).toBe("copy");
    expect(planCopy({ mode: "new-block", overwroteValues: false })).toBe("copy");
  });
});

describe("planSheet", () => {
  const fresh = { mode: "new-block", overwroteValues: false, monthLabel: "November '26", blocksRemaining: 10 };
  it("copies a clean sheet", () => {
    expect(planSheet({ shared: false, dry: fresh, labor: okLabor })).toEqual({ action: "copy", reasons: [] });
  });
  it("skips a shared sheet, a failed read and a failed dry run", () => {
    expect(planSheet({ shared: true, dry: fresh, labor: okLabor }).action).toBe("skip");
    expect(planSheet({ shared: false, readError: "no tab", dry: fresh, labor: okLabor }).reasons).toEqual(["no tab"]);
    expect(planSheet({ shared: false, finalizeError: "No reserved month block", labor: okLabor }).action).toBe("skip");
  });
  it("leaves a filed block alone even when the labor tab has moved on", () => {
    const filed = { mode: "overwrote-existing-month-block", overwroteValues: true, monthLabel: "November '26" };
    expect(planSheet({ shared: false, dry: filed, labor: badLabor }).action).toBe("filed");
  });
  it("skips a sheet whose labor is another month's", () => {
    expect(planSheet({ shared: false, dry: fresh, labor: badLabor })).toEqual({ action: "skip", reasons: ["wrong"] });
  });
  it("skips a sheet whose dollars are not JobTread's", () => {
    expect(planSheet({ shared: false, dry: fresh, labor: okLabor, dollars: ["off"] })).toEqual({ action: "skip", reasons: ["off"] });
  });
  it("warns on the last free blocks", () => {
    expect(planSheet({ shared: false, dry: { ...fresh, blocksRemaining: 0 }, labor: okLabor }).reasons[0]).toMatch(
      /last free/,
    );
  });
});

describe("the month", () => {
  it("counts closed jobs", () => {
    expect(closeProgress(["a", "b", "c"], new Set(["a", "c", "z"]))).toEqual({ closed: 2, total: 3, done: false });
    expect(closeProgress(["a"], new Set(["a"])).done).toBe(true);
    expect(closeProgress([], new Set()).done).toBe(false);
  });
  it("lets a hub action write a sheet only in the sheets' month", () => {
    expect(sheetWriteBlocked("2026-10", "2026-10")).toBe("");
    expect(sheetWriteBlocked("2026-09", "2026-10")).toMatch(/September '26 is closed/);
    expect(sheetWriteBlocked("2026-11", "2026-10")).toMatch(/opens when October '26 closes/);
  });
  it("lets a sheet the close skipped close an earlier month late", () => {
    expect(sheetWriteBlocked("2026-09", "2026-10", false)).toBe("");
    expect(sheetWriteBlocked("2026-09", "2026-10", true)).toMatch(/closed/);
    expect(sheetWriteBlocked("2026-11", "2026-10", false)).toMatch(/opens when/);
    expect(sheetWriteBlocked("2026-08", "2026-10", false)).toMatch(/closed/);
  });
  it("warns on a billing month the sheets have closed", () => {
    expect(closedMonthWarning("2026-09", "2026-10")).toMatch(/September '26 is closed/);
    expect(closedMonthWarning("2026-10", "2026-10")).toBe("");
    expect(closedMonthWarning("2026-11", "2026-10")).toBe("");
  });
  it("dates a month's invoice from its last day to the next month's", () => {
    expect(invoiceDateWindow("2026-10")).toEqual({ from: "2026-10-31", before: "2026-11-30" });
    expect(invoiceDateWindow("2026-11")).toEqual({ from: "2026-11-30", before: "2026-12-31" });
    expect(invoiceDateWindow("2026-12")).toEqual({ from: "2026-12-31", before: "2027-01-31" });
    expect(invoiceDateWindow("2027-01")).toEqual({ from: "2027-01-31", before: "2027-02-28" });
  });
  it("holds the month only on jobs with an invoice for it", () => {
    // October 2026: Pottery Barn and Car Barn had no October invoice and held the sheets on October.
    const jobs = [{ jtJobId: "studio" }, { jtJobId: "potteryBarn" }, { jtJobId: "carBarn" }];
    expect(jobsHoldingMonth(jobs, new Set(["studio", "elsewhere"]))).toEqual([{ jtJobId: "studio" }]);
    expect(jobsHoldingMonth(jobs, new Set())).toEqual([]);
    expect(jobsHoldingMonth(jobs, null)).toEqual(jobs);
  });
  it("catches a stored month up to the month before Home's", () => {
    expect(sheetsCatchUp("2026-07", "2026-11")).toBe("2026-10");
    expect(sheetsCatchUp("2026-10", "2026-11")).toBeNull();
    expect(sheetsCatchUp("2026-11", "2026-11")).toBeNull();
  });
});
