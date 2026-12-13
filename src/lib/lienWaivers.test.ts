import { describe, expect, it } from "vitest";
import {
  finalWaivers,
  groupWaivers,
  lienWaiversNeeded,
  overdueWaivers,
  waiverFindings,
  waiverRows,
  type WaiverBillInput,
  type WaiverRow,
} from "./lienWaivers";

const bill = (over: Partial<WaiverBillInput> = {}): WaiverBillInput => ({
  id: "b1",
  number: 12,
  vendorId: "v1",
  vendorName: "Sage",
  jobId: "j1",
  jobName: "Bunkhouse",
  issueDate: "2026-12-02",
  cost: 1000,
  amountPaid: 0,
  balance: 0,
  paidOn: "",
  ...over,
});
const mark = { on: "2026-12-05", fileName: "", by: "office@x" };
const row = (over: Partial<WaiverBillInput> = {}, marks = {}): WaiverRow => waiverRows([bill(over)], { [over.id ?? "b1"]: marks })[0];

describe("lienWaiversNeeded", () => {
  it("follows the office's choice, else the Subcontractor type", () => {
    expect(lienWaiversNeeded("Subcontractor", null)).toBe(true);
    expect(lienWaiversNeeded("Supplier", null)).toBe(false);
    expect(lienWaiversNeeded("", null)).toBe(false);
    expect(lienWaiversNeeded("Supplier", true)).toBe(true);
    expect(lienWaiversNeeded("Subcontractor", false)).toBe(false);
  });
});

describe("waiverRows", () => {
  it("leaves out credits", () => {
    expect(waiverRows([bill({ cost: -50 }), bill({ id: "b2" })], {}).map((r) => r.billId)).toEqual(["b2"]);
  });
});

describe("overdueWaivers", () => {
  it("wants a conditional waiver once any payment went out", () => {
    expect(overdueWaivers(row(), "2026-12-13")).toEqual([]);
    expect(overdueWaivers(row({ amountPaid: 400, balance: 600 }), "2026-12-13")).toEqual(["conditional"]);
    expect(overdueWaivers(row({ amountPaid: 400, balance: 600 }, { conditional: mark }), "2026-12-13")).toEqual([]);
  });
  it("wants an unconditional waiver 30 days after the bill is paid in full", () => {
    const paid = { amountPaid: 1000, balance: 0, paidOn: "2026-12-03" };
    expect(overdueWaivers(row(paid, { conditional: mark }), "2027-01-01")).toEqual([]);
    expect(overdueWaivers(row(paid, { conditional: mark }), "2027-01-02")).toEqual(["unconditional"]);
    expect(overdueWaivers(row(paid, { conditional: mark, unconditional: mark }), "2027-02-01")).toEqual([]);
  });
  it("never warns on a bill issued before Dec 1, 2026", () => {
    expect(overdueWaivers(row({ issueDate: "2026-11-30", amountPaid: 1000, paidOn: "2026-11-30" }), "2027-06-01")).toEqual([]);
  });
});

describe("waiverFindings", () => {
  it("keys each warning by bill and kind", () => {
    const f = waiverFindings([row({ amountPaid: 1000, paidOn: "2026-12-03" })], "2027-01-10");
    expect(f.map((x) => x.key)).toEqual(["b1:conditional", "b1:unconditional"]);
    expect(f[0].title).toContain("Sage bill #12");
  });
});

describe("groupWaivers and finalWaivers", () => {
  const rows = waiverRows(
    [
      bill({ id: "a", vendorId: "v2", vendorName: "Preferred Plumbing", issueDate: "2026-10-01" }),
      bill({ id: "b", vendorId: "v2", vendorName: "Preferred Plumbing", issueDate: "2026-11-01" }),
      bill({ id: "c", jobId: "j0", jobName: "Annex" }),
    ],
    { a: { unconditional: mark } },
  );
  it("groups by job, vendor, newest bill first", () => {
    const g = groupWaivers(rows);
    expect(g.map((j) => j.jobName)).toEqual(["Annex", "Bunkhouse"]);
    expect(g[1].vendors[0].rows.map((r) => r.billId)).toEqual(["b", "a"]);
  });
  it("judges each vendor by its last bill", () => {
    expect(finalWaivers(rows.filter((r) => r.jobId === "j1"))).toEqual({ vendors: 1, missing: ["Preferred Plumbing"] });
  });
});
