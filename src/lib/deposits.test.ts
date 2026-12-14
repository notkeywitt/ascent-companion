/**
 * The deposit rules (src/lib/deposits.ts), on Berger, Ferron and Gormley Studio
 * shaped jobs.
 */
import { describe, expect, it } from "vitest";
import {
  buildDeposit,
  depositSheetPayload,
  importOldDeposit,
  parseDollars,
  planDepositDraw,
  type DepositInvoice,
  type DepositLine,
  type DrawInvoice,
  type StoredDraw,
} from "./deposits";

const inv = (o: Partial<DepositInvoice> & { id: string }): DepositInvoice => ({
  number: null, name: "", status: "approved", issueDate: "2026-08-31", priceWithTax: 0, amountPaid: 0, jobId: "J", ...o,
});
const line = (id: string, price: number, i: Partial<DepositInvoice> & { id: string }): DepositLine => ({
  id, price, isTaxable: false, invoice: inv(i),
});
const draw = (id: number, amount: number, lineId: string | null = null, date = ""): StoredDraw => ({
  id, amount, date, note: "", lineId,
});

// Berger: $128,842 deposit, $92,000 before JobTread, $20,000 on #320.
const l320 = line("l320", -20000, { id: "i320", number: 320 });
const berger = (lines: DepositLine[] = [l320]) =>
  buildDeposit({ amount: 128842, paymentIds: [], draws: [draw(1, 92000), draw(2, 20000, "l320")] }, lines);

describe("buildDeposit", () => {
  it("left is the deposit less the draws", () => {
    const d = berger();
    expect(d.applied).toBe(112000);
    expect(d.left).toBe(16842);
  });

  it("an attached draw takes its amount and date from the JobTread line", () => {
    const d = berger([line("l320", -15000, { id: "i320", number: 320, issueDate: "2026-09-30" })]);
    expect(d.draws.find((x) => x.id === 2)).toMatchObject({ amount: 15000, date: "2026-09-30", invoiceNumber: 320, state: "ok" });
    expect(d.left).toBe(21842);
  });

  it("a draw on a voided invoice, or whose line is gone, stays listed and stops counting", () => {
    expect(berger([line("l320", -20000, { id: "i320", status: "denied" })]).draws[1].state).toBe("voided");
    const gone = berger([]);
    expect(gone.draws[1].state).toBe("removed");
    expect(gone.left).toBe(36842);
  });

  it("lists a Deposit line in JobTread that is on no draw", () => {
    const d = berger([l320, line("lD", -5000, { id: "iD", status: "draft" }), line("lV", -1, { id: "iV", status: "denied" })]);
    expect(d.unlisted.map((l) => l.id)).toEqual(["lD"]);
  });

  it("no deposit entered: left is null", () => {
    expect(buildDeposit({ amount: null, paymentIds: [], draws: [] }, []).left).toBeNull();
  });
});

describe("importOldDeposit", () => {
  it("Berger: previously applied becomes a draw, each JobTread draw an attached one", () => {
    const m = importOldDeposit({ amount: 128842, previouslyApplied: 92000 }, [l320], []);
    expect(m.amount).toBe(128842);
    expect(m.draws).toEqual([
      { amount: 92000, date: "", note: "Before JobTread", lineId: null },
      { amount: 20000, date: "2026-08-31", note: "", lineId: "l320" },
    ]);
  });

  it("Gormley Studio: the paid part of the deposit invoice is the deposit, attached to its payments", () => {
    const l8 = line("l8", 100000, { id: "i8", number: 8, priceWithTax: 100000, amountPaid: 50000 });
    const m = importOldDeposit({ amount: null, previouslyApplied: 0 }, [l8], [
      { invoiceId: "i8", paymentId: "p1" },
      { invoiceId: "i9", paymentId: "p2" },
    ]);
    expect(m).toMatchObject({ amount: 50000, paymentIds: ["p1"], draws: [] });
  });

  it("skips a voided invoice's line", () => {
    const m = importOldDeposit({ amount: null, previouslyApplied: 0 }, [line("x", -500, { id: "v", status: "denied" })], []);
    expect(m).toEqual({ amount: null, paymentIds: [], draws: [] });
  });
});

describe("planDepositDraw", () => {
  const draft = (o: Partial<DrawInvoice> = {}): DrawInvoice => ({
    id: "iD", number: 400, status: "draft", priceWithTax: 50000, inQbo: false, depositLines: [], ...o,
  });

  it("adds a line within what is left", () => {
    expect(planDepositDraw(berger(), draft(), 16842)).toMatchObject({ ok: true, mode: "create", to: 16842 });
  });

  it("refuses more than is left", () => {
    expect(planDepositDraw(berger(), draft(), 20000)).toMatchObject({ ok: false });
  });

  it("an attached draw on this invoice frees its own amount for the change", () => {
    const lines = [l320, line("lD", -10000, { id: "iD", status: "draft" })];
    const dep = buildDeposit({ amount: 128842, paymentIds: [], draws: [draw(1, 92000), draw(2, 20000, "l320"), draw(3, 10000, "lD")] }, lines);
    const inv = draft({ priceWithTax: 40000, depositLines: [{ id: "lD", price: -10000 }] });
    expect(planDepositDraw(dep, inv, 16842)).toMatchObject({ ok: true, mode: "update", lineId: "lD", from: 10000 });
    expect(planDepositDraw(dep, inv, 0)).toMatchObject({ ok: true, mode: "delete" });
  });

  it("refuses a sent invoice, one in QuickBooks, and no deposit", () => {
    expect(planDepositDraw(berger(), draft({ status: "pending" }), 1)).toMatchObject({ ok: false });
    expect(planDepositDraw(berger(), draft({ inQbo: true }), 1)).toMatchObject({ ok: false });
    const none = buildDeposit({ amount: null, paymentIds: [], draws: [] }, []);
    expect(planDepositDraw(none, draft(), 1)).toMatchObject({ ok: false, error: "Enter the deposit first." });
  });

  it("refuses more than the invoice's total", () => {
    expect(planDepositDraw(berger(), draft({ priceWithTax: 1000 }), 2000)).toMatchObject({ ok: false });
  });
});

describe("depositSheetPayload", () => {
  it("splits the draws before and in the month; undated counts as before", () => {
    const lD = line("lD", -5000, { id: "iD", number: 400, status: "draft", issueDate: "2026-10-31" });
    const dep = buildDeposit(
      { amount: 128842, paymentIds: [], draws: [draw(1, 92000), draw(2, 20000, "l320"), draw(3, 5000, "lD")] },
      [l320, lD],
    );
    const p = depositSheetPayload(dep, "2026-10");
    expect(p.summary).toMatchObject({ deposit: 128842, drawnBefore: 112000, drawnThis: 5000, left: 11842 });
    expect(p.rows.map((r) => r.kind)).toEqual(["drawn", "drawn", "draft"]);
  });
});

describe("parseDollars", () => {
  it("reads a typed figure", () => {
    expect(parseDollars("$128,842.00")).toBe(128842);
    expect(parseDollars("")).toBe(0);
  });
});
