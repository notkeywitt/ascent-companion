"use client";

import { useEffect, useId, useState } from "react";

import { LOPEZ_COAST, MAP_H, MAP_W } from "@/lib/lopezMap";

export interface HeatSpot {
  id: string;
  name: string;
  /** Map units. */
  x: number;
  y: number;
  /** Hours logged in the last 30 days: sets the bubble's size. */
  hours: number;
  /** Bills in the last 30 days, in dollars: sets the bubble's colour. */
  spend: number;
}

/** A tight margin around the island, in map units. */
const PAD = 20;
const VB_W = MAP_W + PAD * 2;
const VB_H = MAP_H + PAD * 2;
/** Bubble sizes in map units: area grows with hours. */
const MIN_R = 7;
const MAX_R = 32;
/** Smallest tap target, in map units. */
const HIT_R = 18;

type Rgb = [number, number, number];

/** Low, middle and high ends of the bills colour ramp, from the active theme. */
interface Ramp {
  low: Rgb;
  mid: Rgb;
  high: Rgb;
}

const readRgb = (style: CSSStyleDeclaration, name: string, fallback: Rgb): Rgb => {
  const p = style.getPropertyValue(name).trim().split(/[\s,/]+/).map(Number);
  return p.length >= 3 && p.slice(0, 3).every(Number.isFinite) ? [p[0], p[1], p[2]] : fallback;
};

/** The ramp in the colours of the skin and light/dark mode on screen now. Null until the browser has it. */
function useRamp(): Ramp | null {
  const [ramp, setRamp] = useState<Ramp | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => {
      const s = getComputedStyle(root);
      setRamp({
        low: readRgb(s, "--line-strong", [160, 160, 150]),
        mid: readRgb(s, "--accent", [207, 152, 3]),
        high: readRgb(s, "--warn", [180, 83, 9]),
      });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true });
    return () => mo.disconnect();
  }, []);
  return ramp;
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: Rgb) => `rgb(${Math.round(c[0])} ${Math.round(c[1])} ${Math.round(c[2])})`;

/** 0 to 1 along the ramp: neutral, then the accent, then the warm highlight. */
const colorAt = (ramp: Ramp, t: number): Rgb => (t < 0.5 ? mix(ramp.low, ramp.mid, t * 2) : mix(ramp.mid, ramp.high, (t - 0.5) * 2));

const rampGradient = (ramp: Ramp) => `linear-gradient(to right, ${css(ramp.low)}, ${css(ramp.mid)}, ${css(ramp.high)})`;

/**
 * The island with one soft bubble per busy job. Bigger means more hours in the
 * last 30 days; the colour runs from grey to gold to deep amber as the bills
 * go up. Tap a bubble to pick that job.
 */
export function IslandBubbleMap({
  spots,
  money,
  selectedId,
  onSelect,
}: {
  spots: HeatSpot[];
  /** May the viewer see dollars? Without, every bubble is the low colour and the legend drops the bills bar. */
  money: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const ramp = useRamp();
  const uid = useId().replace(/:/g, "");
  const maxHours = Math.max(0, ...spots.map((s) => s.hours));
  const maxSpend = money ? Math.max(0, ...spots.map((s) => s.spend)) : 0;
  const radius = (hours: number) => MIN_R + (MAX_R - MIN_R) * Math.sqrt(maxHours > 0 ? Math.min(1, hours / maxHours) : 0);
  const billRatio = (spend: number) => (maxSpend > 0 ? Math.sqrt(Math.min(1, Math.max(0, spend / maxSpend))) : 0);
  // Biggest first, so smaller bubbles sit on top and stay tappable.
  const ordered = [...spots].sort((a, b) => b.hours - a.hours);

  return (
    <div className="relative mx-auto w-full" style={{ aspectRatio: `${VB_W} / ${VB_H}`, maxWidth: `calc(60svh * ${VB_W / VB_H})` }}>
      <svg
        viewBox={`${-PAD} ${-PAD} ${VB_W} ${VB_H}`}
        className="absolute inset-0 h-full w-full"
        role="group"
        aria-label="Map of Lopez Island. Each bubble is a job: bigger means more hours logged, warmer colour means more bills, over the last 30 days"
      >
        <path d={LOPEZ_COAST} className="fill-[rgb(var(--map-land))] stroke-line" strokeWidth={1.5} strokeLinejoin="round" />
        {ramp &&
          ordered.map((s, i) => {
            const on = s.id === selectedId;
            const r = radius(s.hours);
            const color = css(colorAt(ramp, billRatio(s.spend)));
            const gid = `${uid}-g${i}`;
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
                <defs>
                  <radialGradient id={gid}>
                    <stop offset="0%" stopColor={color} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={color} stopOpacity={0} />
                  </radialGradient>
                </defs>
                <circle r={r * 1.45} fill={`url(#${gid})`} className="pointer-events-none" />
                <circle
                  r={r}
                  fill={color}
                  stroke={color}
                  strokeOpacity={0.85}
                  strokeWidth={on ? 2 : 1.5}
                  className="transition-all duration-200 [fill-opacity:0.2] dark:[fill-opacity:0.24]"
                />
                <circle
                  r={r + 4}
                  fill="none"
                  strokeWidth={1.5}
                  className={`stroke-neutral-900 transition-all duration-200 dark:stroke-neutral-100 ${on ? "opacity-100" : "opacity-0"}`}
                />
                {on && <circle r={2.5} className="fill-neutral-900 dark:fill-neutral-100" />}
                <circle r={Math.max(r, HIT_R)} fill="transparent" />
              </g>
            );
          })}
      </svg>
      <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-pill border border-line bg-ink-raised/90 px-2.5 py-1 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
        Size: hrs
        {money && (
          <>
            <span aria-hidden className="text-line-strong">·</span>
            Bills:
            <span aria-hidden className="h-2 w-14 rounded-pill" style={{ background: ramp ? rampGradient(ramp) : undefined }} />
          </>
        )}
      </span>
    </div>
  );
}
