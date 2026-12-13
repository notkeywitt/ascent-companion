/**
 * Lien waivers — the server side: who is tracked, the bills read from
 * JobTread (read-only), and the companion rows (`lien_waivers`,
 * `lien_waiver_forms`, `vendor_coi.lien_waivers`). Rules in lib/lienWaivers.ts.
 */
import { and, eq, inArray } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { lienWaiverForms, lienWaivers, vendorCoi } from "@/db/schema";
import { getVendorCoiFields, getWaiverBills, type PaveConfig } from "@/lib/jobtread";
import {
  lienWaiversNeeded,
  waiverRows,
  type WaiverFormKey,
  type WaiverKind,
  type WaiverMark,
  type WaiverRow,
} from "@/lib/lienWaivers";

/** Account ids of every vendor that gives lien waivers. */
export async function trackedVendorIds(cfg: PaveConfig): Promise<string[]> {
  await ensureDb();
  const [fields, rows] = await Promise.all([
    getVendorCoiFields(cfg),
    db.select({ accountId: vendorCoi.accountId, lienWaivers: vendorCoi.lienWaivers }).from(vendorCoi),
  ]);
  const override = new Map(rows.map((r) => [r.accountId, r.lienWaivers == null ? null : r.lienWaivers === 1]));
  const ids = new Set<string>();
  for (const id of new Set([...Object.keys(fields), ...override.keys()])) {
    if (lienWaiversNeeded(fields[id]?.vendorType ?? "", override.get(id) ?? null)) ids.add(id);
  }
  return [...ids];
}

/** The waivers on these bills (no file bytes), by bill then kind. */
export async function readMarks(billIds: string[]): Promise<Record<string, Partial<Record<WaiverKind, WaiverMark>>>> {
  const out: Record<string, Partial<Record<WaiverKind, WaiverMark>>> = {};
  if (billIds.length === 0) return out;
  await ensureDb();
  for (let i = 0; i < billIds.length; i += 500) {
    const rows = await db
      .select({
        billId: lienWaivers.billId,
        kind: lienWaivers.kind,
        receivedOn: lienWaivers.receivedOn,
        fileName: lienWaivers.fileName,
        updatedBy: lienWaivers.updatedBy,
      })
      .from(lienWaivers)
      .where(inArray(lienWaivers.billId, billIds.slice(i, i + 500)));
    for (const r of rows) {
      if (r.kind !== "conditional" && r.kind !== "unconditional") continue;
      (out[r.billId] ??= {})[r.kind] = { on: r.receivedOn, fileName: r.fileName, by: r.updatedBy };
    }
  }
  return out;
}

/** Every tracked vendor's bills since `sinceIso`, or on one job, with their waivers. */
export async function readWaiverRows(
  cfg: PaveConfig,
  opts: { sinceIso?: string; jobId?: string },
): Promise<WaiverRow[]> {
  const vendorIds = await trackedVendorIds(cfg);
  const bills = await getWaiverBills(cfg, { vendorIds, ...opts });
  return waiverRows(bills, await readMarks(bills.map((b) => b.id)));
}

/** Record a waiver. A file given replaces the kept one; none keeps it. */
export async function saveWaiver(input: {
  billId: string;
  kind: WaiverKind;
  on: string;
  file?: { name: string; mime: string; bytes: Uint8Array };
  by: string;
}): Promise<void> {
  await ensureDb();
  const at = new Date().toISOString();
  const file = input.file
    ? { fileName: input.file.name, mime: input.file.mime, size: input.file.bytes.length, bytes: Buffer.from(input.file.bytes) }
    : {};
  await db
    .insert(lienWaivers)
    .values({ billId: input.billId, kind: input.kind, receivedOn: input.on, updatedBy: input.by, updatedAt: at, ...file })
    .onConflictDoUpdate({
      target: [lienWaivers.billId, lienWaivers.kind],
      set: { receivedOn: input.on, updatedBy: input.by, updatedAt: at, ...file },
    });
}

/** Take a waiver off a bill, file and all. */
export async function deleteWaiver(billId: string, kind: WaiverKind): Promise<void> {
  await ensureDb();
  await db.delete(lienWaivers).where(and(eq(lienWaivers.billId, billId), eq(lienWaivers.kind, kind)));
}

/** A kept waiver file, or null. */
export async function readWaiverFile(
  billId: string,
  kind: WaiverKind,
): Promise<{ bytes: Buffer; mime: string; fileName: string } | null> {
  await ensureDb();
  const [r] = await db
    .select({ bytes: lienWaivers.bytes, mime: lienWaivers.mime, fileName: lienWaivers.fileName })
    .from(lienWaivers)
    .where(and(eq(lienWaivers.billId, billId), eq(lienWaivers.kind, kind)))
    .limit(1);
  return r?.bytes ? { bytes: r.bytes, mime: r.mime, fileName: r.fileName } : null;
}

/** The blank form links, by key. A form not added yet is absent. */
export async function readForms(): Promise<Partial<Record<WaiverFormKey, string>>> {
  await ensureDb();
  const out: Partial<Record<WaiverFormKey, string>> = {};
  for (const r of await db.select().from(lienWaiverForms)) if (r.url) out[r.key as WaiverFormKey] = r.url;
  return out;
}

export async function saveForm(key: WaiverFormKey, url: string, by: string): Promise<void> {
  await ensureDb();
  const at = new Date().toISOString();
  await db
    .insert(lienWaiverForms)
    .values({ key, url, updatedBy: by, updatedAt: at })
    .onConflictDoUpdate({ target: lienWaiverForms.key, set: { url, updatedBy: by, updatedAt: at } });
}
