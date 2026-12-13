/**
 * UPDATE DRAFT INVOICE — rebuild the month's draft in place (same number).
 *
 * Pinned: which lines stay, come off or are kept; that the deposit is carried;
 * the total the update must land on; the billed list (references) it ends with;
 * and the write's guards — a changed draft is refused, a total that did not
 * land is put back, and nothing past draft is ever touched.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// ---- a tiny JobTread for the write tests ----
type Store = {
  head: Record<string, unknown>;
  lines: any[];
  groups: any[];
  bills: any[];
  time: any[];
  /** price JobTread reports after each lineItems update, in order */
  pricesAfter: number[];
};
let store: Store;
const calls: Record<string, any>[] = [];

vi.mock("./core", () => ({
  pave: vi.fn(async (_cfg: unknown, q: Record<string, any>) => {
    calls.push(q);
    if (q.updateDocument) {
      if (q.updateDocument.$.lineItems) store.head.price = store.pricesAfter.shift() ?? store.head.price;
      return { updateDocument: { document: { ...store.head } } };
    }
    if (q.deleteDocumentReference) {
      const { _type, id } = q.deleteDocumentReference.$.reference;
      if (_type === "document") store.bills = store.bills.filter((b) => b.id !== id);
      else store.time = store.time.filter((t) => t.id !== id);
      return {};
    }
    if (q.createDocumentReference) {
      const { _type, id } = q.createDocumentReference.$.reference;
      if (_type === "document") store.bills.push({ id, type: "vendorBill", status: "pending", number: 1, cost: 0 });
      else store.time.push({ id, startedAt: null, user: { name: "x" } });
      return {};
    }
    if (q.document) return { document: { ...store.head } };
    return {};
  }),
  pageAll: vi.fn(async (_cfg: unknown, opts: { label: string }) => {
    if (opts.label.includes("costItems")) return store.lines;
    if (opts.label.includes("costGroups")) return store.groups;
    if (opts.label.includes("referencedDocuments")) return store.bills;
    if (opts.label.includes("referencedTimeEntries")) return store.time;
    return [];
  }),
}));
vi.mock("./sunsetStatements", () => ({ getUninvoicedBills: vi.fn() }));

import { buildInvoiceDraft, type InvoiceDraftSource } from "./invoiceDraft";
import {
  draftFingerprint,
  draftUpdateRefusal,
  carryCollapsed,
  planDraftUpdate,
  restoreLineItems,
  sendDraftUpdate,
  type DraftInvoiceLine,
  type DraftInvoiceState,
} from "./invoiceDraftUpdate";

// Markup 1.18. Move-in 160 → 188.80, Dig 270 → 318.60, Ty's day 190 → 224.20.
const source = (): InvoiceDraftSource => ({
  jobId: "JOB1",
  year: 2026,
  month: 11,
  uninvoiced: {
    customer: { id: "A1", name: "Ruhmann-Warren" },
    job: { id: "JOB1", name: "Beach Shack" },
    total: 620,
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
        cost: 190,
        billIds: [],
        isSunset: false,
        timeEntries: [
          { id: "T1", employee: "Ty", hours: 2, rate: 95, cost: 190, costItemId: "LEAF-PM", startedAt: "2026-11-14T16:00:00.000Z" },
        ],
      },
    ],
    invoice: {
      jobNumber: "43",
      address: "",
      accountName: "",
      contactName: "",
      email: "",
      markup: 1.18,
      fee: 111.6,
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
});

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

// The draft as the office left it: Move-in as built, Dig at an old amount, a
// credit typed by hand, the deposit, a voided bill and last month's time still
// marked billed by it.
const draft = (): DraftInvoiceState => ({
  id: "INV",
  jobId: "JOB1",
  type: "customerInvoice",
  number: 412,
  status: "draft",
  issueDate: "2026-12-01",
  inQbo: false,
  amountPaid: 0,
  price: -624.8, // 188.80 + 236 − 50 − 1000
  cost: -640,
  tax: 0,
  taxRate: 0.0835,
  lines: [
    line({ id: "L1", name: "Move-in", quantity: 1, unitCost: 160, unitPrice: 188.8, cost: 160, price: 188.8, groupId: "G2" }),
    line({ id: "L2", name: "Dig", quantity: 1, unitCost: 200, unitPrice: 236, cost: 200, price: 236, groupId: "G2" }),
    line({ id: "L3", name: "Courtesy credit", unitPrice: -50, price: -50, code: "", costCodeId: null, jobCostItemId: null, isTaxable: false }),
    line({ id: "L4", name: "Deposit", unitCost: -1000, unitPrice: -1000, cost: -1000, price: -1000, code: "CD", costCodeId: "CC-CD", jobCostItemId: "LEAF-CD", isTaxable: false }),
  ],
  groups: [
    { id: "G1", name: "31 00 00 Earthwork", description: null, parentId: null, showChildren: true },
    { id: "G2", name: "Dirt Doctors Bill INV-f29", description: "Beach Shack - Dirt Doctors", parentId: "G1", showChildren: true },
  ],
  bills: [
    { id: "B1", label: "Dirt Doctors #7", cost: 430, status: "pending" },
    { id: "BX", label: "Acme #9", cost: 80, status: "denied" },
  ],
  time: [{ id: "T9", who: "Casey", startedAt: "2026-10-30T16:00:00.000Z" }],
});

const plan = (keep?: string[]) => {
  const src = source();
  return planDraftUpdate(draft(), src, buildInvoiceDraft(src), keep);
};

describe("planDraftUpdate", () => {
  it("keeps what matches, and lists what the rebuild does not make", () => {
    const p = plan();
    expect(p.unchanged).toBe(1); // Move-in
    expect(p.added).toEqual({ count: 2, price: 542.8 }); // Dig 318.60 + Ty 224.20
    expect(p.offLines.map((o) => [o.name, o.keepByDefault])).toEqual([
      ["Dig", false], // a bill line at its old amount: the rebuild replaces it
      ["Courtesy credit", true], // no cost behind it: typed by hand
    ]);
    expect(p.kept).toEqual(["L3"]);
  });

  it("carries the deposit and kept lines, and lands on their total", () => {
    const p = plan();
    expect(p.deposit).toEqual({ count: 1, price: -1000 });
    expect(p.after.price).toBe(-318.4); // 731.60 − 50 − 1000
    const tail = p.lineItems.slice(-2) as any[];
    expect(tail.map((i) => [i.name, i.unitPrice, i.isTaxable, i.id])).toEqual([
      ["Courtesy credit", -50, false, undefined],
      ["Deposit", -1000, false, undefined],
    ]);
    expect(tail[1].jobCostItemId).toBe("LEAF-CD");
  });

  it("drops a hand line the office unticks", () => {
    const p = plan([]);
    expect(p.kept).toEqual([]);
    expect(p.after.price).toBe(-268.4);
    expect(p.lineItems.some((i: any) => i.name === "Courtesy credit")).toBe(false);
  });

  it("works out the billed list the draft must end with", () => {
    const p = plan();
    expect(p.refs.addBills).toEqual([]);
    expect(p.refs.removeBills.map((b) => [b.id, b.why])).toEqual([["BX", "voided"]]);
    expect(p.refs.addTime.map((t) => [t.id, t.who, t.cost])).toEqual([["T1", "Ty", 190]]);
    expect(p.refs.removeTime.map((t) => t.id)).toEqual(["T9"]);
    expect(p.billIds).toEqual(["B1"]);
    expect(p.timeEntryIds).toEqual(["T1"]);
  });
});

describe("carryCollapsed", () => {
  it("closes a rebuilt group that was closed on the draft, by name path", () => {
    const st = draft();
    st.groups[1].showChildren = false;
    const tree = [
      { _type: "costGroup", name: "31 00 00 Earthwork", lineItems: [
        { _type: "costGroup", name: "Dirt Doctors Bill INV-f29", lineItems: [] },
        { _type: "costGroup", name: "Other Bill", lineItems: [] },
      ] },
    ];
    const out = carryCollapsed(st, tree) as any[];
    expect(out[0].showChildren).toBeUndefined();
    expect(out[0].lineItems[0].showChildren).toBe(false);
    expect(out[0].lineItems[1].showChildren).toBeUndefined();
  });
});

describe("draftUpdateRefusal", () => {
  it("touches only an unpaid draft on this job that never reached QuickBooks", () => {
    expect(draftUpdateRefusal(draft(), "JOB1")).toBeNull();
    expect(draftUpdateRefusal({ ...draft(), status: "pending" }, "JOB1")).toMatch(/already been sent/);
    expect(draftUpdateRefusal({ ...draft(), inQbo: true }, "JOB1")).toMatch(/QuickBooks/);
    expect(draftUpdateRefusal({ ...draft(), amountPaid: 10 }, "JOB1")).toMatch(/payment/);
    expect(draftUpdateRefusal(draft(), "JOB2")).toMatch(/another job/);
  });
});

describe("restoreLineItems", () => {
  it("rebuilds the draft's own tree as new lines", () => {
    const tree = restoreLineItems(draft()) as any[];
    expect(tree.map((i) => i.name)).toEqual(["31 00 00 Earthwork", "Courtesy credit", "Deposit"]);
    expect(tree[0].lineItems[0].name).toBe("Dirt Doctors Bill INV-f29");
    expect(tree[0].lineItems[0].lineItems.map((i: any) => i.name)).toEqual(["Move-in", "Dig"]);
    expect(JSON.stringify(tree)).not.toMatch(/"id"/);
  });
});

// ---- the write ----
const toStore = (s: DraftInvoiceState, pricesAfter: number[]): Store => ({
  head: {
    id: s.id,
    type: s.type,
    number: s.number,
    status: s.status,
    issueDate: s.issueDate,
    qboId: null,
    amountPaid: 0,
    price: s.price,
    cost: s.cost,
    tax: s.tax,
    taxRate: s.taxRate,
    job: { id: s.jobId },
  },
  lines: s.lines.map((l) => ({
    ...l,
    costCode: { id: l.costCodeId, number: l.code },
    costType: { id: l.costTypeId },
    unit: { id: l.unitId },
    jobCostItem: { id: l.jobCostItemId },
    costGroup: { id: l.groupId },
  })),
  groups: s.groups.map((g) => ({ ...g, parentCostGroup: g.parentId ? { id: g.parentId } : null })),
  bills: s.bills.map((b) => ({ id: b.id, type: "vendorBill", status: b.status, number: 1, cost: b.cost, account: { name: "V" } })),
  time: s.time.map((t) => ({ id: t.id, startedAt: t.startedAt, user: { name: t.who } })),
  pricesAfter,
});

const journal = { events: [] as any[], record: vi.fn(async (e: any[]) => void journal.events.push(...e)) };

beforeEach(() => {
  calls.length = 0;
  journal.events = [];
});

describe("sendDraftUpdate", () => {
  it("replaces the lines, then brings the billed list in line", async () => {
    const p = plan();
    store = toStore(draft(), [-318.4]);
    const r = await sendDraftUpdate({} as any, "JOB1", p, { journal });

    const update = calls.find((c) => c.updateDocument)!.updateDocument.$;
    expect(update.id).toBe("INV");
    expect(update.taxRate).toBe(0.0835);
    expect(update.lineItems).toBe(p.lineItems);
    expect(update.status).toBeUndefined();
    expect(update.qboIsIgnored).toBeUndefined();

    const refCalls = calls.filter((c) => c.createDocumentReference || c.deleteDocumentReference).map((c) => Object.keys(c)[0]);
    expect(refCalls).toEqual(["deleteDocumentReference", "deleteDocumentReference", "createDocumentReference"]);
    expect(store.bills.map((b) => b.id)).toEqual(["B1"]);
    expect(store.time.map((t) => t.id)).toEqual(["T1"]);

    expect(r).toMatchObject({ id: "INV", number: 412, before: -624.8, after: -318.4, refsAdded: 1, refsRemoved: 2, notes: [] });
    expect(journal.events.map((e) => e.action)).toEqual([
      "invoice.lines.replace",
      "invoice.reference.remove",
      "invoice.reference.remove",
      "invoice.reference.add",
    ]);
  });

  it("refuses a draft that changed since the preview", async () => {
    const p = plan();
    const changed = draft();
    changed.lines[0] = { ...changed.lines[0], price: 190 };
    store = toStore(changed, []);
    await expect(sendDraftUpdate({} as any, "JOB1", p)).rejects.toThrow(/changed in JobTread/);
    expect(calls.some((c) => c.updateDocument)).toBe(false);
  });

  it("refuses an invoice that has been sent", async () => {
    const p = plan();
    store = toStore({ ...draft(), status: "pending" }, []);
    await expect(sendDraftUpdate({} as any, "JOB1", p)).rejects.toThrow(/already been sent/);
    expect(calls.some((c) => c.updateDocument)).toBe(false);
  });

  it("puts the old lines back when the total does not land", async () => {
    const p = plan();
    // JobTread reports 100 after the rebuild, then the old total after the restore.
    store = toStore(draft(), [100, -624.8]);
    await expect(sendDraftUpdate({} as any, "JOB1", p, { journal })).rejects.toThrow(/old lines were put back/);
    const updates = calls.filter((c) => c.updateDocument?.$.lineItems);
    expect(updates).toHaveLength(2);
    expect(updates[1].updateDocument.$.lineItems).toEqual(restoreLineItems(draft()));
    expect(calls.some((c) => c.createDocumentReference || c.deleteDocumentReference)).toBe(false);
    expect(journal.events.map((e) => [e.action, e.outcome])).toEqual([
      ["invoice.lines.replace", "error"],
      ["invoice.lines.restore", "ok"],
    ]);
  });

  it("stamps the same draft the same way", () => {
    expect(draftFingerprint(draft())).toBe(draftFingerprint(draft()));
    expect(draftFingerprint({ ...draft(), bills: [] })).not.toBe(draftFingerprint(draft()));
  });
});
