"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Input,
  Label,
  Loading,
  Notice,
  PageHeader,
  SectionLabel,
  Spinner,
  btn,
  tableCls,
} from "@/components/ui";
import { JobPicker, type JobRef } from "@/components/JobPicker";
import { money } from "@/lib/money";
import { AdminBackLink } from "@/app/admin/AdminBackLink";

/**
 * Admin utility: capture a job's historical costs — the spend its Google
 * Tracking Sheet already shows but JobTread does not — as ONE draft vendor
 * bill in JobTread, coded per CSI cost code. For jobs whose spend history
 * predates (or was never fully entered into) JobTread.
 *
 * Paste any tracking sheet URL and pick the JobTread job it belongs to — this
 * does NOT require the job to already have its "Tracking Sheet" column wired
 * up on the Projects sheet (unlike /tracking-sheet), since the whole point is
 * often to bring an older job into the system for the first time.
 *
 * Preview computes, per CSI code:
 *
 *     gap = (sheet's TOTAL PREVIOUSLY INVOICED) − (JobTread's ACTUAL COST)
 *
 * There is no date range to pick. The sheet's PREVIOUSLY INVOICED column
 * already defines the period — everything finalized into a month block — and
 * the Apps Script side cuts JobTread off at the end of that same billing
 * period so the two sides compare like for like. Only the gap becomes a bill
 * line. Re-running for the same job reconciles the ONE historical bill it
 * manages (replaces it, or deletes it once real bills fully catch up) rather
 * than creating a second one.
 */

interface JobsBrowserJob {
  id: string;
  name: string;
  number?: string;
  customer?: string;
  address?: string;
}

interface GapRow {
  csi: string;
  sheetTotal: number;
  alreadyInJt: number;
  alreadyInJtBills: number;
  alreadyInJtTime: number;
  gap: number;
}

interface GapReport {
  ok: true;
  jtJobId: string;
  jobLabel: string;
  trackingSheetName: string;
  trackingSheetUrl: string;
  tab: string;
  previousColLetter: string;
  cutoffIso: string;
  endLabel: string;
  rows: GapRow[];
  sheetTotalSum: number;
  alreadyInJtSum: number;
  alreadyInJtBillsSum: number;
  alreadyInJtTimeSum: number;
  gapSum: number;
  existingDocId: string | null;
  existingStatus: string | null;
  /** What the Historical Job Cost account already holds on this job, in total.
   *  Excluded from `alreadyInJtSum` by design — see the gap math. */
  historicalSum?: number;
}

interface UpsertResult {
  ok: true;
  mode: "create" | "replace" | "delete" | "no-op";
  docId?: string;
  replacedDocId?: string | null;
  deletedDocId?: string;
  lineCount?: number;
  total?: number;
  unmappedCount?: number;
  note: string;
}

export function HistoricalCost({
  embedded = false,
  presetJob = "",
  presetUrl = "",
}: { embedded?: boolean; presetJob?: string; presetUrl?: string } = {}) {
  const [jobs, setJobs] = useState<JobsBrowserJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState("");

  const [url, setUrl] = useState("");
  const [jtJobId, setJtJobId] = useState("");

  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [gap, setGap] = useState<GapReport | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState("");
  const [result, setResult] = useState<UpsertResult | null>(null);

  // Pre-fill from the query string, so the budget panel's "Create the bill"
  // link on /trackingsheet lands here with the job and its sheet already set.
  // Read off `window` in an effect rather than with useSearchParams: this page
  // is a client page with no Suspense boundary of its own.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const u = presetUrl || q.get("url");
    const j = presetJob || q.get("job");
    if (u) setUrl(u);
    if (j) setJtJobId(j);
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/jobs/browser", { cache: "no-store" });
        const b = await res.json();
        if (!alive) return;
        if (!res.ok) throw new Error(b?.error || `Request failed (${res.status})`);
        setJobs(b.jobs ?? []);
      } catch (e) {
        if (alive) setJobsError(e instanceof Error ? e.message : "Could not load jobs.");
      } finally {
        if (alive) setJobsLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const ready = !!url.trim() && !!jtJobId;

  const resetDownstream = useCallback(() => {
    setGap(null);
    setPreviewError("");
    setResult(null);
    setCommitError("");
    setConfirming(false);
  }, []);

  const runPreview = useCallback(async () => {
    if (!ready) return;
    setPreviewing(true);
    setPreviewError("");
    setGap(null);
    setResult(null);
    setConfirming(false);
    try {
      const res = await fetch("/api/historical-cost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "preview", url, jtJobId }),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b?.error || `Request failed (${res.status})`);
      setGap(b as GapReport);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setPreviewing(false);
    }
  }, [ready, url, jtJobId]);

  const runCommit = useCallback(async () => {
    if (!gap) return;
    setCommitting(true);
    setCommitError("");
    try {
      const res = await fetch("/api/historical-cost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "create", url, jtJobId }),
      });
      const b = await res.json();
      if (!res.ok) throw new Error(b?.error || `Request failed (${res.status})`);
      setResult(b as UpsertResult);
      setConfirming(false);
      // Re-preview so the screen reflects the new state (existing doc, gap now 0, etc).
      void runPreview();
    } catch (e) {
      setCommitError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setCommitting(false);
    }
  }, [gap, url, jtJobId, runPreview]);

  const selectedJob = jobs.find((j) => j.id === jtJobId) || null;
  const commitLabel = gap
    ? gap.existingDocId
      ? gap.rows.length === 0 || gap.gapSum === 0
        ? "Void Historical Bill"
        : "Replace Historical Bill"
      : "Create Draft Bill"
    : "";

  return (
    // The app's standard page container — this was a bare <div> with no padding,
    // so every card sat hard against both screen edges on a phone.
    <Wrap embedded={embedded}>
      {!embedded && <AdminBackLink />}
      <PageHeader
        title="Historical Cost Import"
        titleSlot={embedded ? <span className="sr-only">Historical cost bill</span> : undefined}
        description={embedded ? undefined : "Capture a job's historical costs from its Tracking Sheet as one draft JobTread bill, coded by cost code."}
      />
      <div className={embedded ? "" : "lg:grid lg:grid-cols-[26rem_minmax(0,1fr)] lg:items-start lg:gap-x-8"}>
      <div>
      <Banner tone="info" className="mb-4 text-xs">
        Admin utility. Compares the Tracking Sheet&apos;s <strong>Total Previously Invoiced</strong>
        against JobTread&apos;s <strong>Actual Cost</strong> for each cost code and only bills the
        difference — nothing gets double-counted. Draft bills aren&apos;t counted (JobTread doesn&apos;t
        count them either); labor is. Re-running for the same job updates the one historical bill it
        manages instead of creating another.
      </Banner>

      <Card className="mb-4">
        <Label htmlFor="hc-url">Tracking Sheet URL</Label>
        <Input
          id="hc-url"
          value={url}
          onChange={(e) => { setUrl(e.target.value); resetDownstream(); }}
          placeholder="https://docs.google.com/spreadsheets/d/…"
        />

        <div className="mt-3">
          <Label htmlFor="hc-job">Job</Label>
          {jobsError && <Banner tone="error" className="mb-2 text-xs">{jobsError}</Banner>}
          <JobPicker
            value={jtJobId}
            onChange={(id) => { setJtJobId(id); resetDownstream(); }}
            jobs={jobsLoading ? undefined : jobs}
            includeAll={false}
            placeholder="Choose a job…"
          />
        </div>

        <Button className="mt-3 w-full" disabled={!ready || previewing} onClick={runPreview}>
          {previewing ? (<><Spinner className="mr-2" /> Comparing to JobTread…</>) : "Preview Gap"}
        </Button>

        {jobsLoading && <Loading label="Loading jobs…" />}
      </Card>
      </div>

      <div className="min-w-0">
      {previewError && <Banner tone="error" className="mb-4">{previewError}</Banner>}

      {gap && (
        <Card className="mb-4">
          <SectionLabel className="mb-1">
            {gap.jobLabel} — through {gap.endLabel}
          </SectionLabel>
          <p className="mb-3 text-xs text-neutral-500">
            {gap.trackingSheetName} / {gap.tab} · sheet column {gap.previousColLetter} (Total
            Previously Invoiced) vs JobTread Actual Cost as of {gap.cutoffIso}
            {gap.alreadyInJtTimeSum !== 0 && (
              <> · JobTread side includes {money(gap.alreadyInJtTimeSum)} of labor</>
            )}
          </p>

          {/* A Historical Job Cost bill this tool did not create. Its cost is
              deliberately excluded from the gap, so committing would ADD a
              second seed bill on top of it and double-count every code. */}
          {!gap.existingDocId && (gap.historicalSum ?? 0) !== 0 && (
            <Banner tone="error" className="mb-3 text-xs">
              This job already carries {money(gap.historicalSum ?? 0)} on the Historical Job Cost
              account, entered outside this tool. That cost is excluded from the gap below, so
              committing would create a SECOND catch-up bill and double-count it. Void the existing
              one first, or leave this job alone.
            </Banner>
          )}

          {gap.existingDocId && (
            <Banner tone={gap.existingStatus === "draft" ? "warning" : "error"} className="mb-3 text-xs">
              {gap.existingStatus === "draft"
                ? `A draft historical bill already exists for this job (JT doc ${gap.existingDocId}) — committing will replace it with the numbers below.`
                : `A historical bill exists (JT doc ${gap.existingDocId}) but its status is "${gap.existingStatus}" — a human has already approved or is using it. This tool will refuse to touch it.`}
            </Banner>
          )}

          <div className="grid grid-cols-3 gap-3 rounded-control bg-neutral-50 p-3 text-sm dark:bg-white/5">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-neutral-500">Tracking Sheet</div>
              <div className="font-semibold">{money(gap.sheetTotalSum)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-neutral-500">Already in JobTread</div>
              <div className="font-semibold">{money(gap.alreadyInJtSum)}</div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wide text-neutral-500">Gap (to bill)</div>
              <div className="font-semibold">{money(gap.gapSum)}</div>
            </div>
          </div>

          {gap.rows.length === 0 ? (
            <p className="mt-3 text-sm text-neutral-500">No cost codes in range.</p>
          ) : (
            <div className="mt-3 max-h-80 overflow-y-auto">
              <table className={tableCls.root}>
                <thead>
                  <tr>
                    <th className={`${tableCls.th} pl-0`}>CSI</th>
                    <th className={tableCls.thNum}>Sheet</th>
                    <th className={tableCls.thNum}>In JT</th>
                    <th className={`${tableCls.thNum} pr-0`}>Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {gap.rows.map((r) => (
                    <tr key={r.csi} className={`${tableCls.tr} ${r.gap === 0 ? "opacity-50" : ""}`}>
                      <td className={`${tableCls.td} pl-0 font-mono text-xs`}>{r.csi}</td>
                      <td className={tableCls.tdNum}>{money(r.sheetTotal)}</td>
                      <td className={tableCls.tdNum}>{money(r.alreadyInJt)}</td>
                      <td className={`${tableCls.tdNum} pr-0 font-semibold`}>{money(r.gap)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4">
            {!confirming ? (
              <Button
                variant={gap.existingStatus && gap.existingStatus !== "draft" ? "secondary" : "primary"}
                className="w-full"
                disabled={!!(gap.existingStatus && gap.existingStatus !== "draft")}
                onClick={() => setConfirming(true)}
              >
                {commitLabel}
              </Button>
            ) : (
              <Notice>
                <p className="mb-2 text-sm font-semibold">
                  {gap.existingDocId
                    ? `This will VOID the existing draft bill (${gap.existingDocId}) and create a new one with the numbers above — confirm?`
                    : "This will create a real draft bill in JobTread — confirm?"}
                </p>
                <div className="flex gap-2">
                  <Button variant="danger" disabled={committing} onClick={runCommit}>
                    {committing ? (<><Spinner className="mr-2" /> Working…</>) : "Yes, commit to JobTread"}
                  </Button>
                  <Button variant="secondary" disabled={committing} onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                </div>
              </Notice>
            )}
          </div>

          {commitError && <Banner tone="error" className="mt-3 text-xs">{commitError}</Banner>}
        </Card>
      )}

      {result && (
        <Card>
          <Banner tone="success" className="text-sm">{result.note}</Banner>
          {result.docId && (
            <a
              href={`https://app.jobtread.com/jobs/${jtJobId}/documents/${result.docId}`}
              target="_blank"
              rel="noreferrer"
              className={btn("secondary", "sm", "mt-3")}
            >
              Open in JobTread ↗
            </a>
          )}
        </Card>
      )}
      </div>
      </div>
    </Wrap>
  );
}

/** A page of its own, or a popup on Tracking Sheets' budget rail (SheetGap). */
function Wrap({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? <div>{children}</div> : <main className="w-full max-w-4xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-[1600px]">{children}</main>;
}
