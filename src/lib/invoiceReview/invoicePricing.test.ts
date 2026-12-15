/**
 * duplicate-invoice, line-pricing and deposit-line-priced, on the November 2026
 * Bunkhouse (#520 / #523) and Ferron (#505 / #506) shapes.
 */
import { describe, expect, it } from "vitest";
import { depositLinePricedCheck } from "./checks/deposits";
import { duplicateInvoiceCheck } from "./checks/duplicateInvoice";
import { linePricingCheck } from "./checks/linePricing";
import { DEFAULT_SETTINGS } from "./settings";
import type { InvoiceEvidence, InvoiceLine, JobEvidence, MonthEvidence } from "./types";

const global = { tolerance: 0.005 };
const month = {} as MonthEvidence;
const r2 = (n: number) => Math.round(n * 100 + 1e-6) / 100;

let n = 0;
const line = (o: Partial<InvoiceLine>): InvoiceLine => ({
  id: `l${++n}`, name: "01 31 00 Principal", description: "", code: "01 31 00", codeName: "Principal",
  cost: 0, unitCost: 0, quantity: 1, unitPrice: 0, price: 0, isTaxable: true, ...o,
});
/** A line priced the way JobTread prices it: rate × quantity, rounded. */
const priced = (unitCost: number, quantity: number, ratio: number, rateFromPrice: boolean) => {
  const cost = r2(unitCost * quantity);
  const price = r2(cost * ratio);
  return line({ unitCost, quantity, cost, price, unitPrice: rateFromPrice ? price / quantity : unitCost * ratio });
};
const deposit = (cost: number, price: number) =>
  line({ name: "Deposit", code: "CD", codeName: "Contract Deposit", cost, unitCost: cost, price, unitPrice: price, isTaxable: false });

const invoice = (id: string, status: string, lines: InvoiceLine[]): InvoiceEvidence => ({
  id, number: id, name: "", status, issueDate: "2026-11-30", dueDate: "",
  cost: 0, price: 0, priceWithTax: 0, tax: 0, taxRate: 0.0835, amountPaid: 0, balance: 0,
  lines, billIds: [], jtUrl: `https://app.jobtread.com/${id}`,
});
const job = (invoices: InvoiceEvidence[]): JobEvidence => ({
  jobId: "J", jobName: "Bunkhouse", customerName: "Kevin Berger", neverInvoiced: false, invoices, bills: [],
  folder: null, uninvoicedBillsCost: 0, uninvoicedTimeCost: 0, draftBillsCost: 0, draftBillCount: 0,
  draftBills: [], labor: [],
});

const MARGIN = 1 / 0.8475;
const hours = [2, 1.5, 2, 1, 1, 1, 2, 2, 1, 8];
const month18 = () => hours.map((h) => priced(105, h, 1.18, true));
const monthMargin = () => hours.map((h) => priced(105, h, MARGIN, false));

describe("duplicate-invoice", () => {
  const run = (j: JobEvidence) =>
    duplicateInvoiceCheck.run({ config: DEFAULT_SETTINGS.checks["duplicate-invoice"].config, global, month, job: j });

  it("an error naming the draft when two live invoices bill the same lines (#520 / #523)", () => {
    const [f, ...rest] = run(job([invoice("520", "pending", month18()), invoice("523", "draft", month18())]));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ kind: "invoice-duplicate", severity: "error", invoiceNumber: "523", amount: 2257.5 });
  });

  it("silent on a split month: labor on one invoice, materials on another", () => {
    const materials = [1, 2, 3, 4, 5, 6].map((i) => line({ name: `Lumber ${i}`, code: "06 10 00", cost: 10 * i, price: 10 * i }));
    expect(run(job([invoice("473", "approved", month18()), invoice("416", "approved", materials)]))).toEqual([]);
  });

  it("silent when one of the pair is denied", () => {
    expect(run(job([invoice("505", "denied", month18()), invoice("506", "pending", month18())]))).toEqual([]);
  });
});

describe("line-pricing", () => {
  const run = (i: InvoiceEvidence) =>
    linePricingCheck.run({ config: DEFAULT_SETTINGS.checks["line-pricing"].config, global, month, job: job([i]), invoice: i });

  it("a warning when every line sits on cost ÷ 0.8475 (#506)", () => {
    const [f] = run(invoice("506", "pending", [...monthMargin(), deposit(-21000, -21000)]));
    expect(f).toMatchObject({ kind: "invoice-line-off-markup", severity: "warning" });
    expect(f.title).toContain("15.25% margin, not a 18% markup");
  });

  it("silent on an 18% markup whose rates come from the rounded price (#520)", () => {
    expect(run(invoice("520", "pending", month18()))).toEqual([]);
  });

  it("silent on an 18% markup with every rate exactly 1.18 (Patio Repair)", () => {
    expect(run(invoice("26", "approved", hours.map((h) => priced(105, h, 1.18, false))))).toEqual([]);
  });

  it("silent on a customer's own round markup (Pole Barn, 13.25%)", () => {
    expect(run(invoice("113", "pending", hours.map((h) => priced(105, h, 1.1325, false))))).toEqual([]);
  });
});

describe("deposit-line-priced", () => {
  const run = (i: InvoiceEvidence) =>
    depositLinePricedCheck.run({ config: {}, global, month, job: job([i]), invoice: i });

  it("an error when the deposit is priced $0 (#523)", () => {
    const [f] = run(invoice("523", "draft", [deposit(-18282, 0)]));
    expect(f).toMatchObject({ kind: "deposit-line-priced", severity: "error", amount: 18282 });
  });

  it("an error when the deposit carries P&O (#505 shape, not denied)", () => {
    const [f] = run(invoice("505", "pending", [deposit(-21000, -24780)]));
    expect(f).toMatchObject({ kind: "deposit-line-priced", amount: 3780 });
  });

  it("silent when priced at its cost, on a denied invoice, or on a hand-typed draw with no cost", () => {
    expect(run(invoice("520", "pending", [deposit(-18282, -18282)]))).toEqual([]);
    expect(run(invoice("505", "denied", [deposit(-21000, -24780)]))).toEqual([]);
    expect(run(invoice("9", "pending", [deposit(0, -5000)]))).toEqual([]);
  });
});
