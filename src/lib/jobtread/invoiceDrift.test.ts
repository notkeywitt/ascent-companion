/**
 * DRAFT INVOICE CHECK — does the draft still hold what its bills and labor say?
 *
 * Pinned: a draft that matches reads in sync (a hand-typed line and the
 * deposit do not count against it); each way a bill or time entry can come
 * apart from the draft marks THAT bill or entry; a line nothing explains is
 * listed on its own; and a rebuild that is refused still compares the billed
 * lists.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./core", () => ({ pave: vi.fn(), pageAll: vi.fn() }));
vi.mock("./sunsetStatements", () => ({ getUninvoicedBills: vi.fn() }));

import { buildInvoiceDraft, dayLabel, dayOf, type InvoiceDraftSource } from "./invoiceDraft";
import type { DraftInvoiceLine, DraftInvoiceState } from "./invoiceDraftUpdate";
import { compareDraft } from "./invoiceDrift";

const TY_START = "2026-11-14T16:00:00.000Z";

// Markup 1.18. Move-in 160 → 188.80, Dig 270 → 318.60, Ty's day 190 → 224.20.
const source = (tyHours = 2): InvoiceDraftSource => {
  const tyCost = tyHours * 95;
  return {
    jobId: "JOB1",
    year: 2026,
    month: 11,
    uninvoiced: {
      customer: { id: "A1", name: "Ruhmann-Warren" },
      job: { id: "JOB1", name: "Beach Shack" },
      total: 430 + tyCost,
      lines: [
        {
          key: "B1",
          label: "Dirt Doctors",
          cost: 430,
          billIds: ["B1"],
          isSunset: false,
          bills: [{ id: "B1", label: "INV-f29", cost: 430, invoiced: false }],
        },
        {
          key: "time",
          label: "Time & labor (1 entry)",
          cost: tyCost,
          billIds: [],
          isSunset: false,
          timeEntries: [{ id: "T1", employee: "Ty", hours: tyHours, rate: 95, cost: tyCost, costItemId: "LEAF-PM", startedAt: TY_START }],
        },
      ],
      invoice: {
        jobNumber: "43",
        address: "",
        accountName: "",
        contactName: "",
        email: "",
        markup: 1.18,
        fee: Math.round((28.8 + 48.6 + tyCost * 0.18) * 100) / 100,
        divisions: { "31 00 00": "Earthwork", "01 00 00": "General Requirements" },
      },
    },
    billLines: [
      { billId: "B1", name: "Move-in", description: null, quantity: 1, unitCost: 160, cost: 160, isTaxable: true, jobCostItemId: "LEAF-31", costCodeId: "CC-312300", code: "31 23 00", codeName: "Excavation and Fill", costTypeId: "CT", unitId: null },
      { billId: "B1", name: "Dig", description: null, quantity: 2, unitCost: 135, cost: 270, isTaxable: true, jobCostItemId: "LEAF-31", costCodeId: "CC-312300", code: "31 23 00", codeName: "Excavation and Fill", costTypeId: "CT", unitId: null },
    ],
    leaves: {
      "LEAF-PM": { id: "LEAF-PM", name: "Project Management", costCodeId: "CC-013110", code: "01 31 10", codeName: "Project Management", costTypeId: "CT-LABOR", unitId: "U-HOURS" },
    },
    header: {
      fromName: "Ascent Building Co.",
      fromAddress: null,
      toName: "Don",
      toAddress: "149 Peninsula Rd",
      jobLocationName: "Ruhmann-Warren",
      jobLocationAddress: "149 Peninsula Rd",
      taxRate: 0.0835,
    },
  };
};

const line = (over: Partial<DraftInvoiceLine> & { id: string }): DraftInvoiceLine => ({
  name: "Line",
  description: null,
  quantity: 1,
  unitCost: 0,
  unitPrice: 0,
  cost: 0,
  price: 0,
  isTaxable: true,
  code: "31 23 00",
  costCodeId: "CC-312300",
  costTypeId: "CT",
  unitId: null,
  jobCostItemId: "LEAF-31",
  groupId: null,
  ...over,
});

/** The draft exactly as Create draft invoice left it, plus a hand line and the deposit. */
const matching = (): DraftInvoiceState => ({
  id: "INV",
  jobId: "JOB1",
  type: "customerInvoice",
  number: 412,
  status: "draft",
  issueDate: "2026-11-30",
  inQbo: false,
  amountPaid: 0,
  price: 0,
  cost: 0,
  tax: 0,
  taxRate: 0.0835,
  lines: [
    line({ id: "L1", name: "Move-in", unitCost: 160, unitPrice: 188.8, cost: 160, price: 188.8, groupId: "G2" }),
    line({ id: "L2", name: "Dig", quantity: 2, unitCost: 135, unitPrice: 159.3, cost: 270, price: 318.6, groupId: "G2" }),
    line({ id: "L5", name: "Project Management", quantity: 2, unitCost: 95, unitPrice: 112.1, cost: 190, price: 224.2, code: "01 31 10", costCodeId: "CC-013110", jobCostItemId: "LEAF-PM", groupId: "G4" }),
    line({ id: "L3", name: "Courtesy credit", unitPrice: -50, price: -50, code: "", costCodeId: null, jobCostItemId: null, isTaxable: false }),
    line({ id: "L4", name: "Deposit", unitCost: -1000, unitPrice: -1000, cost: -1000, price: -1000, code: "CD", costCodeId: "CC-CD", jobCostItemId: "LEAF-CD", isTaxable: false }),
  ],
  groups: [
    { id: "G1", name: "31 00 00 Earthwork", description: null, parentId: null, showChildren: true },
    { id: "G2", name: "Dirt Doctors Bill INV-f29", description: "Beach Shack - Dirt Doctors", parentId: "G1", showChildren: true },
    { id: "G3", name: "01 31 10 Project Management", description: null, parentId: null, showChildren: true },
    { id: "G4", name: `Time Cost for ${dayLabel(dayOf(TY_START))}`, description: null, parentId: "G3", showChildren: true },
  ],
  bills: [{ id: "B1", label: "Dirt Doctors #7", cost: 430, status: "pending" }],
  time: [{ id: "T1", who: "Ty", startedAt: TY_START }],
});

const check = (state: DraftInvoiceState, src = source()) => compareDraft(state, src, buildInvoiceDraft(src));

describe("compareDraft", () => {
  it("reads in sync when the draft holds the month (a hand line and the deposit do not count)", () => {
    const d = check(matching());
    expect(d.inSync).toBe(true);
    expect([d.bills, d.time, d.lines, d.unchecked]).toEqual([[], [], [], null]);
    expect(d.jobLabel).toBe("Ruhmann-Warren - Beach Shack");
    expect(d.ym).toBe("2026-11");
  });

  it("marks a bill whose line changed after the draft was built", () => {
    const s = matching();
    s.lines[1] = { ...s.lines[1], quantity: 1, unitCost: 200, unitPrice: 236, cost: 200, price: 236 };
    const d = check(s);
    expect(d.inSync).toBe(false);
    expect(d.bills.map((m) => [m.id, m.label, m.why])).toEqual([["B1", "Dirt Doctors INV-f29", expect.stringMatching(/^Changed since/)]]);
    expect(d.time).toEqual([]);
    expect(d.lines).toEqual([]);
  });

  it("marks a time entry whose hours changed after the draft was built", () => {
    const d = check(matching(), source(3));
    expect(d.bills).toEqual([]);
    expect(d.time.map((m) => [m.id, m.label, m.why])).toEqual([["T1", "Ty, Nov 14", expect.stringMatching(/hours, rate or cost code/)]]);
  });

  it("marks what is not on the draft, and what is on it but no longer belongs", () => {
    const s = matching();
    s.bills = [...s.bills, { id: "BX", label: "Acme #9", cost: 80, status: "denied" }];
    s.time = [{ id: "T9", who: "Casey", startedAt: "2026-10-30T16:00:00.000Z" }];
    const d = check(s);
    expect(d.bills.map((m) => [m.id, m.why])).toEqual([["BX", expect.stringMatching(/voided/)]]);
    expect(d.time.map((m) => [m.id, m.label, m.why])).toEqual([
      ["T1", "Ty, Nov 14", "Not on the draft invoice yet."],
      ["T9", "Casey, Oct 30", expect.stringMatching(/no longer in this month's labor/)],
    ]);
  });

  it("lists a line that nothing behind it explains (changed in JobTread)", () => {
    const s = matching();
    s.lines.push(line({ id: "L9", name: "Extra dirt", unitCost: 40, unitPrice: 47.2, cost: 40, price: 47.2 }));
    const d = check(s);
    expect(d.inSync).toBe(false);
    expect(d.lines).toEqual([{ id: "L9", name: "Extra dirt", price: 47.2 }]);
    expect(d.bills).toEqual([]);
  });

  it("still compares the billed lists when the rebuild is refused", () => {
    const s = matching();
    s.bills = [];
    const d = compareDraft(s, source(), null, "These have no budget item to attach to.");
    expect(d.inSync).toBe(false);
    expect(d.unchecked).toMatch(/no budget item/);
    expect(d.bills.map((m) => [m.id, m.why])).toEqual([["B1", "Not on the draft invoice yet."]]);
  });
});
