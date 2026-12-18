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

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as Rgb;

/** Red, green, blue to hue (degrees), saturation and lightness (0–1). */
const toHsl = ([r, g, b]: Rgb): [number, number, number] => {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
};
/** Hue, saturation and lightness back to red, green, blue. */
const fromHsl = (h: number, s: number, l: number): Rgb => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};
/**
 * A theme colour turned into a glow colour: its hue nudged by `dh` degrees,
 * saturation pushed up to `s` and lightness set to `l`. It never mixes in
 * white, so the colour stays rich instead of going milky.
 */
const glow = (c: Rgb, dh: number, s: number, l: number): Rgb => {
  const [h, s0] = toHsl(c);
  return fromHsl((h + dh + 360) % 360, Math.max(s0, s), l);
};

/**
 * 256 colours as red, green, blue, alpha (1024 numbers): clear below 8%, then
 * a vibrant teal, a fresh emerald, a golden amber and a deep amber-gold core.
 * The theme's green and amber are re-saturated (never washed toward white),
 * and the core is the richest colour of all. No red anywhere, and each step
 * is stronger than the last so there are no rings.
 */
export function buildLut(c: HeatColors): Uint8ClampedArray {
  const d = c.dark;
  const teal = glow(c.ok, 12, 0.9, d ? 0.5 : 0.42);
  const emerald = glow(c.ok, 0, 0.9, d ? 0.46 : 0.38);
  const amber = glow(c.warn, 10, 0.92, d ? 0.54 : 0.48);
  const gold = glow(c.warn, 8, 1, d ? 0.5 : 0.42);
  const stops: [number, Rgb, number][] = [
    [0, teal, 0],
    [0.08, teal, 0],
    [0.28, teal, d ? 0.26 : 0.22],
    [0.55, emerald, d ? 0.48 : 0.42],
    [0.82, amber, d ? 0.76 : 0.68],
    [1, gold, d ? 0.9 : 0.84],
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
