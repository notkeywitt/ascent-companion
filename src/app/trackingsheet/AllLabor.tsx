"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAccess } from "@/components/AccessProvider";
import { Banner, Button, Card, EmptyState, Loading } from "@/components/ui";
import { TimeFilterStrip, useTimeFilters, type GroupBy, type TimeEntryRow } from "@/components/TimeEntryList";
import {
  JobCard,
  inCardOrder,
  jobCardOrder,
  saveApproval,
  type Entry as LaborEntry,
} from "@/app/labor/JobCard";
import { money } from "@/lib/money";
import { orgParts } from "@/lib/orgTime";
import { hoursLabel } from "./boardMath";
import { laborFocusHref } from "./findingFocus";
import { useInvoiceDrift } from "@/lib/useInvoiceDrift";

/**
 * THE MONTH'S LABOR, ALL JOBS — on the all-jobs view (owner, 2026-11-10).
 *
 * The SAME labor card the Labor page and a job's board draw
 * (src/app/labor/JobCard.tsx), one per group, under a header that totals the
 * month and collapses the lot. Grouped by job (the default) the cards come in
 * JobTread's Jobs page order. An entry opens in ITS job's board for the month,
 * narrowed to the person with the entry ticked, where it is edited and
 * recoded.
 *
 * `groupBy` is the page's Group choice (AllBills): Job groups by job, Vendor by
 * employee (labor's vendor is the person), None is one card.
 */

const GROUP_FOR: Record<"none" | "vendor" | "job", GroupBy> = {
  none: "none",
  vendor: "employee",
  job: "job",
};

/**
 * ONE JOB'S MONTH, inside a sheet (Invoice Status's breakdown): this job's
 * cards only, open from the start. A tap on an entry runs `onOpenEntry` (the
 * sheet's own edit pop-up) instead of leaving for the job's board. `reload`
 * re-reads the month when it changes; `onStats` reports the count and cost.
 */
export interface LaborScope {
  /** One job's entries; left out, the whole month for every job (the Bookkeeper page). */
  jobId?: string;
  /** Where the month is read from, in place of Tracking Sheets' own route. */
  endpoint?: string;
  /** Entries show and open nothing: no edit, tick, approve, flag or add (the Bookkeeper page). */
  readOnly?: boolean;
  reload: number;
  onOpenEntry?: (e: LaborEntry) => void;
  onStats?: (count: number, total: number) => void;
}

export function AllLabor({
  ym,
  groupBy,
  scope,
}: {
  ym: string;
  groupBy: "none" | "vendor" | "job";
  scope?: LaborScope;
}) {
  const router = useRouter();
  const { can, role } = useAccess();
  // Entries that no longer match their draft client invoice (src/lib/invoiceDrift.ts).
  const drift = useInvoiceDrift(can("bill-manage") && (role === "admin" || role === "office"));
  const [entries, setEntries] = useState<TimeEntryRow[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(!!scope);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState("");

  useEffect(() => {
    let alive = true;
    const [y, m] = ym.split("-");
    // A re-read after an edit keeps the list on screen.
    if (!scope) setEntries(null);
    setError("");
    setSelected(new Set());
    fetch(`${scope?.endpoint ?? "/api/trackingsheet/all-time"}?year=${y}&month=${Number(m)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        if (j.error) setError(j.error);
        else setEntries((j.timeEntries ?? []) as TimeEntryRow[]);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ym, scope?.reload]);

  const list = useMemo(
    () => (scope?.jobId ? (entries ?? []).filter((t) => t.jobId === scope.jobId) : (entries ?? [])),
    [entries, scope],
  );
  const total = list.reduce((s, t) => s + t.cost, 0);
  const hours = list.reduce((s, t) => s + t.hours, 0);
  const onStats = scope?.onStats;
  useEffect(() => {
    if (entries) onStats?.(list.length, total);
  }, [entries, list.length, total, onStats]);
  const filters = useTimeFilters(list, { resetKey: ym, defaultGroupBy: GROUP_FOR[groupBy] });
  const { setGroupBy } = filters;
  // The page's Group choice re-cuts the labor list too.
  useEffect(() => setGroupBy(GROUP_FOR[groupBy]), [groupBy, setGroupBy]);
  const byJob = filters.groupBy === "job";

  /** The cards: [job id (by job only), entries in the card's shape, label]. */
  const cards = useMemo(() => {
    const out: [string, LaborEntry[], string][] = [];
    for (const g of filters.groups) {
      const rows = (g.entries as TimeEntryRow[])
        .map(
          (t): LaborEntry => ({
            ...t,
            date: orgParts(t.startedAt).date,
            userId: t.userId ?? "",
            endedAt: t.endedAt ?? null,
            hourlyRate: t.hours ? t.cost / t.hours : 0,
            jobId: t.jobId ?? "",
            jobName: t.jobName ?? "",
          }),
        )
        .sort(inCardOrder);
      if (rows.length) out.push([byJob ? rows[0].jobId : "", rows, g.label || "All labor"]);
    }
    if (byJob) out.sort((a, b) => jobCardOrder(a[1][0]?.jobName ?? "", b[1][0]?.jobName ?? ""));
    return out;
  }, [filters.groups, byJob]);

  /** Every ticked entry, when they all sit on one job — the board recodes one job at a time. */
  const picked = list.filter((t) => selected.has(t.id));
  const pickedJobs = new Set(picked.map((t) => t.jobId ?? ""));
  const oneJob = pickedJobs.size === 1 ? [...pickedJobs][0] : "";

  const openOnBoard = (jobId: string, ids: string[], employee?: string) =>
    router.push(laborFocusHref(jobId, ym, { kind: "labor", employee, entryIds: ids }));

  function flag(id: string, flagged: boolean) {
    const jobId = list.find((t) => t.id === id)?.jobId ?? "";
    setEntries((prev) => prev?.map((t) => (t.id === id ? { ...t, flagged } : t)) ?? prev);
    // Same endpoint and table as the job's own labor list.
    fetch("/api/labor-review/flag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, jobId, flagged }),
    }).catch(() => {});
  }

  async function approve(id: string) {
    setApproving(id);
    try {
      const err = await saveApproval(id);
      if (err) setError(err);
      else setEntries((prev) => prev?.map((t) => (t.id === id ? { ...t, isApproved: true } : t)) ?? prev);
    } finally {
      setApproving("");
    }
  }

  if (error) {
    return (
      <Banner tone="error" className="mb-2">
        Labor: {error}
      </Banner>
    );
  }

  if (scope && entries && list.length === 0) {
    return (
      <EmptyState>
        {scope.jobId ? "No labor entries attached to this invoice." : "No labor entries this month."}
      </EmptyState>
    );
  }

  return (
    <div className="mb-2 space-y-2">
      <Card pad={false} className="overflow-hidden">
        <div className="flex w-full flex-wrap items-center gap-2 px-3 py-3 lg:py-2">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            disabled={list.length === 0}
            // The negative margin keeps the phone's 44px tap height without
            // making this row taller than the Bills row under it.
            className="-my-3 min-w-0 flex-1 justify-start truncate !px-0 text-left text-sm font-semibold lg:-my-2"
          >
            <span
              aria-hidden
              className={`mr-1.5 inline-block text-[9px] text-neutral-500 transition-transform dark:text-neutral-400 ${
                open ? "rotate-90" : ""
              } ${list.length === 0 ? "opacity-0" : ""}`}
            >
              ▶
            </span>
            {entries === null
              ? "Labor"
              : `Labor (${list.length} ${list.length === 1 ? "entry" : "entries"})`}
          </Button>
          {/* The full labor review for this month, every job (/labor). */}
          {can("labor") && (
            <Link
              href={`/labor?period=month&date=${ym}-01`}
              className="shrink-0 text-xs font-semibold text-accent transition hover:underline"
            >
              Labor ↗
            </Link>
          )}
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {money(total)} · {hoursLabel(hours)}
          </span>
        </div>
        {entries === null && (
          <div className="border-t border-line-soft px-3 py-2">
            <Loading label="Loading this month’s labor…" />
          </div>
        )}
        {open && list.length > 0 && <TimeFilterStrip filters={filters} hideGroup />}
        {/* What the ticks are for: the job's board holds the recode drawer. */}
        {open && selected.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-3 py-2 text-xs">
            {oneJob ? (
              <>
                <span className="min-w-0 truncate text-neutral-500 dark:text-neutral-400">
                  {picked[0]?.jobName}
                </span>
                <Button variant="ghost" size="xs" onClick={() => openOnBoard(oneJob, picked.map((t) => t.id))}>
                  Recode on this job’s sheet →
                </Button>
              </>
            ) : (
              <span className="text-neutral-500 dark:text-neutral-400">
                Tick entries from one job to recode them on its sheet.
              </span>
            )}
          </div>
        )}
      </Card>
      {open &&
        cards.map(([jid, rows, label]) => (
          <JobCard
            key={`${jid}|${label}`}
            readOnly={scope?.readOnly}
            link={scope?.readOnly ? null : undefined}
            jobId={jid}
            name={byJob ? rows[0].jobName || label : label}
            list={rows}
            writes
            budget={null}
            leaves={undefined}
            openId=""
            selected={selected}
            staged={new Set<string>()}
            drafts={{}}
            onToggle={(id) =>
              setSelected((s) => {
                const next = new Set(s);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onToggleAll={(ids, on) =>
              setSelected((s) => {
                const next = new Set(s);
                for (const id of ids) {
                  if (on) next.add(id);
                  else next.delete(id);
                }
                return next;
              })
            }
            changes={null}
            drift={drift.marks.time}
            adding={false}
            approving={approving}
            // An entry opens on its job's sheet, where it is edited and recoded.
            onOpen={(e) =>
              scope ? scope.onOpenEntry?.(e) : e.jobId && openOnBoard(e.jobId, [e.id], e.employee)
            }
            onAdd={() => jid && openOnBoard(jid, [])}
            onCancelAdd={() => {}}
            onApprove={(e) => void approve(e.id)}
            accepting={false}
            onAccept={() => {}}
            onSaved={() => {}}
            ym={ym}
            onFlag={scope?.readOnly ? undefined : flag}
          />
        ))}
    </div>
  );
}
