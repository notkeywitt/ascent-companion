/**
 * Incident reports — the DB half. SERVER ONLY.
 * Tables `incidents`, `incident_photos` (src/db/schema.ts). Rules: incidentRules.ts.
 */
import { asc, desc, eq, inArray, like } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { incidentPhotos, incidents } from "@/db/schema";
import type { Incident, IncidentInput, InjuryKind, OfficeEdit, Treatment } from "@/lib/incidentRules";

const toIncident = (r: typeof incidents.$inferSelect, photoIds: number[]): Incident => ({
  ...r,
  injuryKind: r.injuryKind as InjuryKind | "",
  treatment: r.treatment as Treatment,
  recordable: r.recordable === "yes" || r.recordable === "no" ? r.recordable : "",
  photoIds,
});

async function photoIdsFor(ids: number[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ id: incidentPhotos.id, incidentId: incidentPhotos.incidentId })
    .from(incidentPhotos)
    .where(inArray(incidentPhotos.incidentId, ids))
    .orderBy(asc(incidentPhotos.id));
  for (const r of rows) map.set(r.incidentId, [...(map.get(r.incidentId) ?? []), r.id]);
  return map;
}

/** Every report from one year, newest first. */
export async function listIncidents(year: number): Promise<Incident[]> {
  await ensureDb();
  const rows = await db
    .select()
    .from(incidents)
    .where(like(incidents.occurredAt, `${year}-%`))
    .orderBy(desc(incidents.occurredAt), desc(incidents.id));
  const photos = await photoIdsFor(rows.map((r) => r.id));
  return rows.map((r) => toIncident(r, photos.get(r.id) ?? []));
}

/** The years that hold a report, newest first. */
export async function incidentYears(): Promise<number[]> {
  await ensureDb();
  const rows = await db.selectDistinct({ at: incidents.occurredAt }).from(incidents);
  return [...new Set(rows.map((r) => Number(r.at.slice(0, 4))))].filter(Boolean).sort((a, b) => b - a);
}

export async function getIncident(id: number): Promise<Incident | null> {
  await ensureDb();
  const [row] = await db.select().from(incidents).where(eq(incidents.id, id));
  if (!row) return null;
  return toIncident(row, (await photoIdsFor([id])).get(id) ?? []);
}

export async function addIncident(report: IncidentInput, by: { email: string; name: string }): Promise<number> {
  await ensureDb();
  const now = new Date().toISOString();
  const [row] = await db
    .insert(incidents)
    .values({ ...report, reportedBy: by.email, reportedByName: by.name, reportedAt: now, updatedAt: now, updatedBy: by.email })
    .returning({ id: incidents.id });
  return row.id;
}

export async function updateIncident(id: number, edit: OfficeEdit, by: string): Promise<void> {
  await ensureDb();
  await db
    .update(incidents)
    .set({ ...edit, updatedAt: new Date().toISOString(), updatedBy: by })
    .where(eq(incidents.id, id));
}

export async function addIncidentPhoto(
  incidentId: number,
  file: { bytes: Uint8Array; mime: string; name: string },
  by: string,
): Promise<number> {
  await ensureDb();
  const [row] = await db
    .insert(incidentPhotos)
    .values({
      incidentId,
      fileName: file.name,
      mime: file.mime,
      size: file.bytes.byteLength,
      bytes: Buffer.from(file.bytes),
      uploadedAt: new Date().toISOString(),
      uploadedBy: by,
    })
    .returning({ id: incidentPhotos.id });
  return row.id;
}

export async function getIncidentPhoto(id: number): Promise<{ bytes: Buffer; mime: string; name: string } | null> {
  await ensureDb();
  const [row] = await db
    .select({ bytes: incidentPhotos.bytes, mime: incidentPhotos.mime, name: incidentPhotos.fileName })
    .from(incidentPhotos)
    .where(eq(incidentPhotos.id, id));
  return row ?? null;
}
