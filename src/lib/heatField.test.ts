import { describe, expect, it } from "vitest";
import { buildLut, densityField, FIELD_H, FIELD_W, HEAT_H, HEAT_PAD, HEAT_W, lutGradient } from "@/lib/heatField";

const colors = { ok: [4, 120, 87] as [number, number, number], warn: [180, 83, 9] as [number, number, number], dark: false };

describe("densityField", () => {
  it("is empty with nothing busy, and the same every time", () => {
    expect(Math.max(...densityField([]))).toBe(0);
    const nodes = [{ x: 200, y: 500, score: 1 }, { x: 260, y: 560, score: 0.5 }];
    expect(densityField(nodes)).toEqual(densityField(nodes));
  });

  it("peaks near the busiest job and fades to nothing far away", () => {
    const f = densityField([{ x: 300, y: 500, score: 1 }]);
    const at = (x: number, y: number) => f[Math.floor(((y + HEAT_PAD) / HEAT_H) * FIELD_H) * FIELD_W + Math.floor(((x + HEAT_PAD) / HEAT_W) * FIELD_W)];
    expect(at(300, 500)).toBeGreaterThan(0.7);
    expect(at(300, 50)).toBeLessThan(0.01);
    expect(Math.max(...f)).toBeLessThanOrEqual(1);
  });

  it("is nothing at the picture's edge, even for a job on the shore", () => {
    const f = densityField([{ x: 0, y: 0, score: 1 }, { x: 623, y: 1000, score: 1 }]);
    for (let i = 0; i < FIELD_W; i++) {
      expect(f[i]).toBeLessThan(0.02);
      expect(f[(FIELD_H - 1) * FIELD_W + i]).toBeLessThan(0.02);
    }
    for (let j = 0; j < FIELD_H; j++) expect(f[j * FIELD_W]).toBeLessThan(0.02);
  });

  it("joins two close jobs into one ridge warmer between them than a lone job would be", () => {
    const one = densityField([{ x: 200, y: 500, score: 0.6 }]);
    const two = densityField([{ x: 200, y: 500, score: 0.6 }, { x: 280, y: 500, score: 0.6 }]);
    const mid = Math.floor(((500 + HEAT_PAD) / HEAT_H) * FIELD_H) * FIELD_W + Math.floor(((240 + HEAT_PAD) / HEAT_W) * FIELD_W);
    expect(two[mid]).toBeGreaterThan(one[mid]);
  });
});

describe("buildLut", () => {
  const lut = buildLut(colors);
  it("is clear at the bottom, strongest at the top, and never gets fainter going up", () => {
    expect(lut.length).toBe(1024);
    expect(lut[3]).toBe(0);
    expect(lut[255 * 4 + 3]).toBe(Math.round(0.84 * 255));
    for (let i = 1; i < 256; i++) expect(lut[i * 4 + 3]).toBeGreaterThanOrEqual(lut[(i - 1) * 4 + 3]);
  });
  it("is teal then green below the amber stage: red is never the strongest colour", () => {
    for (let n = 0; n < 150; n++) expect(lut[n * 4]).toBeLessThan(Math.max(lut[n * 4 + 1], lut[n * 4 + 2]));
  });
  it("makes a legend gradient from the same ramp", () => {
    expect(lutGradient(lut)).toMatch(/^linear-gradient\(90deg, rgb\(.*\) 100%\)$/);
  });
});
