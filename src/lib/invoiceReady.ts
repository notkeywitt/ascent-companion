/**
 * Which jobs are ready for their month's client invoice — "Create all
 * invoices" on the Jobs page's All Jobs card (owner, 2026-12-10). A job is
 * ready when it has something to bill and every one of its bills is marked
 * Reviewed and approved (out of draft, no Needs review), and every finished
 * time entry is approved and not flagged. A running entry has no hours yet, so
 * it does not hold a job back. Ascent's own jobs are overhead, never invoiced.
 */

export interface ReadyBill {
  jobId: string;
  jobName: string;
  customerName: string;
  status: string;
  reviewed?: boolean;
  needsReview?: boolean;
}

export interface ReadyTime {
  jobId: string;
  /** "Customer — Job", as /api/trackingsheet/all-time labels it. */
  jobName: string;
  isApproved: boolean;
  endedAt: string | null;
  flagged?: boolean;
}

export interface InvoiceJob {
  jobId: string;
  name: string;
}

export function invoiceReadyJobs(
  bills: ReadyBill[],
  time: ReadyTime[],
): { ready: InvoiceJob[]; waiting: InvoiceJob[] } {
  const jobs = new Map<string, { name: string; own: boolean; ok: boolean }>();
  const job = (id: string, name: string, own: boolean) => {
    const j = jobs.get(id) ?? { name, own, ok: true };
    jobs.set(id, j);
    return j;
  };
  for (const b of bills) {
    const j = job(b.jobId, [b.customerName, b.jobName].filter(Boolean).join(" — "), b.customerName.trim().toLowerCase() === "ascent");
    if (b.status === "draft" || !b.reviewed || b.needsReview) j.ok = false;
  }
  for (const t of time) {
    if (!t.jobId || t.endedAt === null) continue;
    const j = job(t.jobId, t.jobName, t.jobName.trim().toLowerCase().startsWith("ascent —"));
    if (!t.isApproved || t.flagged) j.ok = false;
  }
  const ready: InvoiceJob[] = [];
  const waiting: InvoiceJob[] = [];
  for (const [jobId, j] of jobs) {
    if (j.own) continue;
    (j.ok ? ready : waiting).push({ jobId, name: j.name });
  }
  const byName = (a: InvoiceJob, b: InvoiceJob) => a.name.localeCompare(b.name);
  return { ready: ready.sort(byName), waiting: waiting.sort(byName) };
}
