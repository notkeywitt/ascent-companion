/**
 * The Sunset Statements page's month: which statements Approve all and Print
 * act on, and what a statement's Office-job bill says about payment. PURE: the
 * page, the routes and the test import it.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-10" from a statement date ("2026-10-31", or the "2026-10" fallback). "" when unusable. */
export function statementMonthKey(statementDate: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(statementDate ?? "").trim());
  if (!m) return "";
  const mm = Number(m[2]);
  return mm >= 1 && mm <= 12 ? `${m[1]}-${m[2]}` : "";
}

/** "October 2026" for "2026-10". */
export function monthKeyLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key;
}

/** Paid in full in JobTread — the same test as billPaidState: money applied, nothing owed. */
export function statementBillPaid(b: { amountPaid: number; balance: number; status?: string }): boolean {
  if (b.status === "denied") return false;
  return Math.abs(b.amountPaid) >= 0.005 && Math.abs(b.balance) < 0.005;
}

/** What Approve sets: a Bill is a payable (pending), an Expense is already paid (approved).
 *  The same rule as useBillApproval's approvalTarget. */
export const approvalStatusFor = (name: string): "pending" | "approved" =>
  name === "Expense" ? "approved" : "pending";

/** One thing to change before Approve all may run, and the bill-settings write that changes it. */
export interface SunsetMonthFix {
  docId: string;
  /** Plain words for the office. */
  label: string;
  change: { name?: "Bill"; qboIsIgnored?: boolean };
}

/**
 * The month's checks before Approve all (owner, 2026-12-03): the statement bills
 * go to QuickBooks as Bills, and the Sunset invoices do not go at all (the
 * statement bill already carries them). Only draft statement bills are checked:
 * those are what Approve all approves. Empty = every check is green.
 */
export function sunsetMonthFixes(
  drafts: readonly { expId: string; docId: string; name: string; qboIsIgnored?: boolean }[],
  invoicesPushing: readonly { docId: string; number: string; jobName: string }[],
): SunsetMonthFix[] {
  const fixes: SunsetMonthFix[] = [];
  for (const b of drafts) {
    if (b.name === "Expense") {
      fixes.push({ docId: b.docId, label: `Statement ${b.expId} is set to Expense. Change it to Bill.`, change: { name: "Bill" } });
    }
    if (b.qboIsIgnored) {
      fixes.push({ docId: b.docId, label: `Statement ${b.expId} is not set to go to QuickBooks. Turn it on.`, change: { qboIsIgnored: false } });
    }
  }
  for (const i of invoicesPushing) {
    fixes.push({
      docId: i.docId,
      label: `Invoice #${i.number || i.docId}${i.jobName ? ` (${i.jobName})` : ""} is set to go to QuickBooks. Turn it off.`,
      change: { qboIsIgnored: true },
    });
  }
  return fixes;
}
