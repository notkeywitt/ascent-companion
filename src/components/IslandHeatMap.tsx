"use client";

import { useMemo, useState } from "react";

import { EmptyState, Segmented } from "@/components/ui";
import { buildHeat, heatCaption, type HeatPoint } from "@/lib/heatMap";
import { LOPEZ_COAST, MAP_H, MAP_W } from "@/lib/lopezMap";
import { recentText } from "@/lib/recentActivity";

/** One way of weighing the same places (dollars, or just a count of jobs). */
export interface HeatSet {
  key: string;
  label: string;
  points: HeatPoint[];
}

/**
 * The island with its busy corners warmed in: the more activity in a spot, the
 * stronger the colour. Pass one set, or two to get a switch between them. A
 * set with nothing to draw says so in plain words instead of a blank island.
 */
export function IslandHeatMap({
  sets,
  money,
  compact = false,
  className = "",
}: {
  sets: HeatSet[];
  /** May the viewer see dollars? Without, a square reads in hours only. */
  money: boolean;
  /** The small version for a card: no frame around the island. */
  compact?: boolean;
  className?: string;
}) {
  const [key, setKey] = useState(sets[0]?.key);
  const [picked, setPicked] = useState<string | null>(null);
  const set = sets.find((s) => s.key === key) ?? sets[0];
  const heat = useMemo(() => buildHeat(set?.points ?? []), [set]);
  if (!set) return null;

  const empty = heat.status !== "ok";
  const caption = heatCaption(heat, "recent");
  // The square tapped, else the busiest: its jobs and their recent hours and dollars.
  const shown = heat.cells.find((c) => `${c.col},${c.row}` === picked) ?? heat.hottest;
  const names = (c: NonNullable<typeof shown>) =>
    `${c.names.slice(0, 2).join(", ")}${c.names.length > 2 ? ` and ${c.names.length - 2} more` : ""}`;

  return (
    <figure className={`flex min-h-0 min-w-0 flex-col gap-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          Busy lately
        </div>
        {sets.length > 1 && (
          <Segmented
            label="What the colour shows"
            value={set.key}
            onChange={(k) => {
              setKey(k);
              setPicked(null);
            }}
            options={sets.map((s) => ({ value: s.key, label: s.label }))}
          />
        )}
      </div>
      {empty ? (
        <EmptyState>{caption}</EmptyState>
      ) : (
        <svg
          viewBox={`-6 -6 ${MAP_W + 12} ${MAP_H + 12}`}
          className={`min-h-0 w-full flex-1 ${compact ? "max-h-56" : "max-h-[70svh]"}`}
          role="img"
          aria-label="Map of Lopez Island, warmer where there was more time logged or money spent in the last 30 days"
        >
          <path
            d={LOPEZ_COAST}
            className="fill-[rgb(var(--map-land))] stroke-line-strong"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {heat.cells.map((c) => (
            <rect
              key={`${c.col},${c.row}`}
              x={c.x - heat.cellSize / 2}
              y={c.y - heat.cellSize / 2}
              width={heat.cellSize}
              height={heat.cellSize}
              rx={heat.cellSize / 3}
              opacity={0.18 + 0.72 * c.intensity}
              strokeWidth={c === shown ? 3 : 0}
              className={`cursor-pointer fill-[rgb(var(--accent))] ${c === shown ? "stroke-neutral-900 dark:stroke-white" : ""}`}
              onClick={() => setPicked(`${c.col},${c.row}` === picked ? null : `${c.col},${c.row}`)}
            >
              <title>{`${names(c)} · ${recentText(c.hours, c.spend, money)}`}</title>
            </rect>
          ))}
        </svg>
      )}
      {!empty && shown && (
        <figcaption className="text-xs text-neutral-500 dark:text-neutral-400">
          <span className="font-semibold text-neutral-900 dark:text-neutral-100">{names(shown)}</span>
          <span className="tabular-nums"> · {recentText(shown.hours, shown.spend, money)}</span>
          <span> in the last 30 days.</span>
          {heat.offMap > 0 && ` ${heat.offMap} left off (no address on the island).`}
        </figcaption>
      )}
    </figure>
  );
}
