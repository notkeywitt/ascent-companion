/**
 * The island heat map's maths: turn weighted places (jobs with a dollar
 * amount, trips, saved places) into a grid of warm squares on the Lopez map.
 * Pure, so it is tested without a browser. The drawing is
 * src/components/IslandHeatMap.tsx.
 */
import { MAP_H, MAP_W, project } from "@/lib/lopezMap";

/** One thing that happened somewhere. `weight` is how much (dollars, trips, 1 per job). */
export interface HeatPoint {
  id: string;
  name: string;
  lat?: number | null;
  lng?: number | null;
  weight: number;
  /** Recent hours and dollars behind the weight, when there are any to show. */
  hours?: number;
  spend?: number;
}

/** One square of the grid that has activity in it. */
export interface HeatCell {
  /** Column and row on the grid. */
  col: number;
  row: number;
  /** The square's centre, in map units. */
  x: number;
  y: number;
  /** The sum of the weights inside it. */
  total: number;
  /** The hours and dollars of what sits in it. */
  hours: number;
  spend: number;
  /** 0 to 1 against the busiest square, eased so a quiet corner still shows. */
  intensity: number;
  /** The names of what sits in it, busiest first. */
  names: string[];
}

/**
 * ok: something to draw. nothing: no activity at all. noPlaces: there is
 * activity, but none of it has a spot on the island.
 */
export type HeatStatus = "ok" | "nothing" | "noPlaces";

export interface Heat {
  status: HeatStatus;
  cells: HeatCell[];
  /** Points drawn, and points with activity but no spot on the island. */
  placed: number;
  offMap: number;
  /** The busiest square, if any. */
  hottest: HeatCell | null;
  /** The size of one square, in map units. */
  cellSize: number;
}

/** Squares across the island. About 15 map units a square at 623 wide. */
export const HEAT_COLS = 40;

/** A usable weight: a finite number above zero. Anything else is no activity. */
function usable(w: number): boolean {
  return Number.isFinite(w) && w > 0;
}

/**
 * Bucket points into grid squares and score each square against the busiest.
 * Points with no weight are ignored; points with weight but no (or off-island)
 * coordinates are counted in `offMap` so the page can say how many it missed.
 */
export function buildHeat(points: HeatPoint[], cols: number = HEAT_COLS): Heat {
  const cellSize = MAP_W / cols;
  const squares = new Map<string, { col: number; row: number; total: number; hours: number; spend: number; by: Map<string, number> }>();
  let placed = 0;
  let offMap = 0;
  let active = 0;

  for (const p of points) {
    if (!usable(p.weight)) continue;
    active++;
    const pt = p.lat != null && p.lng != null ? project(p.lat, p.lng) : null;
    if (!pt) {
      offMap++;
      continue;
    }
    placed++;
    const col = Math.min(cols - 1, Math.floor(pt.x / cellSize));
    const row = Math.min(Math.ceil(MAP_H / cellSize) - 1, Math.floor(pt.y / cellSize));
    const key = `${col},${row}`;
    const sq = squares.get(key) ?? { col, row, total: 0, hours: 0, spend: 0, by: new Map<string, number>() };
    sq.total += p.weight;
    sq.hours += p.hours ?? 0;
    sq.spend += p.spend ?? 0;
    sq.by.set(p.name, (sq.by.get(p.name) ?? 0) + p.weight);
    squares.set(key, sq);
  }

  if (active === 0) return { status: "nothing", cells: [], placed: 0, offMap: 0, hottest: null, cellSize };
  if (placed === 0) return { status: "noPlaces", cells: [], placed: 0, offMap, hottest: null, cellSize };

  const max = Math.max(...[...squares.values()].map((s) => s.total));
  const cells: HeatCell[] = [...squares.values()]
    .map((s) => ({
      col: s.col,
      row: s.row,
      x: (s.col + 0.5) * cellSize,
      y: (s.row + 0.5) * cellSize,
      total: s.total,
      hours: s.hours,
      spend: s.spend,
      // Square root: a square with a tenth of the busiest still reads as warm.
      intensity: Math.sqrt(s.total / max),
      names: [...s.by.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n),
    }))
    // Coolest first, so the hottest draw on top where squares touch.
    .sort((a, b) => a.total - b.total);

  return { status: "ok", cells, placed, offMap, hottest: cells[cells.length - 1], cellSize };
}

/** Plain-English line for each state the map can be in, for the caption. */
export function heatCaption(heat: Heat, unit: "money" | "jobs" | "recent"): string {
  if (heat.status === "nothing") {
    if (unit === "recent") return "No time or spending in the last 30 days.";
    return unit === "money" ? "No bills or labor to show yet this month." : "No jobs to show yet.";
  }
  if (heat.status === "noPlaces") {
    return "None of these have an address on the island yet, so there is nothing to draw.";
  }
  const missed =
    heat.offMap > 0
      ? ` ${heat.offMap} ${heat.offMap === 1 ? "has" : "have"} no address on the island and ${heat.offMap === 1 ? "is" : "are"} left off.`
      : "";
  const hot = heat.hottest?.names[0];
  return `${hot ? `Busiest: ${hot}.` : ""}${missed}`.trim();
}
