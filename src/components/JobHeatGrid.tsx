"use client";

import type { RecentActivity } from "@/lib/recentActivity";

/** The most jobs the grid lists; the rest are named in one quiet line. */
const MAX_ROWS = 14;

/**
 * Every busy job in a row, with two warm cells: bills (accent ramp) and hours
 * (green ramp), each shaded against the busiest job. Same grid on a phone and
 * on a wide screen; rows are 44px tall and the numbers line up.
 */
export function JobHeatGrid({
  jobs,
  recent,
  className = "",
}: {
  jobs: { id: string; name: string }[];
  recent: RecentActivity;
  className?: string;
}) {
  const names = new Map(jobs.map((j) => [j.id, j.name]));
  const rows = recent.jobs.filter((r) => names.has(r.jobId));
  const maxH = Math.max(0, ...rows.map((r) => r.hours));
  const maxS = recent.money ? Math.max(0, ...rows.map((r) => r.spend)) : 0;
  const level = (v: number, max: number) => (max > 0 && v > 0 ? 0.15 + 0.75 * Math.sqrt(v / max) : 0);
  const sorted = rows
    .map((r) => ({ r, w: level(r.hours, maxH) + level(r.spend, maxS) }))
    .sort((a, b) => b.w - a.w);
  const shown = sorted.slice(0, MAX_ROWS);
  const more = sorted.length - shown.length;
  if (!shown.length) return null;

  const cols = recent.money ? "grid-cols-[minmax(0,1fr)_5.5rem_4.5rem] pad:grid-cols-[minmax(0,1fr)_8rem_6.5rem]" : "grid-cols-[minmax(0,1fr)_5.5rem]";

  return (
    <div className={`min-w-0 ${className}`}>
      <div className={`grid ${cols} items-end gap-1 px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400`}>
        <span>Job</span>
        {recent.money && <span className="text-right">Bills</span>}
        <span className="text-right">Hours</span>
      </div>
      <ul className="space-y-1">
        {shown.map(({ r }) => {
          const hv = level(r.hours, maxH);
          const sv = level(r.spend, maxS);
          return (
            <li key={r.jobId} className={`grid min-h-[44px] ${cols} items-stretch gap-1`}>
              <span className="flex min-w-0 items-center px-1 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                <span className="truncate">{names.get(r.jobId)}</span>
              </span>
              {recent.money && (
                <Cell tone="bg-accent" level={sv}>
                  ${Math.round(r.spend).toLocaleString("en-US")}
                </Cell>
              )}
              <Cell tone="bg-ok" level={hv}>
                {Math.round(r.hours * 10) / 10} h
              </Cell>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p className="mt-2 px-1 text-xs text-neutral-500 dark:text-neutral-400">
          {more} quieter {more === 1 ? "job" : "jobs"} not shown.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs text-neutral-500 dark:text-neutral-400">
        {recent.money && <Ramp tone="bg-accent" label="Bills" />}
        <Ramp tone="bg-ok" label="Hours" />
        <span>Last 30 days · darker is busier</span>
      </div>
    </div>
  );
}

/** One shaded cell: a tinted layer under the number so the text always reads. */
function Cell({ tone, level, children }: { tone: string; level: number; children: React.ReactNode }) {
  return (
    <span className="relative flex items-center justify-end overflow-hidden rounded-control border border-line-soft px-2 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
      <span aria-hidden className={`absolute inset-0 ${tone}`} style={{ opacity: level * 0.55 }} />
      <span className="relative">{children}</span>
    </span>
  );
}

/** A tiny pale-to-strong swatch strip for one ramp. */
function Ramp({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className="inline-flex overflow-hidden rounded-pill border border-line-soft">
        {[0.15, 0.35, 0.55].map((o) => (
          <span key={o} className={`h-2.5 w-4 ${tone}`} style={{ opacity: o }} />
        ))}
      </span>
      {label}
    </span>
  );
}
