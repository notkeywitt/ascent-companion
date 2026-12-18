"use client";

import { useEffect, useMemo, useRef } from "react";

import { densityField, FIELD_H, FIELD_W, HEAT_H, HEAT_PAD, HEAT_W } from "@/lib/heatField";
import { LOPEZ_COAST, MAP_H, MAP_W } from "@/lib/lopezMap";
import type { HeatTheme } from "@/components/useHeatTheme";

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

const PAD = HEAT_PAD;
const VB_W = HEAT_W;
const VB_H = HEAT_H;
/** Painted size in pixels, in the map's proportions. */
const CW = 640;
const CH = Math.round((CW * VB_H) / VB_W);

/**
 * The island with its busy jobs warmed into one continuous heat layer: a soft
 * field is built from every job, painted through the theme's colour ramp, and
 * softened, so the glow floats over the land and feathers out past the shore. Dots mark the
 * busiest jobs (tap one to pick it) and Shop / Office has its own square.
 */
export function IslandHeatCanvas({
  spots,
  theme,
  selectedId,
  onSelect,
  markedIds,
}: {
  spots: HeatSpot[];
  theme: HeatTheme | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The jobs that get an anchor dot, busiest first. */
  markedIds: string[];
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const field = useMemo(() => densityField(spots.map((s) => ({ x: s.x, y: s.y, score: s.score }))), [spots]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !theme) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { lut } = theme;
    const off = document.createElement("canvas");
    off.width = FIELD_W;
    off.height = FIELD_H;
    const octx = off.getContext("2d");
    if (!octx) return;
    const img = octx.createImageData(FIELD_W, FIELD_H);
    for (let p = 0; p < field.length; p++) {
      const t = field[p];
      const k = Math.round(t * 255) * 4;
      img.data.set([lut[k], lut[k + 1], lut[k + 2], lut[k + 3]], p * 4);
    }
    octx.putImageData(img, 0, 0);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, CW, CH);
    const s = CW / VB_W;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // One soft, velvety layer over the island and its margin, not clipped to the
    // shoreline: the glow feathers out past it and fades to nothing at the edge.
    ctx.filter = "blur(8px)";
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(off, 0, 0, VB_W, VB_H);
  }, [field, theme]);

  const byId = new Map(spots.map((s) => [s.id, s]));
  const marked = markedIds.map((id) => byId.get(id)).filter((s): s is HeatSpot => !!s);
  const shop = spots.find((s) => s.internal);
  // Draw the busiest last so its dot is never covered.
  const dots = marked.filter((s) => !s.internal).reverse();

  return (
    <div className="relative mx-auto w-full" style={{ aspectRatio: `${VB_W} / ${VB_H}`, maxWidth: `calc(60svh * ${VB_W / VB_H})` }}>
      <svg viewBox={`${-PAD} ${-PAD} ${VB_W} ${VB_H}`} className="absolute inset-0 h-full w-full" aria-hidden>
        <path d={LOPEZ_COAST} className="fill-[rgb(var(--map-land))]" />
        <path d={LOPEZ_COAST} className="fill-ink-overlay opacity-0 dark:opacity-60" />
        <path d={LOPEZ_COAST} fill="none" className="stroke-line" strokeWidth={2} strokeLinejoin="round" />
      </svg>
      <canvas ref={ref} width={CW} height={CH} className="absolute inset-0 h-full w-full" aria-hidden />
      <svg
        viewBox={`${-PAD} ${-PAD} ${VB_W} ${VB_H}`}
        className="absolute inset-0 h-full w-full"
        role="group"
        aria-label="Map of Lopez Island, warmer where more time was logged or more money was spent in the last 30 days"
      >
        <path d={LOPEZ_COAST} fill="none" className="stroke-line-strong opacity-70 dark:stroke-line dark:opacity-45" strokeWidth={1.5} strokeLinejoin="round" />
        {shop && (
          <g transform={`translate(${shop.x},${shop.y})`} className="cursor-pointer" onClick={() => onSelect(shop.id)}>
            <title>{shop.name}</title>
            <circle r={40} fill="transparent" />
            {selectedId === shop.id && <circle r={18} fill="none" className="stroke-neutral-900 dark:stroke-neutral-100" strokeWidth={2.5} />}
            <rect x={-8} y={-8} width={16} height={16} transform="rotate(45)" className="fill-[rgb(var(--map-land))] stroke-neutral-900 dark:stroke-neutral-100" strokeWidth={3} />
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
        {dots.map((s) => {
          const on = s.id === selectedId;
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
              <circle r={40} fill="transparent" />
              {on && <circle r={16} fill="none" className="stroke-neutral-900 dark:stroke-neutral-100" strokeWidth={2.5} />}
              <circle r={7} className="fill-neutral-900 stroke-[rgb(var(--map-land))] dark:fill-neutral-100" strokeWidth={2.5} />
            </g>
          );
        })}
      </svg>
      <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-pill border border-line bg-white/90 px-2.5 dark:bg-ink-raised/90 py-1 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
        Low
        <span aria-hidden className="h-2 w-20 rounded-pill" style={{ background: theme ? theme.gradient : undefined }} />
        High
      </span>
    </div>
  );
}
