/**
 * A client invoice's two states, as the Invoicing Package page shows them:
 * where the MONEY is (draft / open / part paid / paid / void) and where the
 * EMAIL is (not sent / sending / delivered / opened / bounced).
 *
 * Both come from JobTread (`getInvoiceStatuses` in `jobtread.ts`). The email
 * state is JobTread's own record of a document it emailed: each
 * `documentRecipient` carries an `emailDeliveryStatus` and the last time the
 * recipient viewed the document. An invoice sent from QuickBooks instead has
 * no emailed recipient, so JobTread cannot say whether it went out — the page
 * says "not sent from JobTread" rather than "not sent".
 *
 * QuickBooks fills that gap: office@ is copied on every invoice QuickBooks
 * emails, and appscript `listQboInvoiceEmails` lists those emails. QuickBooks
 * numbers an invoice "<job number>-<invoice number>" (JobTread #26 on job 30
 * is "30-26", checked 2026-12-15).
 *
 * SHARED is JobTread's own word: a customer on the document's recipient list
 * sees it in their portal, emailed or not. October 2026's invoices were shared
 * that way with no email; an invoice with no recipient is not shared (checked
 * 2026-12-15).
 */

/** One recipient, as JobTread holds it. */
export interface InvoiceRecipientRaw {
  name: string;
  /** null = added to the document but never emailed. */
  emailDeliveryStatus: string | null;
  emailDeliveryStatusUpdatedAt: string | null;
  documentLastViewedAt: string | null;
}

/** One client invoice, as JobTread holds it. */
export interface InvoiceRaw {
  status: string;
  priceWithTax: number;
  amountPaid: number;
  balance: number;
  qboId: string | null;
  /** The invoice's own number on its job. */
  number?: string;
  recipients: InvoiceRecipientRaw[];
  /** The job's number: QuickBooks puts it in front of the invoice number. */
  jobNumber?: string;
  /** The invoice's title ("Monthly Invoice") and description, its cost basis
   *  and its pre-tax price. Read so a job billed on two invoices in a month can
   *  show each one, P&O or at cost. Optional: older callers leave them out. */
  name?: string;
  description?: string;
  cost?: number;
  price?: number;
}

export type PaymentState = "draft" | "open" | "partPaid" | "paid" | "void";
export type DeliveryState = "notSent" | "sending" | "delivered" | "opened" | "bounced";

export interface InvoiceStatus {
  payment: PaymentState;
  amountPaid: number;
  balance: number;
  delivery: DeliveryState;
  /** Names of the recipients JobTread emailed. */
  sentTo: string[];
  /** Latest delivery-status change among them (ISO), or "". */
  deliveryAt: string;
  /** Latest time any recipient viewed the invoice (ISO), or "". */
  viewedAt: string;
  /** Names on the recipient list: the customers it is shared with in
   *  JobTread, emailed or not. Empty = not shared. */
  sharedWith: string[];
  /** A recipient's email bounced, even if another one got through. */
  bounced: boolean;
  /** The invoice is synced to QuickBooks. */
  inQbo: boolean;
  /** QuickBooks emailed it (from the office mailbox), or null. */
  qboEmail: QboEmail | null;
}

/** One QuickBooks invoice email, as appscript `listQboInvoiceEmails` sends it. */
export interface QboEmailRow {
  number: string;
  date: string;
  to: string;
  cc: string;
}

/** Every QuickBooks email for one invoice, folded together. */
export interface QboEmail {
  /** The first one sent (ISO). */
  sentAt: string;
  /** Every To and Cc address, lower case. */
  to: string[];
}

/** "005-118" and "5-118" are the same invoice: leading zeros dropped. */
export function qboKey(number: string): string {
  return number
    .trim()
    .split("-")
    .map((p) => p.replace(/^0+(?=.)/, ""))
    .join("-")
    .toLowerCase();
}

/** The QuickBooks emails by invoice (`qboKey`): earliest date, every address. */
export function qboEmailsByNumber(rows: QboEmailRow[]): Record<string, QboEmail> {
  const out: Record<string, QboEmail> = {};
  for (const r of rows) {
    if (!r?.number) continue;
    const key = qboKey(String(r.number));
    const addrs = `${r.to ?? ""},${r.cc ?? ""}`.toLowerCase().match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? [];
    const e = (out[key] ??= { sentAt: "", to: [] });
    if (r.date && (!e.sentAt || r.date < e.sentAt)) e.sentAt = r.date;
    for (const a of addrs) if (!e.to.includes(a)) e.to.push(a);
  }
  return out;
}

/** Sent: JobTread emailed it to someone, or QuickBooks emailed it. */
export function invoiceSent(s: InvoiceStatus): boolean {
  return (s.delivery !== "notSent" && s.delivery !== "bounced") || !!s.qboEmail;
}

/** Sent AND shared with the customer in JobTread: nothing left to do. */
export function customerHasIt(s: InvoiceStatus): boolean {
  return invoiceSent(s) && s.sharedWith.length > 0;
}

/** Half a cent: a balance under this is paid. */
const EPS = 0.005;

export function paymentState(inv: Pick<InvoiceRaw, "status" | "amountPaid" | "balance">): PaymentState {
  if (inv.status === "denied") return "void";
  if (inv.status === "draft") return "draft";
  if (inv.balance <= EPS && (inv.status === "approved" || inv.amountPaid > EPS)) return "paid";
  if (inv.amountPaid > EPS) return "partPaid";
  return "open";
}

/** Rank of a delivery state: the best one across recipients wins. */
const RANK: Record<DeliveryState, number> = { notSent: 0, bounced: 1, sending: 2, delivered: 3, opened: 4 };

function recipientState(r: InvoiceRecipientRaw): DeliveryState {
  if (r.documentLastViewedAt) return "opened";
  switch (r.emailDeliveryStatus) {
    case "opened":
      return "opened";
    case "delivered":
      return "delivered";
    case "pending":
      return "sending";
    case "softBounced":
    case "hardBounced":
      return "bounced";
    default:
      return "notSent";
  }
}

const latest = (xs: (string | null)[]) =>
  xs.reduce<string>((best, x) => (x && x > best ? x : best), "");

export function invoiceStatus(inv: InvoiceRaw, qbo: Record<string, QboEmail> = {}): InvoiceStatus {
  const emailed = inv.recipients.filter((r) => r.emailDeliveryStatus || r.documentLastViewedAt);
  const states = emailed.map(recipientState);
  const delivery = states.reduce<DeliveryState>((best, s) => (RANK[s] > RANK[best] ? s : best), "notSent");
  return {
    payment: paymentState(inv),
    amountPaid: inv.amountPaid,
    balance: inv.balance,
    delivery,
    sentTo: emailed.map((r) => r.name).filter(Boolean),
    deliveryAt: latest(emailed.map((r) => r.emailDeliveryStatusUpdatedAt)),
    viewedAt: latest(emailed.map((r) => r.documentLastViewedAt)),
    sharedWith: inv.recipients.map((r) => r.name || "Customer"),
    bounced: states.includes("bounced"),
    inQbo: !!inv.qboId,
    qboEmail: inv.jobNumber ? (qbo[qboKey(`${inv.jobNumber}-${inv.number}`)] ?? null) : null,
  };
}

export const PAYMENT_LABEL: Record<PaymentState, string> = {
  draft: "Draft",
  open: "Open",
  partPaid: "Part paid",
  paid: "Paid",
  void: "Void",
};

export const DELIVERY_LABEL: Record<DeliveryState, string> = {
  notSent: "Not sent from JobTread",
  sending: "Sending",
  delivered: "Delivered",
  opened: "Opened",
  bounced: "Bounced",
};
