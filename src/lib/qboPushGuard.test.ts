/**
 * Turning Push to QuickBooks back on (QBO_MONEY_AUDIT 2.1). The switch that
 * could send $5.4M of finished documents to QuickBooks in one tap.
 */
import { describe, expect, it } from "vitest";

import {
  documentAmount,
  documentLabel,
  isHistoricalCostDoc,
  qboPushConfirmText,
  qboPushOnVerdict,
  turnsPushOn,
  type QboPushTarget,
} from "./qboPushGuard";

const approved: QboPushTarget = {
  id: "22PcTmuzDbpr",
  type: "vendorBill",
  status: "approved",
  name: "Bill",
  cost: 8415,
  externalId: "1126",
  qboIsIgnored: true,
  accountName: "JBM Home Services",
  jobName: "Pottery Barn",
};

describe("qboPushOnVerdict", () => {
  it("lets every write that does not turn the push on through", () => {
    expect(qboPushOnVerdict({ fields: {}, target: null, role: "office" })).toEqual({ ok: true });
    expect(qboPushOnVerdict({ fields: { qboIsIgnored: true }, target: approved, role: "office" })).toEqual({ ok: true });
  });

  it("lets a draft turn the push on — nothing goes until approval", () => {
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: { ...approved, status: "draft" }, role: "office" });
    expect(v.ok).toBe(true);
  });

  it("lets a no-change write through (already pushing)", () => {
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: { ...approved, qboIsIgnored: false }, role: "office" });
    expect(v.ok).toBe(true);
  });

  it("fails closed when the document cannot be read", () => {
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: null, role: "admin", confirmedAmount: 8415 });
    expect(v).toMatchObject({ ok: false, status: 502 });
  });

  it("refuses office and lead on a finished document, naming the amount", () => {
    for (const role of ["office", "lead", "field", ""]) {
      const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: approved, role, confirmedAmount: 8415 });
      expect(v).toMatchObject({ ok: false, status: 403 });
      if (!v.ok) expect(v.error).toContain("$8,415.00");
    }
  });

  it("asks an admin to confirm, with the document and its exact amount", () => {
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: approved, role: "admin" });
    expect(v).toMatchObject({ ok: false, status: 409 });
    if (!v.ok) {
      expect(v.needsConfirm).toEqual({
        label: "JBM Home Services #1126 on Pottery Barn",
        amount: 8415,
        status: "approved",
        historical: false,
      });
    }
  });

  it("refuses a confirmation whose amount no longer matches", () => {
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: approved, role: "admin", confirmedAmount: 8400 });
    expect(v).toMatchObject({ ok: false, status: 409 });
    if (!v.ok) expect(v.needsConfirm?.amount).toBe(8415);
  });

  it("allows an admin with a matching confirmation (to the cent)", () => {
    expect(qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: approved, role: "admin", confirmedAmount: 8415.001 })).toEqual({ ok: true });
  });

  it("guards a sent client invoice by its price, not its cost", () => {
    const inv: QboPushTarget = { id: "i1", type: "customerInvoice", status: "pending", cost: 50000, price: 63651.94, qboIsIgnored: true, number: "88", accountName: "Berger" };
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: inv, role: "admin" });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.needsConfirm?.amount).toBe(63651.94);
  });

  it("marks a historical-cost document in the confirmation", () => {
    const hist: QboPushTarget = { ...approved, accountId: "22PYReDjrj9b", accountName: "Historical Job Cost", name: "Historical Job Costs", externalId: undefined, cost: 902866.66 };
    const v = qboPushOnVerdict({ fields: { qboIsIgnored: false }, target: hist, role: "admin" });
    if (v.ok) throw new Error("expected a confirm");
    expect(v.needsConfirm?.historical).toBe(true);
    expect(qboPushConfirmText(v.needsConfirm!)).toContain("count it twice");
    expect(qboPushConfirmText(v.needsConfirm!)).toContain("$902,866.66");
  });
});

describe("isHistoricalCostDoc — the live shapes (2026-12-02)", () => {
  it("knows the Historical Job Cost vendor by id or by name", () => {
    expect(isHistoricalCostDoc({ accountId: "22PYReDjrj9b" })).toBe(true);
    expect(isHistoricalCostDoc({ vendor: "Historical Job Cost" })).toBe(true);
  });
  it("knows the historical-cost import's hci: number", () => {
    expect(isHistoricalCostDoc({ vendor: "Someone", externalId: "hci:22PXevi5swsR" })).toBe(true);
  });
  it("knows a document named Historical (QB Time - Historical)", () => {
    expect(isHistoricalCostDoc({ vendor: "QB Time", name: "QB Time - Historical" })).toBe(true);
  });
  it("leaves an ordinary bill alone", () => {
    expect(isHistoricalCostDoc({ vendor: "JBM Home Services", externalId: "1126", name: "Bill" })).toBe(false);
    expect(isHistoricalCostDoc({})).toBe(false);
  });
});

describe("helpers", () => {
  it("turnsPushOn is only qboIsIgnored:false", () => {
    expect(turnsPushOn({ qboIsIgnored: false })).toBe(true);
    expect(turnsPushOn({ qboIsIgnored: true })).toBe(false);
    expect(turnsPushOn({})).toBe(false);
  });
  it("documentAmount reads cost for vendor docs and price for customer docs", () => {
    expect(documentAmount({ type: "vendorBill", cost: 10, price: 20 })).toBe(10);
    expect(documentAmount({ type: "customerInvoice", cost: 10, price: 20 })).toBe(20);
    expect(documentAmount({ type: "vendorBill" })).toBe(0);
  });
  it("documentLabel falls back to the id", () => {
    expect(documentLabel({ id: "22Pabc" })).toBe("22Pabc");
  });
});
