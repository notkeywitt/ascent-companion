/**
 * Shop and office supplies — the pure half (no DB), safe in a client component.
 * The store is src/lib/supplies.ts; the routes are /api/supplies (shop) and
 * /api/office/supplies (office), both built by src/lib/suppliesApi.ts.
 */
import { orgDay } from "@/lib/orgTime";

export type SupplyArea = "shop" | "office";

export const AREA: Record<SupplyArea, { title: string; deliverTo: string; link: string }> = {
  shop: { title: "Shop supplies", deliverTo: "The shop", link: "/supplies" },
  office: { title: "Office supplies", deliverTo: "The office", link: "/office" },
};

export interface SupplyValues {
  name: string;
  unit: string;
  onHand: number;
  reorderAt: number;
  location: string;
}

export interface Supply extends SupplyValues {
  id: number;
  area: SupplyArea;
  /** ISO time a requisition was filed for it, or "". Cleared once restocked. */
  requestedAt: string;
  updatedAt: string;
  updatedBy: string;
}

export const EMPTY_SUPPLY: SupplyValues = { name: "", unit: "", onHand: 0, reorderAt: 0, location: "" };

const TEXT_MAX: Record<"name" | "unit" | "location", { label: string; max: number }> = {
  name: { label: "Name", max: 80 },
  unit: { label: "Unit", max: 20 },
  location: { label: "Where it's kept", max: 60 },
};

/** The most anyone keeps of one thing; guards a typo like 10000000. */
const QTY_MAX = 100_000;

/** A count to two decimals, or null when it is not a number from 0 to QTY_MAX. */
function cleanQty(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? "").trim() || "0");
  if (!Number.isFinite(n) || n < 0 || n > QTY_MAX) return null;
  return Math.round(n * 100) / 100;
}

/**
 * A supply from the browser, cleaned: known keys only, text trimmed and capped,
 * counts 0 or more. A new supply needs a name.
 */
export function cleanSupplyInput(
  input: unknown,
  isNew: boolean,
): { values: Partial<SupplyValues>; error?: string } {
  const values: Partial<SupplyValues> = {};
  if (!input || typeof input !== "object") return { values, error: "Send the supply as an object." };
  const src = input as Record<string, unknown>;
  for (const key of ["name", "unit", "location"] as const) {
    if (src[key] === undefined) continue;
    const v = String(src[key] ?? "").trim();
    if (v.length > TEXT_MAX[key].max) return { values, error: `${TEXT_MAX[key].label} is over ${TEXT_MAX[key].max} characters.` };
    values[key] = v;
  }
  for (const [key, label] of [
    ["onHand", "On hand"],
    ["reorderAt", "Reorder at"],
  ] as const) {
    if (src[key] === undefined) continue;
    const n = cleanQty(src[key]);
    if (n === null) return { values, error: `${label} must be a number from 0 to ${QTY_MAX.toLocaleString("en-US")}.` };
    values[key] = n;
  }
  if ((isNew || values.name !== undefined) && !values.name) return { values, error: "Give the supply a name." };
  return { values };
}

/** A +/- tap: a whole number of steps, at most 1,000 either way. */
export function cleanDelta(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n !== 0 && Math.abs(n) <= 1000 ? n : null;
}

/** Running low: a reorder level is set and the count is at or under it. */
export function isLow(s: Pick<SupplyValues, "onHand" | "reorderAt">): boolean {
  return s.reorderAt > 0 && s.onHand <= s.reorderAt;
}

/** 12 → "12", 2.5 → "2.5". */
export function qty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "");
}

/** The unit as typed, made singular for exactly 1: "boxes" → "box", "rolls" → "roll". */
export function unitFor(n: number, unit: string): string {
  if (n !== 1) return unit;
  if (/ies$/i.test(unit)) return unit.slice(0, -3) + "y";
  if (/(x|ch|sh|ss)es$/i.test(unit)) return unit.slice(0, -2);
  if (/[^s]s$/i.test(unit)) return unit.slice(0, -1);
  return unit;
}

/** "12 boxes", "1 box", or "12" with no unit. */
export function qtyWithUnit(n: number, unit: string): string {
  return unit ? `${qty(n)} ${unitFor(n, unit)}` : qty(n);
}

/** An ISO time as the office's day: "Nov 30, 2026", or "Nov 30" without the year. "" for "". */
export function dayOf(iso: string, withYear = true): string {
  const day = iso ? orgDay(iso) : "";
  const t = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

/** The requisition filed from a low supply. `amount` is how many to get, or "". */
export function restockRequest(s: Supply, amount: string): {
  title: string;
  type: string;
  priority: string;
  deliverTo: string;
  description: string;
} {
  const get = amount.trim();
  const where = s.location ? ` (${s.location})` : "";
  return {
    title: `Restock: ${s.name}`,
    type: "Materials",
    priority: s.onHand <= 0 ? "Urgent" : "Normal",
    deliverTo: AREA[s.area].deliverTo,
    description:
      `${AREA[s.area].title}: ${s.name}${where}. ${qtyWithUnit(s.onHand, s.unit)} on hand, reorder at ${qty(s.reorderAt)}.` +
      (get ? ` Get ${s.unit ? `${get} ${s.unit}` : get}.` : ""),
  };
}

/** The warnings-inbox row for a low supply. Keyed by its id, so a rename keeps the row. */
export function lowFinding(s: Supply): {
  key: string;
  kind: string;
  subject: string;
  title: string;
  link: string;
} {
  const state = s.onHand <= 0 ? "is out" : `is low: ${qtyWithUnit(s.onHand, s.unit)} left`;
  const requested = dayOf(s.requestedAt);
  return {
    key: String(s.id),
    kind: `supply-low-${s.area}`,
    subject: s.name,
    title:
      `${AREA[s.area].title}: ${s.name} ${state}, reorder at ${qty(s.reorderAt)}` +
      (requested ? `\nRequisition filed ${requested}.` : ""),
    link: AREA[s.area].link,
  };
}
