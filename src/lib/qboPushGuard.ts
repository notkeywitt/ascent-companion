/**
 * TURNING "PUSH TO QUICKBOOKS" BACK ON — the one-tap $5.4M switch.
 *
 * `qboIsIgnored` true means "don't push this document to QuickBooks". Turning
 * it OFF on a document that has already left draft most likely sends it to
 * QuickBooks at once (QBO_MONEY_AUDIT.md, finding 2.1). On 2026-12-01, 22
 * approved vendor bills ($2.7M, the historical-cost bills among them) and 19
 * sent client invoices ($2.7M) carried the flag. The QuickBooks lock does not
 * stop this, because none of them has a QuickBooks id yet.
 *
 * So, owner's rule (2026-12-02):
 *
 *   - A draft may turn the push on freely: nothing goes to QuickBooks until it
 *     is approved.
 *   - A document that has left draft may turn it on only when an ADMIN (by
 *     role) confirms a dialog that names the document and its exact amount. The
 *     confirmation carries that amount back, and the server refuses it if the
 *     document's amount has changed since, so a stale dialog cannot send a
 *     different figure.
 *   - If the document cannot be read, the push stays off (fail closed).
 *
 * Pure: the route reads the document and the role, this decides.
 */
import { money } from "@/lib/money";

/** The org's opening-balance / migration seed vendor ("Historical Job Cost").
 *  Appscript `CONFIG.JT_ACCOUNT_IDS.HISTORICAL_JOB_COST` holds the same id. */
export const HISTORICAL_JOB_COST_ACCOUNT_ID = "22PYReDjrj9b";
export const HISTORICAL_JOB_COST_VENDOR = "Historical Job Cost";
/** The externalId prefix appscript's historical-cost import stamps. */
export const HISTORICAL_COST_EXTERNAL_PREFIX = "hci:";

/** What the guard needs to know about the document. */
export interface QboPushTarget {
  id: string;
  /** "vendorBill", "customerInvoice", … */
  type?: string;
  status?: string;
  /** The document name ("Bill", "Expense", "Historical Job Costs", …). */
  name?: string;
  cost?: number;
  price?: number;
  externalId?: string;
  number?: string;
  qboIsIgnored?: boolean;
  qboId?: string;
  accountId?: string;
  accountName?: string;
  jobName?: string;
}

/**
 * A historical-cost or opening-balance document: a job's spend from before
 * JobTread, entered on purpose with "don't push", because QuickBooks already
 * has it. Live 2026-12-02: every one sits on the Historical Job Cost vendor,
 * carries an `hci:` externalId, or is named "… Historical …" ("Historical Job
 * Costs", "QB Time - Historical").
 */
export function isHistoricalCostDoc(d: {
  accountId?: string;
  vendor?: string;
  accountName?: string;
  externalId?: string;
  name?: string;
}): boolean {
  if (d.accountId && d.accountId === HISTORICAL_JOB_COST_ACCOUNT_ID) return true;
  const vendor = String(d.vendor ?? d.accountName ?? "").trim().toLowerCase();
  if (vendor === HISTORICAL_JOB_COST_VENDOR.toLowerCase()) return true;
  if (String(d.externalId ?? "").trim().toLowerCase().startsWith(HISTORICAL_COST_EXTERNAL_PREFIX)) return true;
  return /\bhistorical\b/i.test(String(d.name ?? ""));
}

/** A client document carries its money in `price`; a vendor one in `cost`. */
export function documentAmount(t: Pick<QboPushTarget, "type" | "cost" | "price">): number {
  const isCustomer = String(t.type ?? "").startsWith("customer");
  const v = isCustomer ? t.price : t.cost;
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** How a person recognises the document: vendor or customer, number, job. */
export function documentLabel(t: QboPushTarget): string {
  const who = (t.accountName ?? "").trim();
  const num = (t.externalId || t.number || "").trim();
  const what = [who, num ? `#${num}` : "", (t.name ?? "").trim() && !num ? t.name : ""]
    .filter(Boolean)
    .join(" ");
  const job = (t.jobName ?? "").trim();
  return [what || t.id, job ? `on ${job}` : ""].filter(Boolean).join(" ");
}

/** Does this write turn the push ON? Only `qboIsIgnored: false` does. */
export function turnsPushOn(fields: { qboIsIgnored?: boolean }): boolean {
  return fields.qboIsIgnored === false;
}

export interface QboPushConfirm {
  label: string;
  amount: number;
  status: string;
  historical: boolean;
}

export type QboPushVerdict =
  | { ok: true }
  | {
      ok: false;
      status: 403 | 409 | 502;
      error: string;
      /** Set on a 409 an admin can clear by confirming. */
      needsConfirm?: QboPushConfirm;
    };

/** Two amounts the same to the cent. */
function sameCents(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/**
 * May this write turn "Push to QuickBooks" on?
 *
 * `confirmedAmount` is the amount the admin's dialog showed, sent back with the
 * second request. `undefined` means no confirmation was given.
 */
export function qboPushOnVerdict(args: {
  fields: { qboIsIgnored?: boolean };
  target: QboPushTarget | null;
  role: string;
  confirmedAmount?: number;
}): QboPushVerdict {
  if (!turnsPushOn(args.fields)) return { ok: true };
  const t = args.target;
  if (!t) {
    return {
      ok: false,
      status: 502,
      error: "Could not read this document, so Push to QuickBooks was left off. Try again.",
    };
  }
  // Already pushing: the write changes nothing.
  if (t.qboIsIgnored === false) return { ok: true };
  // Nothing reaches QuickBooks until a draft is approved.
  if ((t.status ?? "") === "draft") return { ok: true };

  const amount = documentAmount(t);
  const label = documentLabel(t);
  const historical = isHistoricalCostDoc(t);
  if (args.role !== "admin") {
    return {
      ok: false,
      status: 403,
      error:
        `${label} (${money(amount)}) has already left draft. Turning Push to QuickBooks on now ` +
        `would send it to QuickBooks at once, so only an admin can do it.`,
    };
  }
  const confirm: QboPushConfirm = { label, amount, status: t.status ?? "", historical };
  if (typeof args.confirmedAmount !== "number" || !Number.isFinite(args.confirmedAmount)) {
    return {
      ok: false,
      status: 409,
      error: "Confirm before sending this document to QuickBooks.",
      needsConfirm: confirm,
    };
  }
  if (!sameCents(args.confirmedAmount, amount)) {
    return {
      ok: false,
      status: 409,
      error:
        `The amount changed since you confirmed (${money(args.confirmedAmount)} → ${money(amount)}). ` +
        `Nothing was sent. Check it and confirm again.`,
      needsConfirm: confirm,
    };
  }
  return { ok: true };
}

/** The sentence the admin's confirm dialog shows. */
export function qboPushConfirmText(c: QboPushConfirm): string {
  return (
    `Send ${c.label} — ${money(c.amount)} — to QuickBooks now? It has already left draft, ` +
    `so QuickBooks most likely records it at once, and it cannot be pulled back out from here.` +
    (c.historical
      ? ` This is a historical-cost or opening-balance document: QuickBooks almost certainly has this money already, so sending it would count it twice.`
      : ` Check with the bookkeeper that QuickBooks does not already have it (for example from the bank feed).`)
  );
}
