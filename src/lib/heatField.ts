/**
 * The island heat map's smooth picture, as maths: a soft intensity field built
 * from a handful of busy jobs, and the colour ramp it is painted through. Pure,
 * so it is tested without a browser. The drawing is
 * src/components/IslandHeatCanvas.tsx.
 */
import { MAP_H, MAP_W } from "@/lib/lopezMap";

/** The field's size in cells, in the map's own proportions (the island plus its margin). */
export const FIELD_W = 240;
export const FIELD_H = 350;

/** Margin around the island the glow may spread into, so its tail is never cut off. */
export const HEAT_PAD = Math.round(MAP_W * 0.16);
export const HEAT_W = MAP_W + HEAT_PAD * 2;
export const HEAT_H = MAP_H + HEAT_PAD * 2;

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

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
 * plume. The grid covers the island plus its margin. The sum is eased so overlapping clouds fuse instead of clipping flat.
 */
export function densityField(nodes: HeatNode[]): Float32Array {
  const out = new Float32Array(FIELD_W * FIELD_H);
  const live = nodes.filter((n) => n.score > 0);
  if (!live.length) return out;
  const norm = 1 - Math.exp(-1.6);
  for (let j = 0; j < FIELD_H; j++) {
    const my = -HEAT_PAD + ((j + 0.5) / FIELD_H) * HEAT_H;
    const fy = smooth(Math.min(j + 0.5, FIELD_H - j - 0.5) / (FIELD_H * 0.1));
    for (let i = 0; i < FIELD_W; i++) {
      const mx = -HEAT_PAD + ((i + 0.5) / FIELD_W) * HEAT_W;
      const fx = smooth(Math.min(i + 0.5, FIELD_W - i - 0.5) / (FIELD_W * 0.1));
      const wobble = 0.65 * noise(mx / 90, my / 90) + 0.35 * noise(mx / 40 + 17, my / 40 + 9);
      const warp = 1 + 0.12 * (2 * wobble - 1);
      let f = 0;
      for (const n of live) {
        const d = Math.hypot(mx - n.x, my - n.y) / warp;
        const sigma = reachOf(n.score);
        f += Math.sqrt(n.score) * Math.exp(-(d * d) / (2 * sigma * sigma));
      }
      // The edge mask brings the glow to nothing before the picture ends.
      out[j * FIELD_W + i] = Math.min(1, (1 - Math.exp(-1.6 * f)) / norm) * fx * fy;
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
/** Brightens a text-strength colour into a glowing one. */
const lift = (c: Rgb, amount: number): Rgb => mix(c, WHITE, amount);

/**
 * 256 colours as red, green, blue, alpha (1024 numbers): clear below 5%, then
 * a fresh teal, a bright emerald, a warm amber and a luminous gold core. The
 * theme's green and amber are made for reading text on, so they are lifted
 * toward white to become glow colours. No red anywhere, and each step is
 * stronger than the last so there are no rings.
 */
export function buildLut(c: HeatColors): Uint8ClampedArray {
  const d = c.dark;
  const teal = coolShift(lift(c.ok, d ? 0.12 : 0.28));
  const emerald = lift(c.ok, d ? 0.18 : 0.34);
  const amber = lift(c.warn, d ? 0.22 : 0.38);
  const gold = mix(amber, WHITE, d ? 0.35 : 0.45);
  const stops: [number, Rgb, number][] = [
    [0, teal, 0],
    [0.05, teal, 0],
    [0.22, teal, d ? 0.26 : 0.3],
    [0.5, emerald, d ? 0.5 : 0.52],
    [0.78, amber, d ? 0.78 : 0.76],
    [1, gold, d ? 0.92 : 0.88],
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

/** A left-to-right CSS gradient in the ramp's colours (the legend bar), drawn solid so it reads clearly. */
export function lutGradient(lut: Uint8ClampedArray, steps = 12): string {
  const stops = Array.from({ length: steps + 1 }, (_, s) => {
    const i = Math.round((s / steps) * 255) * 4;
    return `rgb(${Math.round(lut[i])},${Math.round(lut[i + 1])},${Math.round(lut[i + 2])}) ${Math.round((s / steps) * 100)}%`;
  });
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}
