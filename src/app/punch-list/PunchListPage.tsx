"use client";

import { useEffect, useState } from "react";

import { PunchList } from "@/app/jobs-hub/PunchList";
import { useAccess } from "@/components/AccessProvider";
import { Banner, Button, Card, EmptyState, ListRow, Loading, MetaLine, PageHeader, Segmented, Select } from "@/components/ui";

import { SheetImport } from "./SheetImport";

type Job = { id: string; name: string; customer?: string | null };
const label = (j: Job) => (j.customer ? `${j.customer} - ${j.name}` : j.name);

type SheetSummary = {
  id: string;
  title: string;
  jobName: string;
  updatedAt: string;
  counts: { total: number; done: number; pending: number; conflicts: number };
};

/**
 * Two kinds of punch list:
 *   • Customer lists — Google Sheets imported into the app (SheetPunchList.tsx),
 *     each opened at /punch-list/<id>.
 *   • Final inspection — the app's own checklist per job (/api/punch-list).
 */
export function PunchListPage() {
  const access = useAccess();
  const canImport = access.role === "admin" || access.role === "office";
  const [view, setView] = useState<"lists" | "final">("lists");
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [jobId, setJobId] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[] | null>(null);
  const [sheetError, setSheetError] = useState("");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/punch-list/sheets")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setSheetError(d.error);
        setSheets(d.sheets ?? []);
      })
      .catch(() => !cancelled && setSheets([]));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (view !== "final" || jobs) return;
    let cancelled = false;
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((d) => !cancelled && setJobs(d.error ? [] : (d.jobs ?? [])))
      .catch(() => !cancelled && setJobs([]));
    return () => {
      cancelled = true;
    };
  }, [view, jobs]);

  return (
    <main className="w-full max-w-2xl space-y-4 px-4 pb-24 pt-6 pad:px-7 lg:max-w-none">
      <PageHeader
        title="Punch List"
        actions={
          canImport && view === "lists" ? (
            <span className="hidden pad:block">
              <Button variant="outline" onClick={() => setImporting(true)}>
                Import a Google Sheet
              </Button>
            </span>
          ) : undefined
        }
      />
      <div className="space-y-4 lg:flex lg:items-center lg:gap-3 lg:space-y-0">
        <Segmented
          value={view}
          onChange={setView}
          label="Kind of punch list"
          size="md"
          fill
          className="lg:max-w-md"
          options={[
            { value: "lists", label: "Customer lists" },
            { value: "final", label: "Final inspection" },
          ]}
        />
        {view === "final" && jobs && (
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)} aria-label="Job" className="lg:max-w-md">
            <option value="">Pick a job…</option>
            {[...jobs]
              .sort((a, b) => label(a).localeCompare(label(b)))
              .map((j) => (
                <option key={j.id} value={j.id}>
                  {label(j)}
                </option>
              ))}
          </Select>
        )}
      </div>

      {view === "lists" ? (
        <>
          {sheetError && <Banner tone="error">{sheetError}</Banner>}
          {!sheets ? (
            <Loading />
          ) : sheets.length === 0 ? (
            <EmptyState>No customer punch lists yet.{canImport && " Import one from a Google Sheet."}</EmptyState>
          ) : (
            <Card pad={false} className="divide-y divide-line-soft">
              {sheets.map((s) => (
                <ListRow
                  key={s.id}
                  href={`/punch-list/${s.id}`}
                  label={s.title}
                  desc={
                    <MetaLine
                      items={
                        canImport
                          ? [
                              s.jobName || "No job",
                              `${s.counts.total - s.counts.done} open of ${s.counts.total}`,
                              ...(s.counts.pending ? [`${s.counts.pending} waiting for the sheet`] : []),
                              ...(s.counts.conflicts ? [`${s.counts.conflicts} need a look`] : []),
                            ]
                          : [s.jobName || "No job"]
                      }
                    />
                  }
                  trailing={
                    canImport ? undefined : (
                      <span className="text-lg font-semibold tabular-nums">
                        {s.counts.done}/{s.counts.total}
                      </span>
                    )
                  }
                />
              ))}
            </Card>
          )}
          {canImport && (
            <div className="pad:hidden">
              <Button variant="outline" className="w-full" onClick={() => setImporting(true)}>
                Import a Google Sheet
              </Button>
            </div>
          )}
          {importing && <SheetImport onClose={() => setImporting(false)} />}
        </>
      ) : (
        <>
          {!jobs && <Loading />}
          {jobId && <PunchList key={jobId} jobId={jobId} />}
        </>
      )}
    </main>
  );
}
