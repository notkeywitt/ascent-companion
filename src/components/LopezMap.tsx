"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
  LOPEZ_COAST,
  LOPEZ_ROADS_MAJOR,
  LOPEZ_ROADS_MINOR,
  MAP_H,
  MAP_W,
  PHASE_COLORS,
  phaseColor,
  placeJobs,
  project,
  type MapJob,
} from "@/lib/lopezMap";
import { roadPath } from "@/lib/lopezRoute";
import { LOPEZ_TOPO_INDEX, LOPEZ_TOPO_MINOR } from "@/lib/lopezTopo";

/**
 * A point drawn over the dots: the trip's start and end, and where the person
 * is now. Start and end get a ring and a short label; "here" is a blue dot.
 */
export interface MapMark {
  kind: "start" | "end" | "here";
  lat: number;
  lng: number;
  /** The hover text — the place's name or address. */
  title?: string;
}

/** A logged trip drawn as a quiet road line: start, then any stop, then end. */
export interface MapTrip {
  points: { lat: number; lng: number }[];
}

/** What a tap on the map hit: a dot (one or more jobs/places), or a trip end. */
export interface MapPick {
  kind: "place" | "start" | "end";
  lat: number;
  lng: number;
  /** For a dot: the ids of the jobs/places at that spot. */
  ids: string[];
  /** For a dot: their names. For a trip end: its text, if any. */
  names: string[];
}

const MARK_COLOR: Record<MapMark["kind"], string> = {
  start: "var(--viz-4)",
  end: "var(--viz-8)",
  here: "var(--viz-1)",
};

/**
 * A flat map of Lopez Island with each job as a dot, coloured by its Phase.
 * Jobs at one address share one dot. The selected job gets a light ring.
 *
 * Self-contained: pass the jobs (`/api/jobs?withPhase=1` returns this shape)
 * and the selection; the map draws nothing else. Clicking a dot calls
 * `onSelect` with the first job at that place.
 */
export function LopezMap({
  jobs,
  selectedId,
  onSelect,
  className = "",
  legend = true,
  pad = 30,
  color,
  label = "Map of Lopez Island with job locations",
  focusId = null,
  zoom = 3,
  marks = [],
  trips = [],
  topo = true,
  glow = true,
  onPick,
}: {
  /** Makes every dot and the trip's start and end tappable (with a thumb-sized
   *  hit area). Gets what was tapped; the caller draws the card. */
  onPick?: (pick: MapPick) => void;
  /** Elevation contours every 50 ft, all one light weight. On by default; pass false to hide. */
  topo?: boolean;
  /** A soft light behind the island, to lift it off the page. On by default. */
  glow?: boolean;
  /** Logged trips, each drawn along the roads under the dots. A road driven
   *  more often draws thicker. */
  trips?: MapTrip[];
  /** Start, end and "you are here", drawn on top of the job dots. */
  marks?: MapMark[];
  /** The job to zoom in on, centred (the Jobs page's picked job). The dots,
   *  rings and roads keep their size on screen; only the island grows. */
  focusId?: string | null;
  /** How far `focusId` zooms in: 3 is three times the size (owner, 2026-11-02). */
  zoom?: number;
  /** One colour for every dot, in place of the phase colours. */
  color?: string;
  label?: string;
  /** Room around the island, in map units. The Jobs page draws it tighter. */
  pad?: number;
  jobs: MapJob[];
  selectedId?: string | null;
  onSelect?: (jobId: string) => void;
  className?: string;
  /** The phase swatches under the map. The © OpenStreetMap credit prints either
   *  way — the coastline is ODbL data and the licence asks for it. */
  legend?: boolean;
}) {
  const { places, offMap } = useMemo(() => placeJobs(jobs), [jobs]);
  const selected = places.find((p) => p.jobs.some((j) => j.id === selectedId));
  const focus = places.find((p) => p.jobs.some((j) => j.id === focusId));

  // The view: its centre and zoom, eased over 400ms when the focus changes.
  const home = { x: MAP_W / 2, y: MAP_H / 2, k: 1 };
  const target = focus ? { x: focus.x, y: focus.y, k: zoom } : home;
  const [view, setView] = useState(target);
  const from = useRef(view);
  from.current = view;
  useEffect(() => {
    const a = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 400);
      const e = 1 - (1 - t) ** 3;
      setView({ x: a.x + (target.x - a.x) * e, y: a.y + (target.y - a.y) * e, k: a.k + (target.k - a.k) * e });
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on the target, not on each frame
  }, [target.x, target.y, target.k]);
  const vw = (MAP_W + 2 * pad) / view.k;
  const vh = (MAP_H + 2 * pad) / view.k;
  // Lengths in map units that should hold their size on screen.
  const s = 1 / view.k;
  const uid = useId().replace(/:/g, "");

  // Start and end: the road line between them, highlighted.
  const startMark = marks.find((m) => m.kind === "start");
  const endMark = marks.find((m) => m.kind === "end");
  const a = startMark ? project(startMark.lat, startMark.lng) : null;
  const b = endMark ? project(endMark.lat, endMark.lng) : null;
  const route = useMemo(
    () => (a && b ? roadPath(a, b) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the points, not the objects
    [a?.x, a?.y, b?.x, b?.y],
  );
  const routeD = route ? "M" + route.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L") : "";

  // Logged trips: one road line per leg; legs driven more than once share a
  // line that grows thicker with each trip.
  const tripKey = trips.map((t) => t.points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join(">")).join("|");
  const tripLines = useMemo(() => {
    const legs = new Map<string, { d: string; n: number; ends: { x: number; y: number }[] }>();
    for (const t of trips) {
      const pts = t.points.map((p) => project(p.lat, p.lng)).filter((p): p is { x: number; y: number } => !!p);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [p, q] = [pts[i], pts[i + 1]];
        if (Math.hypot(p.x - q.x, p.y - q.y) < 1) continue;
        // One key either way round, so there-and-back is one line.
        const k = [p, q].map((v) => `${v.x.toFixed(0)},${v.y.toFixed(0)}`).sort().join("-");
        const leg = legs.get(k);
        if (leg) {
          leg.n++;
          continue;
        }
        const path = roadPath(p, q);
        legs.set(k, { d: "M" + path.map((v) => `${v.x.toFixed(1)} ${v.y.toFixed(1)}`).join("L"), n: 1, ends: [p, q] });
      }
    }
    return [...legs.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the points, not the objects
  }, [tripKey]);

  const pickPlace = (js: MapJob[]) =>
    onPick?.({ kind: "place", lat: js[0].lat as number, lng: js[0].lng as number, ids: js.map((j) => j.id), names: js.map((j) => j.name) });
  const pickEnd = (m: MapMark) =>
    onPick?.({ kind: m.kind as "start" | "end", lat: m.lat, lng: m.lng, ids: [], names: m.title ? [m.title] : [] });

  const shownPhases = PHASE_COLORS.filter(
    (p, i) =>
      PHASE_COLORS.findIndex((q) => q.color === p.color) === i &&
      places.some((pl) => phaseColor(pl.phase) === p.color),
  );

  return (
    <figure className={`flex flex-col gap-2 ${className}`}>
      <svg
        viewBox={`${view.x - vw / 2} ${view.y - vh / 2} ${vw} ${vh}`}
        className="h-auto w-full"
        role="img"
        aria-label={label}
      >
        <defs>
          <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={18 * s} />
          </filter>
        </defs>
        {glow && (
          <path
            d={LOPEZ_COAST}
            filter={`url(#glow-${uid})`}
            className="fill-neutral-900/25 dark:fill-amber-100/20"
            aria-hidden
          />
        )}
        <path
          d={LOPEZ_COAST}
          className="fill-[rgb(var(--map-land))] stroke-line-strong"
          strokeWidth={2 * s}
          strokeLinejoin="round"
        />
        {/* Roads one step off the island's fill: there to orient, not to read. */}
        <g
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="stroke-[rgb(var(--map-road))]"
          aria-hidden
        >
          <path d={LOPEZ_ROADS_MINOR} strokeWidth={1.25 * s} />
          <path d={LOPEZ_ROADS_MAJOR} strokeWidth={2.5 * s} />
        </g>
        {/* Topo lines over the roads but quieter: shape, not detail. */}
        {topo && (
          <g fill="none" strokeLinejoin="round" className="stroke-amber-800/25 dark:stroke-amber-200/20" aria-hidden>
            <path d={LOPEZ_TOPO_MINOR} strokeWidth={0.8 * s} />
            <path d={LOPEZ_TOPO_INDEX} strokeWidth={0.8 * s} />
          </g>
        )}
        {tripLines.length > 0 && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden>
            {tripLines.map((l) => (
              <path
                key={l.d}
                d={l.d}
                className="stroke-[rgb(var(--accent))]"
                strokeWidth={Math.min(3 + l.n, 9) * s}
                opacity={0.6}
              />
            ))}
            {tripLines.flatMap((l) =>
              l.ends.map((e) => (
                <circle key={`${l.d}-${e.x}-${e.y}`} cx={e.x} cy={e.y} r={5 * s} className="fill-[rgb(var(--accent))]" />
              )),
            )}
          </g>
        )}
        {routeD && (
          <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" aria-hidden>
            <path d={routeD} className="stroke-[rgb(var(--accent))]" strokeWidth={4 * s} opacity={0.85} />
          </g>
        )}
        {selected && (
          <circle
            cx={selected.x}
            cy={selected.y}
            r={26 * s}
            className="fill-neutral-900/10 stroke-neutral-900/40 dark:fill-white/15 dark:stroke-white/50"
            strokeWidth={2 * s}
          />
        )}
        {places.map((p) => {
          const counted = p.jobs.some((j) => j.count != null);
          const n = p.jobs.reduce((sum, j) => sum + (j.count ?? 0), 0);
          const title = p.jobs
            .map((j) => `${j.name}${j.phase ? ` — ${j.phase}` : ""}${j.count != null ? ` — ${j.count}` : ""}`)
            .join("\n");
          return (
            <g key={p.key}>
              <circle
                cx={p.x}
                cy={p.y}
                r={(counted ? 17 : 11) * s}
                fill={color ?? phaseColor(p.phase)}
                className={`stroke-white dark:stroke-ink-raised ${onSelect ? "cursor-pointer" : ""}`}
                strokeWidth={3 * s}
                tabIndex={onSelect ? 0 : undefined}
                role={onSelect ? "button" : undefined}
                aria-label={p.jobs.map((j) => j.name).join(", ")}
                onClick={() => onSelect?.(p.jobs[0].id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect?.(p.jobs[0].id);
                  }
                }}
              >
                <title>{title}</title>
              </circle>
              {onPick && (
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={26 * s}
                  fill="transparent"
                  className="cursor-pointer"
                  tabIndex={0}
                  role="button"
                  aria-label={p.jobs.map((j) => j.name).join(", ")}
                  onClick={(e) => {
                    e.stopPropagation();
                    pickPlace(p.jobs);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pickPlace(p.jobs);
                    }
                  }}
                />
              )}
              {counted && (
                <text
                  x={p.x}
                  y={p.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={16 * s}
                  fontWeight={600}
                  fill="white"
                  pointerEvents="none"
                  aria-hidden
                >
                  {n}
                </text>
              )}
            </g>
          );
        })}
        {marks.map((m) => {
          const pt = project(m.lat, m.lng);
          if (!pt) return null;
          if (m.kind === "here") {
            return (
              <g key="here" pointerEvents="none">
                <circle cx={pt.x} cy={pt.y} r={22 * s} fill={MARK_COLOR.here} opacity={0.2} />
                <circle cx={pt.x} cy={pt.y} r={12 * s} fill={MARK_COLOR.here} className="map-pulse" />
                <circle cx={pt.x} cy={pt.y} r={9 * s} fill={MARK_COLOR.here} className="stroke-white dark:stroke-ink-raised" strokeWidth={3 * s}>
                  <title>{m.title ?? "You are here"}</title>
                </circle>
              </g>
            );
          }
          const c = MARK_COLOR[m.kind];
          // The label sits on the side with room, so it never runs off the island's box.
          const left = pt.x > MAP_W * 0.65;
          return (
            <g key={m.kind}>
              <circle cx={pt.x} cy={pt.y} r={20 * s} fill={c} className="map-pulse" style={{ animationDelay: m.kind === "end" ? "1.2s" : undefined }} />
              <circle cx={pt.x} cy={pt.y} r={24 * s} fill="none" stroke={c} strokeWidth={5 * s} />
              <circle cx={pt.x} cy={pt.y} r={12 * s} fill={c} className="stroke-white dark:stroke-ink-raised" strokeWidth={3 * s}>
                <title>{m.title ?? (m.kind === "start" ? "Start" : "End")}</title>
              </circle>
              {onPick && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={28 * s}
                  fill="transparent"
                  className="cursor-pointer"
                  tabIndex={0}
                  role="button"
                  aria-label={m.title ?? (m.kind === "start" ? "Start" : "End")}
                  onClick={(e) => {
                    e.stopPropagation();
                    pickEnd(m);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pickEnd(m);
                    }
                  }}
                />
              )}
              <text
                x={left ? pt.x - 30 * s : pt.x + 30 * s}
                y={pt.y}
                textAnchor={left ? "end" : "start"}
                dominantBaseline="central"
                fontSize={22 * s}
                fontWeight={700}
                fill={c}
                className="stroke-white dark:stroke-ink-raised"
                strokeWidth={5 * s}
                paintOrder="stroke"
                pointerEvents="none"
                aria-hidden
              >
                {m.kind === "start" ? "Start" : "End"}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
        {legend && shownPhases.map((p) => (
          <span key={p.phase} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
            {p.phase}
          </span>
        ))}
        {legend && places.some((pl) => phaseColor(pl.phase) === "var(--viz-other)") && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: "var(--viz-other)" }} />
            Other
          </span>
        )}
        {legend && offMap > 0 && <span>{offMap} not on the map</span>}
        <span className="ml-auto">© OpenStreetMap</span>
      </figcaption>
    </figure>
  );
}
