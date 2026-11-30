import { eq } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { homeLayouts } from "@/db/schema";
import { DEFAULT_LAYOUT, normalizeLayout, type HomeLayout } from "@/lib/homeWidgets";
import type { HubLayout } from "@/lib/hubLayout";

/** Server-only read and write of `home_layouts`. A failed read is the default. */
export async function readHomeLayout(email: string): Promise<HomeLayout> {
  const key = email.trim().toLowerCase();
  if (!key) return DEFAULT_LAYOUT;
  try {
    await ensureDb();
    const [row] = await db.select().from(homeLayouts).where(eq(homeLayouts.email, key));
    return row ? normalizeLayout(JSON.parse(row.value)) : DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export async function writeHomeLayout(email: string, layout: HomeLayout): Promise<void> {
  const key = email.trim().toLowerCase();
  const value = JSON.stringify(layout);
  const updatedAt = new Date().toISOString();
  await ensureDb();
  await db
    .insert(homeLayouts)
    .values({ email: key, value, updatedAt })
    .onConflictDoUpdate({ target: homeLayouts.email, set: { value, updatedAt } });
}

/**
 * A hub page's card arrangement (lib/hubLayout), one row per person per hub in
 * the same table: the key is `hub:<hub>:<email>`, which no email can match.
 * Returns what was saved, unchecked; HubTemplate normalizes it against its cards.
 */
const hubKey = (hub: string, email: string) => `hub:${hub}:${email.trim().toLowerCase()}`;

export async function readHubLayout(hub: string, email: string): Promise<unknown> {
  if (!email.trim()) return null;
  try {
    await ensureDb();
    const [row] = await db.select().from(homeLayouts).where(eq(homeLayouts.email, hubKey(hub, email)));
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

export async function writeHubLayout(hub: string, email: string, layout: HubLayout): Promise<void> {
  const value = JSON.stringify(layout);
  const updatedAt = new Date().toISOString();
  await ensureDb();
  await db
    .insert(homeLayouts)
    .values({ email: hubKey(hub, email), value, updatedAt })
    .onConflictDoUpdate({ target: homeLayouts.email, set: { value, updatedAt } });
}
