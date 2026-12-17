"use client";

import { useId, useMemo, useState } from "react";

import { Card, EmptyState, Segmented } from "@/components/ui";
import { LOPEZ_COAST, MAP_H, MAP_W, project } from "@/lib/lopezMap";
import { heatScores, recentText, type RecentActivity, type RecentMode } from "@/lib/recentActivity";

/** How many jobs get a numbered spot on the map and a row in the list. */
const TOP = 8;
const MARKED = 3;

type Band = "low" | "mid" | "high";
const band = (s: number): Band => (s >= 0.66 ? "high" : s >= 0.33 ? "mid" : "low");
const COLOR: Record<Band, string> = { low: "--accent", mid: "--warn", high: "--danger" };
const DOT: Record<Band, string> = { low: "bg-accent", mid: "bg-warn", high: "bg-danger" };

interface Row {
  id: string;
  name: string;
  hours: number;
  spend: number;
  score: number;
  x: number | null;
  y: number | null;
}

/**
 * The Jobs page's all-jobs picture: two cards. The first is the island with
 * each active job warmed in by its last 30 days (hours and bills, blended or
 * one at a time); the second ranks the busiest jobs, one hairline row each.
 */
export function JobsHeatPanel({
  jobs,
  recent,
  onPick,
}: {
  jobs: { id: string; name: string; lat?: number | null; lng?: number | null }[];
  recent: RecentActivity;
  onPick: (jobId: string) => void;
}) {
  const [mode, setMode] = useState<RecentMode>("combined");
  const uid = useId().replace(/:/g, "");
  const money = recent.money;

  const rows = useMemo<Row[]>(() => {
    const scores = heatScores(recent.jobs, mode, money);
    const byId = new Map(recent.jobs.map((r) => [r.jobId, r]));
    return jobs
      .filter((j) => scores.has(j.id))
      .map((j) => {
        const pt = j.lat != null && j.lng != null ? project(j.lat, j.lng) : null;
        const r = byId.get(j.id)!;
        return {
          id: j.id,
          name: j.name,
          hours: r.hours,
          spend: money ? r.spend : 0,
          score: scores.get(j.id)!,
          x: pt?.x ?? null,
          y: pt?.y ?? null,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [jobs, recent, mode, money]);

  const placed = rows.filter((r) => r.x != null);
  const top = rows.slice(0, TOP);
  const marked = placed.slice(0, MARKED);
  const offMap = rows.length - placed.length;
  const modes = [
    { value: "combined" as const, label: "Combined" },
    { value: "time" as const, label: "Hours" },
    ...(money ? [{ value: "spend" as const, label: "Bills" }] : []),
  ];

  return (
    <>
      <Card className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            Busy lately · last 30 days
          </div>
          <Segmented label="What the map shows" value={mode} onChange={setMode} options={modes} />
        </div>
        {rows.length === 0 ? (
          <EmptyState>No time or spending in the last 30 days.</EmptyState>
        ) : placed.length === 0 ? (
          <EmptyState>None of the busy jobs has an address on the island yet.</EmptyState>
        ) : (
          <svg
            viewBox={`-6 -6 ${MAP_W + 12} ${MAP_H + 12}`}
            className="mx-auto h-auto max-h-[60svh] w-full"
            role="img"
            aria-label="Map of Lopez Island, warmer where more time was logged or more money was spent in the last 30 days"
          >
            <defs>
              {(["low", "mid", "high"] as Band[]).map((b) => (
                <radialGradient key={b} id={`${uid}-${b}`}>
                  <stop offset="0%" style={{ stopColor: `rgb(var(${COLOR[b]}))`, stopOpacity: 0.95 }} />
                  <stop offset="45%" style={{ stopColor: `rgb(var(${COLOR[b]}))`, stopOpacity: 0.5 }} />
                  <stop offset="100%" style={{ stopColor: `rgb(var(${COLOR[b]}))`, stopOpacity: 0 }} />
                </radialGradient>
              ))}
              <filter id={`${uid}-soft`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="4" />
              </filter>
            </defs>
            <path
              d={LOPEZ_COAST}
              className="fill-[rgb(var(--map-land))] stroke-line-strong"
              strokeWidth={2}
              strokeLinejoin="round"
            />
            <g filter={`url(#${uid}-soft)`}>
              {[...placed].reverse().map((r) => (
                <circle
                  key={r.id}
                  cx={r.x!}
                  cy={r.y!}
                  r={20 + 46 * r.score}
                  fill={`url(#${uid}-${band(r.score)})`}
                  opacity={0.45 + 0.55 * r.score}
                />
              ))}
            </g>
            {marked.map((r, i) => (
              <g key={r.id} transform={`translate(${r.x},${r.y})`}>
                <title>{`${r.name} · ${recentText(r.hours, r.spend, money)}`}</title>
                <circle r={9} className="fill-[rgb(var(--map-land))] stroke-line-strong" strokeWidth={1.5} />
                <text
                  textAnchor="middle"
                  dy="0.35em"
                  fontSize={11}
                  fontWeight={700}
                  className="fill-neutral-900 dark:fill-neutral-100"
                >
                  {i + 1}
                </text>
              </g>
            ))}
          </svg>
        )}
        {marked.length > 0 && (
          <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {marked.map((r, i) => (
              <li key={r.id} className="min-w-0 max-w-full truncate">
                <span className="font-bold tabular-nums">{i + 1}</span>{" "}
                <span className="font-medium">{r.name}</span>
                <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                  {" "}· {recentText(r.hours, r.spend, money)}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1.5">
            Low
            <span aria-hidden className="inline-flex overflow-hidden rounded-pill border border-line-soft">
              {(["low", "mid", "high"] as Band[]).map((b) => (
                <span key={b} className={`h-2.5 w-8 ${DOT[b]}`} />
              ))}
            </span>
            High
          </span>
          {offMap > 0 && <span>{offMap} not on the map (no island address)</span>}
        </div>
      </Card>

      {top.length > 0 && (
        <Card pad={false} className="overflow-hidden">
          <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            Most active jobs · last 30 days
          </div>
          <ul className="divide-y divide-line-soft">
            {top.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onPick(r.id)}
                  className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left hover:bg-line-soft"
                >
                  <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[band(r.score)]}`} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                        {Math.round(r.hours * 10) / 10} h
                      </span>
                      {money && (
                        <span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums">
                          ${Math.round(r.spend).toLocaleString("en-US")}
                        </span>
                      )}
                    </span>
                    <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-pill bg-line-soft">
                      <span
                        className={`block h-full rounded-pill ${DOT[band(r.score)]}`}
                        style={{ width: `${Math.max(4, Math.round(r.score * 100))}%` }}
                      />
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
