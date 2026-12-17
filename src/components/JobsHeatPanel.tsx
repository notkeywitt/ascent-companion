"use client";

import { useMemo, useState } from "react";

import { IslandHeatCanvas, type HeatSpot } from "@/components/IslandHeatCanvas";
import { useHeatTheme } from "@/components/useHeatTheme";
import { Button, Card, EmptyState, ListRow, Segmented } from "@/components/ui";
import { project } from "@/lib/lopezMap";
import { heatScores, recentText, SHOP_OFFICE_ID, type RecentActivity, type RecentMode } from "@/lib/recentActivity";

/** How many jobs get a row in the list, and how many get a dot on the map. */
const TOP = 8;
const MARKED = 3;

type Band = "low" | "mid" | "high";
const band = (s: number): Band => (s >= 0.66 ? "high" : s >= 0.33 ? "mid" : "low");
const DOT: Record<Band, string> = { low: "bg-accent", mid: "bg-warn", high: "bg-danger" };

interface Row {
  id: string;
  name: string;
  hours: number;
  spend: number;
  score: number;
  x: number | null;
  y: number | null;
  internal: boolean;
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
  jobs: { id: string; name: string; lat?: number | null; lng?: number | null; internal?: boolean }[];
  recent: RecentActivity;
  onPick: (jobId: string) => void;
}) {
  const [mode, setMode] = useState<RecentMode>("combined");
  const [picked, setPicked] = useState<string | null>(null);
  const theme = useHeatTheme();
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
          internal: !!j.internal,
        };
      })
      .sort((a, b) => b.score - a.score);
  }, [jobs, recent, mode, money]);

  const placed = rows.filter((r) => r.x != null);
  const top = rows.slice(0, TOP);
  const marked = placed.slice(0, MARKED);
  const offMap = rows.length - placed.length;
  const spots = useMemo<HeatSpot[]>(
    () => placed.map((r) => ({ id: r.id, name: r.name, x: r.x!, y: r.y!, score: r.score, internal: r.internal })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows],
  );
  // The dot tapped, else the busiest: so the top job is always the one shown.
  const shown = placed.find((r) => r.id === picked) ?? placed[0];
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
          <IslandHeatCanvas
            spots={spots}
            theme={theme}
            selectedId={shown?.id ?? null}
            onSelect={setPicked}
            markedIds={marked.map((r) => r.id)}
          />
        )}
        {shown && (
          <div className="flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0 text-xs">
              <div className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">{shown.name}</div>
              <div className="tabular-nums text-neutral-500 dark:text-neutral-400">
                #{rows.indexOf(shown) + 1} · {recentText(shown.hours, shown.spend, money)}
              </div>
            </div>
            {!shown.internal && shown.id !== SHOP_OFFICE_ID && (
              <Button variant="outline" size="sm" onClick={() => onPick(shown.id)}>
                Open job
              </Button>
            )}
          </div>
        )}
        {marked.length > 1 && (
          <ol className="flex flex-wrap gap-x-1 gap-y-1 text-xs">
            {marked.map((r, i) => (
              <li key={r.id} className="min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setPicked(r.id)}
                  aria-pressed={r.id === shown?.id}
                  className={`flex min-h-11 max-w-full items-center gap-1.5 rounded-control px-2 ${r.id === shown?.id ? "bg-neutral-100 dark:bg-ink-overlay" : ""}`}
                >
                  <span className="font-bold tabular-nums">{i + 1}</span>
                  <span className="truncate font-medium">{r.name}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            Low
            <span
              aria-hidden
              className="h-2.5 w-32 rounded-pill border border-line-soft"
              style={{ background: theme ? `${theme.gradient}, rgb(var(--map-land))` : "rgb(var(--map-land))" }}
            />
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
                <ListRow
                  onClick={r.internal ? undefined : () => onPick(r.id)}
                  chevron={false}
                  icon={<span aria-hidden className={`block h-2.5 w-2.5 rounded-full ${DOT[band(r.score)]}`} />}
                  label={r.name}
                  desc={
                    <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-pill bg-line-soft">
                      <span
                        className={`block h-full rounded-pill ${DOT[band(r.score)]}`}
                        style={{ width: `${Math.max(4, Math.round(r.score * 100))}%` }}
                      />
                    </span>
                  }
                  trailing={
                    <span className="text-right text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                      {money && (
                        <span className="block text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                          ${Math.round(r.spend).toLocaleString("en-US")}
                        </span>
                      )}
                      {Math.round(r.hours * 10) / 10} h
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
