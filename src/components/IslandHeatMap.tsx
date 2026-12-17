"use client";

import { useMemo, useState } from "react";

import { EmptyState, Segmented } from "@/components/ui";
import { buildHeat, heatCaption, type HeatPoint } from "@/lib/heatMap";
import { LOPEZ_COAST, MAP_H, MAP_W } from "@/lib/lopezMap";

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
  format,
  compact = false,
  className = "",
}: {
  sets: HeatSet[];
  /** How a square's total reads in its hover text (dollars, a count). */
  format: (set: string, value: number) => string;
  /** The small version for a card: no frame around the island. */
  compact?: boolean;
  className?: string;
}) {
  const [key, setKey] = useState(sets[0]?.key);
  const set = sets.find((s) => s.key === key) ?? sets[0];
  const heat = useMemo(() => buildHeat(set?.points ?? []), [set]);
  if (!set) return null;

  const empty = heat.status !== "ok";
  const caption = heatCaption(heat, set.key === "money" ? "money" : "jobs");

  return (
    <figure className={`flex min-h-0 min-w-0 flex-col gap-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          Where the work is
        </div>
        {sets.length > 1 && (
          <Segmented
            label="What the colour shows"
            value={set.key}
            onChange={setKey}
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
          aria-label={`Map of Lopez Island, warmer where there is more activity. ${caption}`}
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
              className="fill-[rgb(var(--accent))]"
              opacity={0.18 + 0.72 * c.intensity}
            >
              <title>{`${c.names.slice(0, 3).join(", ")}${c.names.length > 3 ? ` and ${c.names.length - 3} more` : ""} · ${format(set.key, c.total)}`}</title>
            </rect>
          ))}
        </svg>
      )}
      {!empty && caption && (
        <figcaption className="text-xs text-neutral-500 dark:text-neutral-400">{caption}</figcaption>
      )}
    </figure>
  );
}
