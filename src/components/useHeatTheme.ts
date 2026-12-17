"use client";

import { useEffect, useState } from "react";

import { buildLut, lutGradient, type HeatColors } from "@/lib/heatField";

export interface HeatTheme {
  lut: Uint8ClampedArray;
  /** Dark mode is on. */
  dark: boolean;
  /** CSS for the legend bar: the same ramp the map is painted with. */
  gradient: string;
}

const rgb = (style: CSSStyleDeclaration, name: string, fallback: [number, number, number]): [number, number, number] => {
  const p = style.getPropertyValue(name).trim().split(/[\s,/]+/).map(Number);
  return p.length >= 3 && p.slice(0, 3).every(Number.isFinite) ? [p[0], p[1], p[2]] : fallback;
};

/**
 * The heat ramp in the colours of the skin and light/dark mode on screen now,
 * read from the theme's own variables. It is rebuilt whenever the page's
 * theme changes. Null until the browser has it (the server never draws it).
 */
export function useHeatTheme(): HeatTheme | null {
  const [theme, setTheme] = useState<HeatTheme | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => {
      const s = getComputedStyle(root);
      const colors: HeatColors = {
        ok: rgb(s, "--ok", [4, 120, 87]),
        warn: rgb(s, "--warn", [180, 83, 9]),
        dark: root.classList.contains("dark"),
      };
      const lut = buildLut(colors);
      setTheme({ lut, dark: colors.dark, gradient: lutGradient(lut) });
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true });
    return () => mo.disconnect();
  }, []);
  return theme;
}
