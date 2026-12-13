/**
 * CONNECT BILLS AND LABOR — pinned: a bill or day of time connects only when
 * every one of its lines is on the invoice; the deposit is ignored; what is
 * already held or held by another invoice is never connected again.
 */
import { describe, expect, it } from "vitest";
import { planInvoiceConnect } from "./invoiceConnect";

const line = (id: string, costCodeId: string, cost: number, code = "01 31 00") => ({
  id, name: id, description: null, quantity: 1, unitCost: cost, unitPrice: cost * 1.18, cost, price: cost * 1.18,
  isTaxable: true, code, costCodeId, costTypeId: null, unitId: null, jobCostItemId: null, groupId: null,
});

const state = (lines: ReturnType<typeof line>[], held: string[] = []) => ({
  id: "inv", jobId: "job", type: "customerInvoice", number: 503, status: "pending", issueDate: "2026-11-30",
  inQbo: true, amountPaid: 0, price: 0, cost: 0, tax: 0, taxRate: 0, lines, groups: [],
  bills: held.filter((h) => h.startsWith("b")).map((id) => ({ id, label: id, cost: 0, status: "pending" })),
  time: held.filter((h) => h.startsWith("t")).map((id) => ({ id, who: "x", startedAt: null })),
});

const src = {
  jobId: "job", year: 2026, month: 11, billLines: [], header: {} as any,
  leaves: { leaf: { id: "leaf", name: "Principal", costCodeId: "cc1", code: "01 31 00", codeName: "", costTypeId: null, unitId: null } },
  uninvoiced: {
    lines: [
      { key: "v1", label: "Vendor", isSunset: false, bills: [{ id: "b1", label: "#1", cost: 100 }, { id: "b2", label: "#2", cost: 70 }] },
      {
        key: "time",
        label: "Labor",
        timeEntries: [
          { id: "t1", employee: "Casey", hours: 1, rate: 105, cost: 105, costItemId: "leaf", startedAt: "2026-11-03T18:00:00Z" },
          { id: "t2", employee: "Ty", hours: 1, rate: 105, cost: 105, costItemId: "leaf", startedAt: "2026-11-03T20:00:00Z" },
        ],
      },
    ],
  },
} as any;

const built = {
  input: {}, billIds: ["b1", "b2"], timeEntryIds: ["t1", "t2"], price: 0,
  lines: [
    { origin: "bill:b1", group: "g", costCodeId: "cc2", cost: 60, price: 0 },
    { origin: "bill:b1", group: "g", costCodeId: "cc2", cost: 40, price: 0 },
    { origin: "bill:b2", group: "g", costCodeId: "cc3", cost: 70, price: 0 },
    { origin: "time:2026-11-03|leaf", group: "Time Cost for Tue, Nov 3, 2026", costCodeId: "cc1", cost: 210, price: 0 },
  ],
};

describe("planInvoiceConnect", () => {
  it("connects what the invoice carries in full, leaves a part-carried bill, ignores the deposit", () => {
    const s = state([line("a", "cc2", 60), line("c", "cc1", 210), line("d", "cc9", -21000, "CD"), line("e", "cc3", 70)]);
    const p = planInvoiceConnect(s as any, src, built as any, new Set());
    expect(p.bills.map((b) => b.id)).toEqual(["b2"]);
    expect(p.time.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(p.partly).toEqual(["Vendor #1"]);
    expect(p.unexplained.map((l) => l.name)).toEqual(["a"]);
  });

  it("never connects what this or another invoice already holds", () => {
    const s = state([line("a", "cc2", 60), line("b", "cc2", 40), line("c", "cc1", 210), line("e", "cc3", 70)], ["b1"]);
    const p = planInvoiceConnect(s as any, src, built as any, new Set(["t2"]));
    expect(p.bills.map((b) => b.id)).toEqual(["b2"]);
    expect(p.time.map((t) => t.id)).toEqual(["t1"]);
    expect(p.unexplained).toEqual([]);
  });
});
