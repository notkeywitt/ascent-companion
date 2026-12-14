/**
 * JOB DEPOSITS — the one read every deposit route answers with: the deposit and
 * its draws (companion database, attached draws refreshed from JobTread) and the
 * job's client payments, for attaching the deposit to the ones that paid it.
 * Server only (database + grant key). Rules: src/lib/deposits.ts.
 */
import { callAppsScript } from "@/lib/appsScript";
import { getPaveConfig } from "@/lib/config";
import { buildDeposit, depositSheetPayload, type Deposit } from "@/lib/deposits";
import { importIfNeeded, readStoredDeposit } from "@/lib/depositLinks";
import { getJobDepositInputs } from "@/lib/jobtread";

/** One client payment, however many of the job's invoices it paid. */
export interface DepositPayment {
  id: string;
  amount: number;
  /** ISO datetime. */
  paidAt: string;
  /** "QuickBooks", "Check", … */
  source: string;
  invoiceNumbers: number[];
}

export async function readDeposits(jobId: string) {
  const read = await getJobDepositInputs(getPaveConfig(), jobId);
  await importIfNeeded(jobId, read.lines, read.clientPayments);
  const stored = await readStoredDeposit(jobId);
  const payments = new Map<string, DepositPayment>();
  for (const p of read.clientPayments) {
    const row = payments.get(p.paymentId) ?? {
      id: p.paymentId,
      amount: p.paymentAmount,
      paidAt: p.paidAt,
      source: p.source === "qbo" ? "QuickBooks" : p.source || "JobTread",
      invoiceNumbers: [],
    };
    if (p.invoiceNumber != null && !row.invoiceNumbers.includes(p.invoiceNumber)) row.invoiceNumbers.push(p.invoiceNumber);
    payments.set(p.paymentId, row);
  }
  return {
    jobId: read.jobId,
    jobName: read.jobName,
    deposit: buildDeposit(stored, read.lines),
    payments: [...payments.values()].sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
    invoicedTotal: read.invoicedTotal,
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
  };
}

export type DepositsPayload = Awaited<ReturnType<typeof readDeposits>>;

export type DepositSheetResult = { ok: true; skipped?: boolean; [k: string]: unknown } | { ok: false; error: string };

/**
 * Write the job's deposit to its tracking sheet's "Deposits" tab (appscript
 * `writeTrackingDeposits`). Never throws: a failure comes back as
 * `{ ok:false, error }` and is logged, so it never fails a draw or a sync. A
 * job with no deposit and no draws makes no call. `dryRun` returns what it
 * would write. Pass `deposit` when the caller has just read it.
 */
export async function writeDepositSheet(opts: {
  jtJobId: string;
  /** The tracking sheet's project id, when the caller holds it (a sheet can carry two jobs). */
  projectId?: string;
  ym: string;
  deposit?: Deposit;
  dryRun?: boolean;
}): Promise<DepositSheetResult> {
  try {
    const dep = opts.deposit ?? (await readDeposits(opts.jtJobId)).deposit;
    if (dep.amount == null && dep.draws.length === 0) return { ok: true, skipped: true };
    const res = await callAppsScript<Record<string, unknown>>(
      {
        action: "writeTrackingDeposits",
        ...(opts.projectId ? { projectId: opts.projectId } : { jtJobId: opts.jtJobId }),
        ...depositSheetPayload(dep, opts.ym),
        dryRun: opts.dryRun === true,
      },
      // A sheet write: one attempt (appsScript.ts, "Retry safety").
      { retry: false, timeoutMs: 30_000 },
    );
    if (res.error) throw new Error(res.error);
    if (res.data?.ok !== true) throw new Error(String(res.data?.error || "writeTrackingDeposits failed."));
    return res.data as DepositSheetResult;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[deposits] tracking sheet Deposits tab:", error);
    return { ok: false, error };
  }
}
