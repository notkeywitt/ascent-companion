/**
 * Shop and office supplies — the DB half. SERVER ONLY.
 * Table: `supplies` (src/db/schema.ts). Rules: supplyRules.ts.
 */
import { and, asc, eq, sql } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { supplies } from "@/db/schema";
import { isLow, type Supply, type SupplyArea, type SupplyValues } from "@/lib/supplyRules";

const columns = {
  id: supplies.id,
  area: supplies.area,
  name: supplies.name,
  unit: supplies.unit,
  onHand: supplies.onHand,
  reorderAt: supplies.reorderAt,
  location: supplies.location,
  requestedAt: supplies.requestedAt,
  updatedAt: supplies.updatedAt,
  updatedBy: supplies.updatedBy,
};

const asSupply = (r: { area: string } & Omit<Supply, "area">): Supply => ({ ...r, area: r.area as SupplyArea });

/** One area's supplies by name, or every area's when none is given. */
export async function listSupplies(area?: SupplyArea): Promise<Supply[]> {
  await ensureDb();
  const rows = await db
    .select(columns)
    .from(supplies)
    .where(area ? eq(supplies.area, area) : undefined)
    .orderBy(asc(sql`lower(${supplies.name})`));
  return rows.map(asSupply);
}

export async function getSupply(area: SupplyArea, id: number): Promise<Supply | null> {
  await ensureDb();
  const [row] = await db
    .select(columns)
    .from(supplies)
    .where(and(eq(supplies.id, id), eq(supplies.area, area)));
  return row ? asSupply(row) : null;
}

/** Every supply at or under its reorder level, both areas. */
export async function lowSupplies(): Promise<Supply[]> {
  return (await listSupplies()).filter(isLow);
}

const stamp = (by: string) => ({ updatedAt: new Date().toISOString(), updatedBy: by });

export async function addSupply(area: SupplyArea, values: Partial<SupplyValues>, by: string): Promise<Supply> {
  await ensureDb();
  const [row] = await db
    .insert(supplies)
    .values({ name: "", ...values, area, ...stamp(by) })
    .returning(columns);
  return asSupply(row);
}

/**
 * Save the changed fields. Returns the supply as saved and what each changed
 * field was before, for the journal; null when there is no such supply.
 */
export async function updateSupply(
  area: SupplyArea,
  id: number,
  changes: Partial<SupplyValues>,
  by: string,
): Promise<{ supply: Supply; changed: { key: keyof SupplyValues; before: unknown; after: unknown }[] } | null> {
  const current = await getSupply(area, id);
  if (!current) return null;
  const changed = (Object.keys(changes) as (keyof SupplyValues)[])
    .filter((k) => changes[k] !== undefined && changes[k] !== current[k])
    .map((k) => ({ key: k, before: current[k], after: changes[k] }));
  if (changed.length === 0) return { supply: current, changed };
  const next = { ...current, ...changes };
  const patch = Object.fromEntries(changed.map((c) => [c.key, c.after])) as Partial<SupplyValues>;
  const [row] = await db
    .update(supplies)
    .set({
      ...patch,
      // Restocked past the reorder level: the open requisition is done with.
      ...(isLow(next) ? {} : { requestedAt: "" }),
      ...stamp(by),
    })
    .where(and(eq(supplies.id, id), eq(supplies.area, area)))
    .returning(columns);
  return { supply: asSupply(row), changed };
}

/**
 * A +/- tap. Adds in the database itself, so two people tapping at once both
 * count. Never goes under 0. Null when there is no such supply.
 */
export async function adjustSupply(area: SupplyArea, id: number, delta: number, by: string): Promise<Supply | null> {
  await ensureDb();
  const next = sql`max(0, ${supplies.onHand} + ${delta})`;
  const [row] = await db
    .update(supplies)
    .set({
      onHand: next,
      requestedAt: sql`CASE WHEN ${supplies.reorderAt} > 0 AND ${next} <= ${supplies.reorderAt} THEN ${supplies.requestedAt} ELSE '' END`,
      ...stamp(by),
    })
    .where(and(eq(supplies.id, id), eq(supplies.area, area)))
    .returning(columns);
  return row ? asSupply(row) : null;
}

/** Stamp that a requisition was filed for it. */
export async function markRequested(area: SupplyArea, id: number, by: string): Promise<Supply | null> {
  await ensureDb();
  const [row] = await db
    .update(supplies)
    .set({ requestedAt: new Date().toISOString(), ...stamp(by) })
    .where(and(eq(supplies.id, id), eq(supplies.area, area)))
    .returning(columns);
  return row ? asSupply(row) : null;
}

export async function deleteSupply(area: SupplyArea, id: number): Promise<void> {
  await ensureDb();
  await db.delete(supplies).where(and(eq(supplies.id, id), eq(supplies.area, area)));
}
