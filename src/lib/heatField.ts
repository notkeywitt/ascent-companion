/**
 * The island heat map's smooth picture, as maths: a soft intensity field built
 * from a handful of busy jobs, and the colour ramp it is painted through. Pure,
 * so it is tested without a browser. The drawing is
 * src/components/IslandHeatCanvas.tsx.
 */
import { MAP_H, MAP_W } from "@/lib/lopezMap";

/** The field's size in cells, in the map's own proportions (623 x 1000). */
export const FIELD_W = 200;
export const FIELD_H = 321;

export interface HeatNode {
  /** Map units. */
  x: number;
  y: number;
  /** 0 to 1: how busy, against the busiest job. */
  score: number;
}

type Rgb = [number, number, number];

/** A repeatable 0-to-1 value for a lattice point (no randomness, so no flicker). */
function lattice(ix: number, iy: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise, 0 to 1. */
function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = lattice(ix, iy) + (lattice(ix + 1, iy) - lattice(ix, iy)) * u;
  const b = lattice(ix, iy + 1) + (lattice(ix + 1, iy + 1) - lattice(ix, iy + 1)) * u;
  return a + (b - a) * v;
}

/**
 * How far each job's warmth reaches: 14% to 22% of the island's width, more for
 * a busier job, so neighbours overlap into one connected ridge.
 */
export function reachOf(score: number): number {
  return MAP_W * (0.14 + 0.08 * Math.min(1, Math.max(0, score)));
}

/**
 * A FIELD_W x FIELD_H grid of 0-to-1 heat. Each job adds a soft round hill
 * weighted by the square root of its score; the distance to it is bent by a
 * slow, fixed wobble (about 18%) so even one job makes an uneven, natural
 * shape. The sum is eased so overlapping hills fuse instead of clipping flat.
 */
export function densityField(nodes: HeatNode[]): Float32Array {
  const out = new Float32Array(FIELD_W * FIELD_H);
  const live = nodes.filter((n) => n.score > 0);
  if (!live.length) return out;
  const norm = 1 - Math.exp(-1.6);
  for (let j = 0; j < FIELD_H; j++) {
    const my = ((j + 0.5) / FIELD_H) * MAP_H;
    for (let i = 0; i < FIELD_W; i++) {
      const mx = ((i + 0.5) / FIELD_W) * MAP_W;
      const wobble = 0.65 * noise(mx / 90, my / 90) + 0.35 * noise(mx / 40 + 17, my / 40 + 9);
      const warp = 1 + 0.18 * (2 * wobble - 1);
      let f = 0;
      for (const n of live) {
        const d = Math.hypot(mx - n.x, my - n.y) / warp;
        const u = 1 - d / reachOf(n.score);
        if (u <= 0) continue;
        f += Math.sqrt(n.score) * u * u * (3 - 2 * u);
      }
      out[j * FIELD_W + i] = Math.min(1, (1 - Math.exp(-1.6 * f)) / norm);
    }
  }
  return out;
}

/** The theme colours the ramp is built from, each as red, green, blue. */
export interface HeatColors {
  warn: Rgb;
  danger: Rgb;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as Rgb;

/**
 * 256 colours as red, green, blue, alpha (1024 numbers): clear below 8%, then
 * a faint amber glow, burnt orange, a deepened crimson, and a warm core that is
 * never flat white. The middle stops stay see-through so the heat glows out of
 * the island instead of sitting on it like paint.
 */
export function buildLut(c: HeatColors): Uint8ClampedArray {
  const burnt = mix(mix(c.warn, c.danger, 0.5), BLACK, 0.1);
  const crimson = mix(c.danger, BLACK, 0.18);
  const stops: [number, Rgb, number][] = [
    [0, c.warn, 0],
    [0.08, c.warn, 0],
    [0.25, c.warn, 0.3],
    [0.55, burnt, 0.6],
    [0.85, crimson, 0.82],
    [1, mix(c.warn, WHITE, 0.3), 0.92],
  ];
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 1;
    while (k < stops.length - 1 && t > stops[k][0]) k++;
    const [t0, c0, a0] = stops[k - 1];
    const [t1, c1, a1] = stops[k];
    const f = t1 === t0 ? 0 : Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    const rgb = mix(c0, c1, f);
    lut.set([rgb[0], rgb[1], rgb[2], (a0 + (a1 - a0) * f) * 255], i * 4);
  }
  return lut;
}

/** A left-to-right CSS gradient that matches the ramp exactly (the legend bar). */
export function lutGradient(lut: Uint8ClampedArray, steps = 12): string {
  const stops = Array.from({ length: steps + 1 }, (_, s) => {
    const i = Math.round((s / steps) * 255) * 4;
    return `rgba(${Math.round(lut[i])},${Math.round(lut[i + 1])},${Math.round(lut[i + 2])},${(lut[i + 3] / 255).toFixed(3)}) ${Math.round((s / steps) * 100)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}
