"use client";

import { useState } from "react";
import { useAccess } from "@/components/AccessProvider";
import { Dialog } from "@/components/Dialog";
import { Banner, Button, Spinner } from "@/components/ui";
import { JtLink } from "@/components/JtLink";
import { billingMonths } from "@/lib/billingMonths";
import { invoiceReadyJobs, type InvoiceJob } from "@/lib/invoiceReady";
import type { DraftUpdatePlan } from "@/lib/jobtread";

type Preview = Omit<DraftUpdatePlan, "lineItems">;
type Outcome = { tone: "ok" | "quiet" | "error"; text: string; url?: string };

/** /api/invoice-draft/update's refusal when the job has no draft to update
 *  (src/lib/jobtread/invoiceDraftUpdate.ts) — the cue to create one instead. */
const NO_DRAFT = "no draft invoice to update";
/** /api/invoice-draft's refusal when every approved bill and hour is already
 *  on an invoice (src/lib/jobtread/invoiceDraft.ts). */
const NOTHING = "Nothing to invoice";

async function post(url: string, body: Record<string, unknown>) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j?.error) throw new Error(j?.error || `Request failed (${res.status})`);
  return j;
}

/** The single-job Update draft invoice dialog's "nothing to update", with the
 *  hand-typed lines kept (its default). */
const upToDate = (p: Preview) =>
  p.added.count === 0 &&
  p.offLines.every((o) => p.kept.includes(o.id)) &&
  !p.refs.addBills.length &&
  !p.refs.removeBills.length &&
  !p.refs.addTime.length &&
  !p.refs.removeTime.length;

/**
 * One job: update its draft invoice in place when it has one, else create the
 * month's draft — the same two routes, in the same order, as the job board's
 * Create / Update draft invoice buttons. Updating first matters: creating
 * beside an existing draft would leave two drafts to send.
 */
async function invoiceJob(jobId: string, ym: string): Promise<Outcome> {
  let preview: Preview | null = null;
  try {
    preview = (await post("/api/invoice-draft/update", { jobId, ym })).preview as Preview;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (!msg.includes(NO_DRAFT)) return { tone: "error", text: msg || "Could not read the draft." };
  }
  if (preview) {
    const n = preview.number != null ? ` #${preview.number}` : "";
    if (upToDate(preview)) return { tone: "quiet", text: `Draft${n} already up to date` };
    const j = await post("/api/invoice-draft/update", {
      jobId,
      ym,
      invoiceId: preview.invoiceId,
      fingerprint: preview.fingerprint,
      keep: preview.kept,
      confirm: true,
    });
    if (!j.wrote) return { tone: "quiet", text: `Would update draft${n} (preview only)` };
    return { tone: "ok", text: `Updated draft${n}`, url: j.result?.url };
  }
  try {
    const j = await post("/api/invoice-draft", { jobId, ym });
    if (!j.wrote) return { tone: "quiet", text: "Would create a draft (preview only)" };
    return { tone: "ok", text: "Created draft", url: j.url };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Create failed.";
    if (msg.includes(NOTHING)) return { tone: "quiet", text: "Already invoiced" };
    return { tone: "error", text: msg };
  }
}

/**
 * "Create All Invoices" on the Jobs page's All Jobs card, beside Invoicing
 * Email (owner, 2026-12-10): the month's draft client invoice for every job
 * whose bills and time are all reviewed and approved (src/lib/invoiceReady.ts)
 * — created, or brought up to date when the job already has a draft. One job
 * at a time; each stays a draft to review and send in JobTread. Office and
 * admin only, like the routes it calls.
 */
export function CreateAllInvoices({ ym }: { ym: string }) {
  const { role, can } = useAccess();
  const [jobs, setJobs] = useState<{ ready: InvoiceJob[]; waiting: InvoiceJob[] } | null>(null);
  const [reading, setReading] = useState(false);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Record<string, Outcome | "busy">>({});
  const [error, setError] = useState("");
  if ((role !== "admin" && role !== "office") || !can("bill-manage") || !/^\d{4}-\d{2}$/.test(ym)) return null;
  const [year, month] = ym.split("-").map(Number);
  const label = billingMonths().find((o) => o.value === ym)?.label ?? ym;
  const done = !running && Object.keys(results).length > 0;

  const open = async () => {
    setReading(true);
    setError("");
    setResults({});
    try {
      const q = `year=${year}&month=${month}`;
      const [b, t] = await Promise.all([
        fetch(`/api/trackingsheet/all-bills?${q}&includeInvoiced=1`, { cache: "no-store" }).then((r) => r.json()),
        fetch(`/api/trackingsheet/all-time?${q}`, { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (b.error || t.error) throw new Error(b.error || t.error);
      setJobs(invoiceReadyJobs(b.bills ?? [], t.timeEntries ?? []));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the month.");
    } finally {
      setReading(false);
    }
  };

  const run = async () => {
    if (!jobs) return;
    setRunning(true);
    // One at a time: each is several JobTread writes, and a failure on one
    // job must not stop the rest.
    for (const j of jobs.ready) {
      setResults((r) => ({ ...r, [j.jobId]: "busy" }));
      let out: Outcome;
      try {
        out = await invoiceJob(j.jobId, ym);
      } catch (e) {
        out = { tone: "error", text: e instanceof Error ? e.message : "Failed." };
      }
      setResults((r) => ({ ...r, [j.jobId]: out }));
    }
    setRunning(false);
  };

  const close = () => {
    setJobs(null);
    setResults({});
  };

  return (
    <div className="text-center">
      <Button variant="secondary" className="min-h-11" onClick={() => void open()} disabled={reading}>
        {reading ? "Reading…" : "Create All Invoices"}
      </Button>
      {error && (
        <Banner tone="error" className="mt-1.5 !py-2 text-xs">
          {error}
        </Banner>
      )}
      {jobs && (
        <Dialog
          busy={running}
          onClose={close}
          size="lg"
          title={done ? "Invoices done" : `Create invoices for ${jobs.ready.length} job${jobs.ready.length === 1 ? "" : "s"}?`}
          description={`${label}. A draft Monthly Invoice for each job whose bills and time are all reviewed and approved. A job that already has a draft gets it brought up to date instead, keeping its number. They stay drafts: review and send them in JobTread.`}
          footer={
            done ? (
              <Button className="min-h-11 w-full" onClick={close}>
                Close
              </Button>
            ) : (
              <div className="grid w-full grid-cols-2 gap-2">
                <Button variant="secondary" className="min-h-11 w-full" onClick={close} disabled={running}>
                  Cancel
                </Button>
                <Button className="min-h-11 w-full" onClick={() => void run()} disabled={running || jobs.ready.length === 0}>
                  {running ? "Working…" : "Create invoices"}
                </Button>
              </div>
            )
          }
        >
          {jobs.ready.length === 0 ? (
            <p className="text-sm">No job is ready yet: each one still has a bill or time entry to review or approve.</p>
          ) : (
            <ul className="divide-y divide-line-soft text-sm">
              {jobs.ready.map((j) => {
                const r = results[j.jobId];
                return (
                  <li key={j.jobId} className="flex items-baseline justify-between gap-3 py-2">
                    <span className="min-w-0 truncate font-medium">{j.name}</span>
                    <span
                      className={`shrink-0 text-right text-xs ${
                        r && r !== "busy" && r.tone === "error"
                          ? "max-w-[60%] text-danger"
                          : r && r !== "busy" && r.tone === "ok"
                            ? "text-ok"
                            : "text-neutral-500 dark:text-neutral-400"
                      }`}
                    >
                      {r === "busy" ? (
                        <Spinner />
                      ) : r ? (
                        <>
                          {r.text}
                          {r.url && (
                            <>
                              {" · "}
                              <JtLink href={r.url} className="text-accent underline">
                                Open ↗
                              </JtLink>
                            </>
                          )}
                        </>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {jobs.waiting.length > 0 && (
            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              Not ready, left out: {jobs.waiting.map((j) => j.name).join("; ")}.
            </p>
          )}
          {!done && jobs.ready.length > 0 && (
            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              This creates and changes real drafts in the live JobTread account.
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
