/**
 * First aid / CPR cards — the DB half. SERVER ONLY.
 * Table `safety_cards` (src/db/schema.ts). Rules: safetyCardRules.ts.
 */
import { eq } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { safetyCards } from "@/db/schema";
import { sortCards, type CardInput, type CardType, type SafetyCard } from "@/lib/safetyCardRules";

/** Every card, by person. Never selects the scan's bytes. */
export async function listCards(): Promise<SafetyCard[]> {
  await ensureDb();
  const rows = await db
    .select({
      id: safetyCards.id,
      employeeId: safetyCards.employeeId,
      employeeName: safetyCards.employeeName,
      cardType: safetyCards.cardType,
      expires: safetyCards.expires,
      note: safetyCards.note,
      scanMime: safetyCards.scanMime,
      scanName: safetyCards.scanName,
      updatedAt: safetyCards.updatedAt,
      updatedBy: safetyCards.updatedBy,
    })
    .from(safetyCards);
  return sortCards(
    rows.map(({ scanMime, ...r }) => ({ ...r, cardType: r.cardType as CardType, hasScan: !!scanMime })),
  );
}

export async function getCard(id: number): Promise<SafetyCard | null> {
  return (await listCards()).find((c) => c.id === id) ?? null;
}

export async function addCard(card: CardInput, by: string): Promise<number> {
  await ensureDb();
  const [row] = await db
    .insert(safetyCards)
    .values({ ...card, updatedAt: new Date().toISOString(), updatedBy: by })
    .returning({ id: safetyCards.id });
  return row.id;
}

export async function updateCard(id: number, card: CardInput, by: string): Promise<void> {
  await ensureDb();
  await db
    .update(safetyCards)
    .set({ ...card, updatedAt: new Date().toISOString(), updatedBy: by })
    .where(eq(safetyCards.id, id));
}

export async function deleteCard(id: number): Promise<void> {
  await ensureDb();
  await db.delete(safetyCards).where(eq(safetyCards.id, id));
}

/** Set (or with null, clear) the card's photo or scan. */
export async function setCardScan(
  id: number,
  scan: { bytes: Uint8Array; mime: string; name: string } | null,
  by: string,
): Promise<void> {
  await ensureDb();
  await db
    .update(safetyCards)
    .set({
      scan: scan ? Buffer.from(scan.bytes) : null,
      scanMime: scan?.mime ?? "",
      scanName: scan?.name ?? "",
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    })
    .where(eq(safetyCards.id, id));
}

export async function getCardScan(id: number): Promise<{ bytes: Buffer; mime: string; name: string } | null> {
  await ensureDb();
  const [row] = await db
    .select({ scan: safetyCards.scan, mime: safetyCards.scanMime, name: safetyCards.scanName })
    .from(safetyCards)
    .where(eq(safetyCards.id, id));
  return row?.scan && row.mime ? { bytes: row.scan, mime: row.mime, name: row.name } : null;
}
