/**
 * Sunset statement credits, placed on the jobs (owner, 2026-12-04). PURE: the
 * page, the routes and the test import it.
 *
 * A statement's invoices go to QuickBooks at full price, on the jobs they were
 * bought for. What the statement takes off — the printed early-pay discount —
 * goes back to those same jobs as one vendor credit per job, in proportion to
 * each job's share of the statement's invoices. A balance the statement carries
 * from an earlier statement (Ferron's −$163.97 from October, Nov 2026) is not a
 * discount: it goes on the statement's main job (the one with the most
 * invoices), on its own, and the review step lets the office move it.
 *
 * Every credit is coded 88 60 00 Sunset Discounts. Its externalId is
 * SDISC-<statement ExpID>-<n>, so a second run finds the credits already made.
 */

export const SUNSET_DISCOUNT_CSI = "88 60 00";
export const SUNSET_DISCOUNT_NAME = "Sunset Discounts";

export const jobCreditExternalId = (expId: string, n: number) => `SDISC-${expId}-${n}`;
export const isJobCreditExternalId = (externalId?: string | null) => /^SDISC-/i.test(String(externalId ?? "").trim());

const cents = (n: number) => Math.round(n * 100) / 100;

export interface JobShare {
  jobId: string;
  jobName: string;
  /** The statement's invoices on this job (credits and buybacks netted in). */
  invoiceTotal: number;
}

export interface JobCredit extends JobShare {
  /** This job's share of the discount, as a negative amount. */
  discount: number;
  /** The carried balance, on the main job only. */
  carried: number;
  /** discount + carried: the credit's one line. */
  amount: number;
}

/**
 * Split one statement's credit across its jobs. The discount goes by each job's
 * share of the invoices (only jobs with a positive total share it); the rounding
 * cents land on the largest share, so the jobs add up to the statement exactly.
 * The carried balance goes whole to the job with the most invoices.
 */
export function splitStatementCredit(jobs: readonly JobShare[], discount: number, carried: number): JobCredit[] {
  const rows: JobCredit[] = jobs.map((j) => ({ ...j, discount: 0, carried: 0, amount: 0 }));
  if (!rows.length) return rows;
  const byShare = [...rows].sort((a, b) => b.invoiceTotal - a.invoiceTotal);
  const main = byShare[0];
  const base = rows.reduce((t, r) => t + Math.max(0, r.invoiceTotal), 0);
  const d = cents(Math.abs(discount));
  if (d > 0 && base > 0) {
    for (const r of rows) r.discount = -cents((d * Math.max(0, r.invoiceTotal)) / base);
    const off = cents(-d - rows.reduce((t, r) => t + r.discount, 0));
    main.discount = cents(main.discount + off);
  }
  main.carried = cents(carried);
  for (const r of rows) r.amount = cents(r.discount + r.carried);
  return rows;
}

/** The total a statement's credits must add up to: minus the discount, plus any carried balance. */
export const statementCreditTotal = (discount: number, carried: number) => cents(-Math.abs(discount) + carried);

/** Do these per-job amounts add up to the statement's credit, to the cent? */
export const creditsBalance = (amounts: readonly number[], total: number) =>
  Math.abs(cents(amounts.reduce((t, a) => t + a, 0)) - cents(total)) < 0.005;
