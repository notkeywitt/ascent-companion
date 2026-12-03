import type { NewBillLine } from "@/lib/jobtread";

/**
 * The shape of one Sunset statement's bill on the Office job. PURE: the route
 * and the test import it.
 *
 * A statement bill carries two lines, both coded 88 70 00: the statement total,
 * and the printed prompt discount as a negative line. The bill therefore equals
 * the net that is paid (owner, 2026-11-02).
 */

export interface StatementForBill {
  expId: string;
  project: string;
  statementDate: string; // YYYY-MM-DD, or YYYY-MM when the sheet held only the month
  statementNumber: string;
  total: string;
  discount: string;
}

const cents = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/**
 * The bill's issue date: the statement date, or the last day of the month when
 * the statement row holds only a month. "" when there is no usable date.
 */
export function statementIssueDate(statementDate: string): string {
  const s = String(statementDate ?? "").trim();
  const day = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (day) return `${day[1]}-${day[2]}-${day[3]}`;
  const month = s.match(/^(\d{4})-(\d{1,2})$/);
  if (!month) return "";
  const y = Number(month[1]);
  const m = Number(month[2]);
  if (m < 1 || m > 12) return "";
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/**
 * The month's statement-credits bill's externalId: one per month, so a second
 * press of Approve all finds it instead of making another. Deliberately NOT a
 * statement ExpID shape — it goes to QuickBooks, a statement bill does not.
 */
export const monthCreditsExternalId = (monthKey: string) => `SUNSET-CREDITS-${monthKey}`;

/**
 * The month's statement-credits bill (owner, 2026-12-03). The month's invoices
 * go to QuickBooks at full price; this one bill brings QuickBooks down to what
 * the statements actually charge (their net):
 *   - the early-pay discounts printed on the statements, and
 *   - any statement balance that is not this month's invoices (a credit carried
 *     from an earlier statement — Ferron's −163.97 from October, Nov 2026).
 * `invoiceTotal` = the statements' printed invoice lines, which a green month
 * equals what was sent. No lines (and net 0) when nothing is owed back.
 */
export function monthCreditsLines(
  statements: readonly { total: string; discount: string }[],
  invoiceTotal: number,
  leafId: string,
  csi: string,
): { lines: NewBillLine[]; net: number } {
  const discounts = cents(statements.reduce((t, s) => t + (cents(s.discount) || 0), 0));
  const carried = cents(statements.reduce((t, s) => t + (cents(s.total) || 0), 0) - invoiceTotal);
  const line = (name: string, amount: number): NewBillLine => ({
    name,
    description: csi,
    unitCost: amount,
    quantity: 1,
    isTaxable: false,
    jobCostItemId: leafId,
    costCode: csi,
  });
  const lines: NewBillLine[] = [];
  if (discounts > 0) lines.push(line("Early-pay discounts on the month's statements", -discounts));
  if (Math.abs(carried) >= 0.005) lines.push(line("Statement balances carried from earlier months", carried));
  return { lines, net: cents(lines.reduce((t, l) => t + (l.unitCost), 0)) };
}

/**
 * The bill lines, or the reason there can be none. A statement whose total is
 * missing or zero, or whose discount is not a number, is refused
 * rather than billed wrong.
 */
export function statementBillLines(
  s: StatementForBill,
  leafId: string,
  csi: string,
): { lines: NewBillLine[]; net: number } | { error: string } {
  const total = cents(s.total);
  if (!Number.isFinite(total) || total === 0) return { error: "the statement total is missing" };
  const discount = s.discount.trim() === "" ? 0 : cents(s.discount);
  if (!Number.isFinite(discount) || discount < 0) return { error: "the prompt discount did not read" };
  // A negative total is a credit balance (returns outrun purchases): it earns no
  // early-pay discount, and the bill is a negative one (Ferron, Nov 2026).
  if (total < 0 && discount > 0) return { error: "a credit statement should have no discount" };
  if (total > 0 && discount >= total) return { error: "the discount is not below the total" };

  const label = `Sunset statement ${s.statementNumber || s.expId}${s.project ? ` — ${s.project}` : ""}`;
  const line = (name: string, amount: number): NewBillLine => ({
    name,
    description: csi,
    unitCost: amount,
    quantity: 1,
    isTaxable: false,
    jobCostItemId: leafId,
    costCode: csi,
  });
  const lines = [line(label, total)];
  if (discount > 0) lines.push(line("Prompt payment discount", -discount));
  return { lines, net: Math.round((total - discount) * 100) / 100 };
}
