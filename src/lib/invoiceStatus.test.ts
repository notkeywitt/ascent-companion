import { describe, expect, it } from "vitest";
import {
  customerHasIt,
  invoiceSent,
  invoiceStatus,
  paymentState,
  qboEmailsByNumber,
  type InvoiceRaw,
  type InvoiceRecipientRaw,
} from "./invoiceStatus";

const rcpt = (p: Partial<InvoiceRecipientRaw>): InvoiceRecipientRaw => ({
  name: "Client",
  emailDeliveryStatus: null,
  emailDeliveryStatusUpdatedAt: null,
  documentLastViewedAt: null,
  ...p,
});

const inv = (p: Partial<InvoiceRaw>): InvoiceRaw => ({
  status: "pending",
  priceWithTax: 100,
  amountPaid: 0,
  balance: 100,
  qboId: null,
  recipients: [],
  ...p,
});

describe("paymentState", () => {
  it("reads draft, open, part paid, paid and void", () => {
    expect(paymentState(inv({ status: "draft" }))).toBe("draft");
    expect(paymentState(inv({}))).toBe("open");
    expect(paymentState(inv({ amountPaid: 40, balance: 60 }))).toBe("partPaid");
    expect(paymentState(inv({ status: "approved", amountPaid: 100, balance: 0 }))).toBe("paid");
    expect(paymentState(inv({ status: "denied", balance: 0 }))).toBe("void");
  });
  it("treats a pending invoice with a zero balance and a payment as paid", () => {
    expect(paymentState(inv({ amountPaid: 100, balance: 0 }))).toBe("paid");
  });
});

describe("invoiceStatus delivery", () => {
  it("says not sent when no recipient was emailed", () => {
    const s = invoiceStatus(inv({ qboId: "46093", recipients: [rcpt({ name: "Tim" })] }));
    expect(s.delivery).toBe("notSent");
    expect(s.sentTo).toEqual([]);
    expect(s.inQbo).toBe(true);
  });
  it("takes the best state across recipients", () => {
    const s = invoiceStatus(
      inv({
        recipients: [
          rcpt({ name: "AP", emailDeliveryStatus: "delivered", emailDeliveryStatusUpdatedAt: "2026-10-01T19:31:06Z" }),
          rcpt({
            name: "Ian",
            emailDeliveryStatus: "opened",
            emailDeliveryStatusUpdatedAt: "2026-10-15T22:07:16Z",
            documentLastViewedAt: "2026-10-15T22:07:22Z",
          }),
        ],
      }),
    );
    expect(s.delivery).toBe("opened");
    expect(s.sentTo).toEqual(["AP", "Ian"]);
    expect(s.deliveryAt).toBe("2026-10-15T22:07:16Z");
    expect(s.viewedAt).toBe("2026-10-15T22:07:22Z");
  });
  it("counts a viewed document as opened even when the email still reads delivered", () => {
    const s = invoiceStatus(
      inv({ recipients: [rcpt({ emailDeliveryStatus: "delivered", documentLastViewedAt: "2026-10-08T15:19:36Z" })] }),
    );
    expect(s.delivery).toBe("opened");
  });
  it("flags a bounce even when another recipient got it", () => {
    const s = invoiceStatus(
      inv({ recipients: [rcpt({ emailDeliveryStatus: "hardBounced" }), rcpt({ emailDeliveryStatus: "delivered" })] }),
    );
    expect(s.delivery).toBe("delivered");
    expect(s.bounced).toBe(true);
  });
});

describe("QuickBooks invoice emails and sharing", () => {
  const rows = [
    { number: "30-26", date: "2026-12-15T16:00:00Z", to: "Kevin <kevin@graphiti.com>", cc: "office@ascentbuildingco.com" },
    { number: "005-118", date: "2026-12-10T10:00:00Z", to: "nat@natburgess.com", cc: "" },
    { number: "5-118", date: "2026-12-05T10:00:00Z", to: "Office <office@ascentbuildingco.com>", cc: "" },
  ];
  const qbo = qboEmailsByNumber(rows);
  const shared = [rcpt({ name: "Kevin Berger" })];

  it("matches job number and invoice number, ignoring leading zeros", () => {
    const s = invoiceStatus(inv({ jobNumber: "30", number: "26" }), qbo);
    expect(s.qboEmail?.to).toEqual(["kevin@graphiti.com", "office@ascentbuildingco.com"]);
    expect(invoiceSent(s)).toBe(true);
    expect(invoiceStatus(inv({ jobNumber: "005", number: "118" }), qbo).qboEmail?.sentAt).toBe("2026-12-05T10:00:00Z");
  });

  it("counts a customer on the recipient list as shared, emailed or not", () => {
    expect(invoiceStatus(inv({ recipients: shared })).sharedWith).toEqual(["Kevin Berger"]);
    expect(invoiceStatus(inv({})).sharedWith).toEqual([]);
  });

  it("needs both sent and shared before the customer has it", () => {
    expect(customerHasIt(invoiceStatus(inv({ jobNumber: "30", number: "26", recipients: shared }), qbo))).toBe(true);
    expect(customerHasIt(invoiceStatus(inv({ jobNumber: "30", number: "26" }), qbo))).toBe(false);
    expect(customerHasIt(invoiceStatus(inv({ jobNumber: "30", number: "27", recipients: shared }), qbo))).toBe(false);
  });
});
