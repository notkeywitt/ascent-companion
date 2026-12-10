/**
 * The Sunset Statements page's month: which statements Approve all and Print
 * act on, and what a statement's Office-job bill says about payment. PURE: the
 * page, the routes and the test import it.
 */

import { reconcileState, type ReconcileResult } from "./sunsetReconcile";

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
 * The month's checks before Approve all (owner, 2026-12-03): the Sunset invoices
 * go to QuickBooks as Bills, and the statement bills do not go at all (the
 * invoices already carry every purchase). Only draft invoices are checked:
 * those are what Approve all approves. Empty = every check is green.
 */
export function sunsetMonthFixes(
  invoices: readonly { docId: string; number: string; jobName: string; status: string; name: string; qboIsIgnored: boolean }[],
  statementBills: readonly { expId: string; docId: string; status: string; qboIsIgnored?: boolean }[],
): SunsetMonthFix[] {
  const fixes: SunsetMonthFix[] = [];
  for (const i of invoices) {
    if (i.status !== "draft") continue;
    const what = `Invoice #${i.number || i.docId}${i.jobName ? ` (${i.jobName})` : ""}`;
    if (i.name === "Expense") {
      fixes.push({ docId: i.docId, label: `${what} is set to Expense. Change it to Bill.`, change: { name: "Bill" } });
    }
    if (i.qboIsIgnored) {
      fixes.push({ docId: i.docId, label: `${what} is not set to go to QuickBooks. Turn it on.`, change: { qboIsIgnored: false } });
    }
  }
  for (const b of statementBills) {
    if (b.status === "denied" || b.qboIsIgnored !== false) continue;
    fixes.push({ docId: b.docId, label: `Statement ${b.expId} is set to go to QuickBooks. Turn it off.`, change: { qboIsIgnored: true } });
  }
  return fixes;
}

/** The part of a statement's reconcile that Approve all reads. */
export interface MonthReconcile extends ReconcileResult {
  month: string;
  year: string;
  match?: {
    matched: { docId: string; docIds?: string[] }[];
    missing: unknown[];
    mismatched: unknown[];
    extra: unknown[];
  } | null;
}

/**
 * What Approve all sends for a month: every bill the month's statements print,
 * found the way the reconcile found it — moved to another job, split across
 * jobs, a return credit or a buyback included (`docIds`, from appscript; a
 * reconcile older than that has only `docId`). `notGreen` = statements that do
 * not reconcile; Approve all waits for them, so what reaches QuickBooks is
 * exactly what Sunset billed. `statementTotal` is the printed total before the
 * early-pay discount.
 */
export function sunsetMonthPlan(recon: Record<string, MonthReconcile>, monthKey: string) {
  const expIds = Object.keys(recon)
    .filter((id) => `${recon[id].year}-${String(recon[id].month).padStart(2, "0")}` === monthKey)
    .sort();
  const docIds = new Set<string>();
  const notGreen: string[] = [];
  let statementTotal = 0;
  // A reconcile from before appscript listed `docIds` names only the lead
  // document of a split invoice, so its returns and other parts would be left
  // out of QuickBooks. Approve all refuses until the back end is updated.
  let partsListed = true;
  for (const id of expIds) {
    const rc = recon[id];
    // Every statement of the month carries its printed lines, so the gross is
    // compared and the stub net never enters (reconcileState's useLines path).
    const green = !!rc.hasLineItems && reconcileState({ extractedAt: "", net: "", total: "" }, rc).reconciled;
    if (!green) notGreen.push(id);
    statementTotal += rc.statementTotal ?? 0;
    for (const m of rc.match?.matched ?? []) {
      if (!m.docIds) partsListed = false;
      for (const d of m.docIds ?? [m.docId]) if (d) docIds.add(d);
    }
  }
  return { expIds, docIds: [...docIds], notGreen, partsListed, statementTotal: Math.round(statementTotal * 100) / 100 };
}

/** One of a statement's documents, as JobTread holds its payment. */
export interface StatementDocPayment {
  cost: number;
  amountPaid: number;
  balance: number;
  status: string;
}

/**
 * The documents a statement's paid check reads: every bill and credit behind
 * its printed lines. null when the statement cannot be judged paid this way —
 * it was not read line by line, it does not reconcile, or the reconcile is old
 * enough to leave a split invoice's other parts out.
 */
export function statementPaidDocIds(rc: MonthReconcile | undefined): string[] | null {
  if (!rc?.hasLineItems) return null;
  if (!reconcileState({ extractedAt: "", net: "", total: "" }, rc).reconciled) return null;
  const matched = rc.match?.matched ?? [];
  if (!matched.length || matched.some((m) => !m.docIds)) return null;
  return matched.flatMap((m) => m.docIds ?? []).filter(Boolean);
}

/**
 * Paid through its own invoices (owner, 2026-12-10). The bookkeeper pays a
 * statement in QuickBooks with one check over the statement's invoices, its
 * return and discount credits taken off. The statement's Office-job bill stays
 * out of QuickBooks, so it is never paid and cannot say so. A statement is paid
 * when it reconciles and every invoice on it is paid in full in JobTread
 * (QuickBooks sends the payments back). Credits do not count: the app applies
 * them itself. A statement of credits only has no invoice to pay, so it is
 * never marked paid here; the office marks it by hand.
 */
export function statementPaidByInvoices(
  rc: MonthReconcile | undefined,
  docs: ReadonlyMap<string, StatementDocPayment>,
): boolean {
  const ids = statementPaidDocIds(rc);
  if (!ids) return false;
  let bills = 0;
  for (const id of ids) {
    const d = docs.get(id);
    if (!d) return false;
    if (d.cost < 0.005) continue;
    if (d.status === "draft" || !statementBillPaid(d)) return false;
    bills++;
  }
  return bills > 0;
}
