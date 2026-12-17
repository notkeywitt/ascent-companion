/**
 * The island heat map's smooth picture, as maths: a soft intensity field built
 * from a handful of busy jobs, and the colour ramp it is painted through. Pure,
 * so it is tested without a browser. The drawing is
 * src/components/IslandHeatCanvas.tsx.
 */
import { MAP_H, MAP_W } from "@/lib/lopezMap";

/** The field's size in cells, in the map's own proportions (623 x 1000). */
export const FIELD_W = 240;
export const FIELD_H = 385;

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
 * How wide each job's glow is (the Gaussian spread): 10% to 14% of the
 * island's width, a little wider for a busier job, so neighbours fuse into one
 * cloud.
 */
export function reachOf(score: number): number {
  return MAP_W * (0.1 + 0.04 * Math.min(1, Math.max(0, score)));
}

/**
 * A FIELD_W x FIELD_H grid of 0-to-1 heat. Each job adds a wide soft Gaussian
 * weighted by the square root of its score; the distance to it is bent by a
 * slow, fixed wobble (about 12%) so even one job makes an uneven, natural
 * plume. The sum is eased so overlapping clouds fuse instead of clipping flat.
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
      const warp = 1 + 0.12 * (2 * wobble - 1);
      let f = 0;
      for (const n of live) {
        const d = Math.hypot(mx - n.x, my - n.y) / warp;
        const sigma = reachOf(n.score);
        f += Math.sqrt(n.score) * Math.exp(-(d * d) / (2 * sigma * sigma));
      }
      out[j * FIELD_W + i] = Math.min(1, (1 - Math.exp(-1.6 * f)) / norm);
    }
  }
  return out;
}

/** The theme colours the ramp is built from, each as red, green, blue. */
export interface HeatColors {
  ok: Rgb;
  warn: Rgb;
  /** True in dark mode: the glow is a little stronger there. */
  dark: boolean;
}

const WHITE: Rgb = [255, 255, 255];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as Rgb;
/** Nudges a green toward teal: less red, a little more blue. */
const coolShift = (c: Rgb): Rgb => [c[0] * 0.6, c[1] * 0.96, Math.min(255, c[2] + (255 - c[2]) * 0.28)];

/**
 * 256 colours as red, green, blue, alpha (1024 numbers): clear below 6%, then
 * a muted teal, a calm seafoam green, a warm amber and a soft gold core. No red
 * anywhere, and each step is stronger than the last so there are no rings. The
 * glow stays see-through so it floats over the island instead of sitting on it.
 */
export function buildLut(c: HeatColors): Uint8ClampedArray {
  const a = c.dark ? [0.24, 0.48, 0.74, 0.9] : [0.18, 0.38, 0.62, 0.76];
  const stops: [number, Rgb, number][] = [
    [0, coolShift(c.ok), 0],
    [0.06, coolShift(c.ok), 0],
    [0.2, coolShift(c.ok), a[0]],
    [0.48, c.ok, a[1]],
    [0.78, c.warn, a[2]],
    [1, mix(c.warn, WHITE, 0.3), a[3]],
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
