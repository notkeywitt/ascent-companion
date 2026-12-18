"use client";

import { LOPEZ_COAST, MAP_H, MAP_W } from "@/lib/lopezMap";

export interface HeatSpot {
  id: string;
  name: string;
  /** Map units. */
  x: number;
  y: number;
  /** 0 to 1 against the busiest job. */
  score: number;
  /** Ascent's own Shop / Office, drawn with its own marker. */
  internal?: boolean;
}

/** A tight margin around the island, in map units. */
const PAD = 20;
const VB_W = MAP_W + PAD * 2;
const VB_H = MAP_H + PAD * 2;
/** Bubble sizes in map units: area grows with how busy the job was. */
const MIN_R = 8;
const MAX_R = 34;
/** Smallest tap target, in map units. */
const HIT_R = 18;

const radius = (score: number) => MIN_R + (MAX_R - MIN_R) * Math.sqrt(Math.min(1, Math.max(0, score)));

/**
 * The island with one soft bubble per busy job: the bigger the bubble, the
 * more time and money went in over the last 30 days. Tap a bubble to pick
 * that job. Shop / Office keeps its own diamond so internal work reads apart
 * from client jobs.
 */
export function IslandBubbleMap({
  spots,
  selectedId,
  onSelect,
}: {
  spots: HeatSpot[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  // Biggest first, so smaller bubbles sit on top and stay tappable.
  const ordered = [...spots].sort((a, b) => b.score - a.score);
  const shop = spots.find((s) => s.internal);

  return (
    <div className="relative mx-auto w-full" style={{ aspectRatio: `${VB_W} / ${VB_H}`, maxWidth: `calc(60svh * ${VB_W / VB_H})` }}>
      <svg
        viewBox={`${-PAD} ${-PAD} ${VB_W} ${VB_H}`}
        overflow="visible"
        className="absolute inset-0 h-full w-full"
        role="group"
        aria-label="Map of Lopez Island. Each bubble is a job; bigger means more time logged or money spent in the last 30 days"
      >
        <defs>
          <radialGradient id="bubble-glow-accent">
            <stop offset="0%" style={{ stopColor: "rgb(var(--accent))", stopOpacity: 0.45 }} />
            <stop offset="60%" style={{ stopColor: "rgb(var(--accent))", stopOpacity: 0.18 }} />
            <stop offset="100%" style={{ stopColor: "rgb(var(--accent))", stopOpacity: 0 }} />
          </radialGradient>
          <radialGradient id="bubble-glow-warn">
            <stop offset="0%" style={{ stopColor: "rgb(var(--warn))", stopOpacity: 0.55 }} />
            <stop offset="60%" style={{ stopColor: "rgb(var(--warn))", stopOpacity: 0.22 }} />
            <stop offset="100%" style={{ stopColor: "rgb(var(--warn))", stopOpacity: 0 }} />
          </radialGradient>
        </defs>
        <path
          d={LOPEZ_COAST}
          className="fill-[rgb(var(--map-land))] stroke-line"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        {ordered.map((s) => {
          const on = s.id === selectedId;
          const r = radius(s.score);
          const tone = on ? "warn" : "accent";
          return (
            <g
              key={s.id}
              transform={`translate(${s.x},${s.y})`}
              role="button"
              tabIndex={0}
              aria-label={`${s.name}${on ? " (selected)" : ""}`}
              aria-pressed={on}
              className="cursor-pointer outline-none"
              onClick={() => onSelect(s.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onSelect(s.id))}
            >
              <title>{s.name}</title>
              <circle r={r * 1.45} fill={`url(#bubble-glow-${tone})`} className="pointer-events-none" />
              <circle
                r={r}
                className={`transition-all duration-200 ${
                  on
                    ? "fill-warn stroke-warn [fill-opacity:0.24] [stroke-opacity:0.95] [stroke-width:2] dark:[fill-opacity:0.28]"
                    : "fill-accent stroke-accent [fill-opacity:0.18] [stroke-opacity:0.75] [stroke-width:1.5] dark:[fill-opacity:0.22]"
                }`}
              />
              <circle
                r={r + 4}
                fill="none"
                className={`stroke-warn transition-all duration-200 [stroke-width:1.5] ${on ? "[stroke-opacity:0.5]" : "[stroke-opacity:0]"}`}
              />
              {!s.internal && (
                <circle r={on ? 3.5 : 2.5} className={`transition-all duration-200 ${on ? "fill-warn" : "fill-accent"}`} />
              )}
              <circle r={Math.max(r, HIT_R)} fill="transparent" />
            </g>
          );
        })}
        {shop && (
          <g
            transform={`translate(${shop.x},${shop.y})`}
            className="pointer-events-none"
          >
            <rect
              x={-8}
              y={-8}
              width={16}
              height={16}
              transform="rotate(45)"
              className="fill-[rgb(var(--map-land))] stroke-neutral-900 dark:stroke-neutral-100"
              strokeWidth={3}
            />
            <text
              x={shop.x < MAP_W / 2 ? 16 : -16}
              textAnchor={shop.x < MAP_W / 2 ? "start" : "end"}
              dy="0.35em"
              fontSize={22}
              fontWeight={600}
              strokeWidth={5}
              strokeLinejoin="round"
              className="fill-neutral-900 stroke-[rgb(var(--map-land))] dark:fill-neutral-100"
              style={{ paintOrder: "stroke" }}
            >
              Shop / Office
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
