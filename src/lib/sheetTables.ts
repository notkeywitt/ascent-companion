import { eq, sql } from "drizzle-orm";
import { unstable_cache } from "next/cache";

import { db, ensureDb } from "@/db";
import { mileageTrips, requisitions, tools } from "@/db/schema";
import { callAppsScriptOrThrow } from "@/lib/appsScript";

/**
 * STAGE 7 — the Tools, Mileage and Requisitions tabs, copied into the companion DB.
 * Flip steps: the Stage 7 checklist in ARCHITECTURE_REVIEW.md.
 *
 * The sheet is still the record. Every write still goes to Apps Script first,
 * exactly as before. With a flag on, the route ALSO copies the result here.
 * Every flag defaults off, and a failed copy is logged and swallowed: it must
 * never change what the route answers. The read flips below are the only readers.
 */

const on = (name: string) => String(process.env[name] ?? "").trim().toLowerCase() === "true";
export const toolsDbWrites = () => on("COMPANION_TOOLS_DB_WRITES");
export const mileageDbWrites = () => on("COMPANION_MILEAGE_DB_WRITES");
export const requisitionsDbWrites = () => on("COMPANION_REQUISITIONS_DB_WRITES");
/**
 * Tools pages, the tool schedule and the chat read `tools` instead of the sheet.
 * Writes are unchanged. Needs the copy flag too: reads without the copy would go stale.
 */
export const toolsDbReads = () => on("COMPANION_TOOLS_DB_READS") && toolsDbWrites();
/**
 * The mileage history and the chat's `get_mileage` read `mileage_trips`
 * instead of the sheet. Writes stay sheet first (Apps Script makes the TripID);
 * the copy is then awaited so the next read sees it. Needs the copy flag too.
 */
export const mileageDbReads = () => on("COMPANION_MILEAGE_DB_READS") && mileageDbWrites();

type SheetRow = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "").trim();

/** An Apps Script tool object → a `tools` row. */
export function toolRow(t: SheetRow, now = new Date().toISOString()) {
  return {
    id: s(t.id),
    name: s(t.name),
    type: s(t.type),
    condition: s(t.condition),
    toolGroup: s(t.toolGroup),
    serial: s(t.serial),
    accessories: s(t.accessories),
    location: s(t.location),
    lastscan: s(t.lastscan),
    lastScanEmail: s(t.lastScanEmail),
    photoLink: s(t.photoLink),
    updatedAt: now,
  };
}

/** A `listMileage` trip ({header: value}) → a `mileage_trips` row. */
export function tripRow(t: SheetRow, now = new Date().toISOString()) {
  return {
    tripId: s(t["TripID"]),
    clientKey: s(t["Client Key"]),
    date: s(t["Date"]),
    driver: s(t["Driver"]),
    loggedBy: s(t["Logged By"]).toLowerCase(),
    miles: Number(t["Miles"]) || 0,
    row: JSON.stringify(t),
    updatedAt: now,
  };
}

/**
 * Copy one successful Apps Script tool write (create, edit, scan, photo,
 * delete) into `tools`. `sentId` is the ToolId the request named: a rename
 * answers with a different id and a delete with no tool, and both remove the
 * old row. Does nothing with the flag off. Never throws.
 */
export async function mirrorToolWrite(data: unknown, sentId = ""): Promise<void> {
  if (!toolsDbWrites()) return;
  try {
    const d = (data ?? {}) as { ok?: boolean; tool?: SheetRow; deleted?: boolean };
    if (d.ok === false) return;
    const row = d.tool ? toolRow(d.tool) : null;
    await ensureDb();
    if (sentId && (d.deleted || (row && row.id !== sentId))) {
      await db.delete(tools).where(eq(tools.id, sentId));
    }
    if (row?.id) await db.insert(tools).values(row).onConflictDoUpdate({ target: tools.id, set: row });
  } catch (e) {
    console.error("[stage7] tools DB write failed", e);
  }
}

/** Replace `tools` with the sheet's list. The backfill, and the repair for drift. */
export async function syncTools(): Promise<{ rows: number }> {
  const b = await callAppsScriptOrThrow<{ tools?: SheetRow[] }>({ action: "toolsBootstrap" }, { timeoutMs: 50_000 });
  const rows = (b.tools ?? []).map((t) => toolRow(t)).filter((r) => r.id);
  await ensureDb();
  await db.transaction(async (tx) => {
    await tx.delete(tools);
    for (let i = 0; i < rows.length; i += 500) await tx.insert(tools).values(rows.slice(i, i + 500));
  });
  return { rows: rows.length };
}

/**
 * Copy the trips `requesterEmail` may see from the sheet into `mileage_trips`.
 * An Apps Script mileage admin gets every trip, so that answer REPLACES the
 * table (the backfill); anyone else gets their own trips, which are upserted.
 * `logMileage` does not answer with the row it wrote, so this read is how a new
 * trip reaches the DB.
 */
export async function syncMileage(requesterEmail: string): Promise<{ rows: number; full: boolean }> {
  const r = await callAppsScriptOrThrow<{ isAdmin?: boolean; trips?: SheetRow[] }>(
    { action: "listMileage", requesterEmail, month: "", user: "" },
    { timeoutMs: 50_000 },
  );
  const rows = (r.trips ?? []).map((t) => tripRow(t)).filter((x) => x.tripId);
  const full = !!r.isAdmin;
  await ensureDb();
  await db.transaction(async (tx) => {
    if (full) await tx.delete(mileageTrips);
    for (let i = 0; i < rows.length; i += 500) {
      await tx
        .insert(mileageTrips)
        .values(rows.slice(i, i + 500))
        .onConflictDoUpdate({
          target: [mileageTrips.tripId, mileageTrips.clientKey],
          set: {
            date: sql`excluded.date`,
            driver: sql`excluded.driver`,
            loggedBy: sql`excluded.logged_by`,
            miles: sql`excluded.miles`,
            row: sql`excluded.row`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
  });
  return { rows: rows.length, full };
}

/**
 * After a successful mileage write. Does nothing with the flag off. Never
 * throws; false when the copy failed (the trip is on the sheet, not yet here).
 */
export async function mirrorMileageWrite(requesterEmail: string): Promise<boolean> {
  if (!mileageDbWrites()) return true;
  try {
    await syncMileage(requesterEmail);
    return true;
  } catch (e) {
    console.error("[stage7] mileage DB write failed", e);
    return false;
  }
}

/** Apps Script `_mlgMonthKey`: a sheet Date → "YYYY-MM", or "" when unreadable. */
export function mileageMonthKey(date: string): string {
  const v = date.trim();
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.]\d{1,2}/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}`;
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}`;
  return "";
}

/**
 * `mileage_trips` rows narrowed the way `listMileage` answers, but by the
 * companion role (lib/mileageScope): admin and office see every driver and may
 * filter by `user`; anyone else sees trips they logged or that name them as
 * driver (`myName`, their roster name). Newest first: TripID is
 * "MLG-yyyyMMdd-HHmmss", the moment it was logged, so it sorts like the sheet.
 */
export function listTripsFromRows(
  rows: (typeof mileageTrips.$inferSelect)[],
  who: { all: boolean; email: string; myName?: string },
  filter: { month?: string; user?: string } = {},
) {
  const email = who.email.trim().toLowerCase();
  const name = (who.myName ?? "").trim().toLowerCase();
  const user = (filter.user ?? "").trim().toLowerCase();
  const month = (filter.month ?? "").trim();
  const trips = rows
    .filter((r) => {
      const driver = r.driver.trim().toLowerCase();
      if (who.all ? user && driver !== user : !((email && r.loggedBy === email) || (name && driver === name))) return false;
      return !month || mileageMonthKey(r.date) === month;
    })
    .sort((a, b) => b.tripId.localeCompare(a.tripId) || b.clientKey.localeCompare(a.clientKey))
    .map((r) => JSON.parse(r.row) as SheetRow);
  const users = who.all ? [...new Set(rows.map((r) => r.driver.trim()).filter(Boolean))].sort() : [];
  return { ok: true as const, isAdmin: who.all, users, trips };
}

/** What every mileage reader calls when `mileageDbReads()` is on. */
export async function dbMileageList(who: { all: boolean; email: string; myName?: string }, filter: { month?: string; user?: string } = {}) {
  await ensureDb();
  return listTripsFromRows(await db.select().from(mileageTrips), who, filter);
}

/**
 * Sheet rows against DB rows, by key. `changed` compares every field but
 * `updatedAt`. The flip test: all three lists are empty.
 */
export function diffRows<T extends { updatedAt: string }>(sheet: T[], dbRows: T[], key: (r: T) => string) {
  const body = (r: T) => JSON.stringify({ ...r, updatedAt: "" });
  const inDb = new Map(dbRows.map((r) => [key(r), body(r)]));
  const inSheet = new Set(sheet.map(key));
  return {
    sheet: sheet.length,
    db: dbRows.length,
    missingFromDb: sheet.filter((r) => !inDb.has(key(r))).map(key),
    notOnSheet: dbRows.filter((r) => !inSheet.has(key(r))).map(key),
    changed: sheet.filter((r) => inDb.has(key(r)) && inDb.get(key(r)) !== body(r)).map(key),
  };
}

/** The sheet's tools against `tools`. Reads only. */
export async function compareTools() {
  const b = await callAppsScriptOrThrow<{ tools?: SheetRow[] }>({ action: "toolsBootstrap" }, { timeoutMs: 50_000 });
  await ensureDb();
  return diffRows((b.tools ?? []).map((t) => toolRow(t)).filter((r) => r.id), await db.select().from(tools), (r) => r.id);
}

/** The sheet's trips against `mileage_trips`. Reads only. Needs a mileage admin's email. */
export async function compareMileage(requesterEmail: string) {
  const r = await callAppsScriptOrThrow<{ isAdmin?: boolean; trips?: SheetRow[] }>(
    { action: "listMileage", requesterEmail, month: "", user: "" },
    { timeoutMs: 50_000 },
  );
  if (!r.isAdmin) throw new Error("The Mileage sheet answered with one driver's trips. Sign in as a mileage admin.");
  await ensureDb();
  return diffRows(
    (r.trips ?? []).map((t) => tripRow(t)).filter((x) => x.tripId),
    await db.select().from(mileageTrips),
    (x) => `${x.tripId}|${x.clientKey}`,
  );
}

/**
 * STAGE 7 read flip for Tools. The parts of Apps Script's `toolsBootstrap` that
 * are not tool data: the job-site list and the Condition / Tool group options.
 */
export interface ToolOptions {
  projects: { id: string; label: string; lat: number | null; lng: number | null }[];
  conditions: string[];
  toolGroups: string[];
}

/** Apps Script `_toolDisplayUrl`: a Drive share URL → a thumbnail an <img> can load. */
export function toolPhotoUrl(link: string): string {
  const v = link.trim();
  if (!v) return "";
  const id = v.match(/\/d\/([A-Za-z0-9_-]+)/)?.[1] ?? v.match(/[?&]id=([A-Za-z0-9_-]+)/)?.[1];
  if (id) return `https://drive.google.com/thumbnail?id=${id}&sz=w800`;
  return /^https?:\/\//i.test(v) ? v : "";
}

/**
 * `tools` in the shape Apps Script's `toolsBootstrap` answers: each tool with
 * its `locationLabel` and `photoUrl`, sorted by type then name, and each option
 * list with any value a tool uses but the list lacks added to the end.
 */
export async function toolsBootstrapFromDb(opts: ToolOptions) {
  await ensureDb();
  const label = new Map(opts.projects.map((p) => [p.id, p.label]));
  const list = (await db.select().from(tools))
    .map(({ updatedAt: _u, ...t }) => ({
      ...t,
      locationLabel: t.location ? (label.get(t.location) ?? t.location) : "",
      photoUrl: toolPhotoUrl(t.photoLink),
    }))
    .sort((a, b) => `${a.type} ${a.name}`.localeCompare(`${b.type} ${b.name}`));
  const merge = (base: string[], key: "condition" | "toolGroup") => {
    const out = [...base];
    const seen = new Set(out.map((v) => v.toLowerCase()));
    for (const v of [...new Set(list.map((t) => t[key].trim()).filter(Boolean))].sort()) {
      if (!seen.has(v.toLowerCase())) (seen.add(v.toLowerCase()), out.push(v));
    }
    return out;
  };
  return {
    ok: true as const,
    tools: list,
    projects: opts.projects,
    conditions: merge(opts.conditions, "condition"),
    toolGroups: merge(opts.toolGroups, "toolGroup"),
  };
}

/**
 * The job sites and option lists still come from the sheet. They change rarely
 * (the Projects tab moves only with the hourly mirror), so an hour-long cache.
 * Tag `tool-options`; `?refresh=1` on /api/tools drops it.
 */
const readToolOptions = unstable_cache(
  async (): Promise<ToolOptions> => {
    const b = await callAppsScriptOrThrow<Partial<ToolOptions>>({ action: "toolsBootstrap" }, { timeoutMs: 50_000 });
    return { projects: b.projects ?? [], conditions: b.conditions ?? [], toolGroups: b.toolGroups ?? [] };
  },
  ["stage7-tool-options"],
  { revalidate: 3600, tags: ["tool-options"] },
);

/** What every tool reader calls when `toolsDbReads()` is on. */
export async function dbToolsBootstrap() {
  return toolsBootstrapFromDb(await readToolOptions());
}

/** A `listRequisitions` row ({header: value}) → a `requisitions` row. */
export function reqRow(r: SheetRow, now = new Date().toISOString()) {
  return {
    reqId: s(r["ReqID"]),
    date: s(r["Date"]),
    requestedBy: s(r["Requested By"]),
    requesterEmail: s(r["Requester Email"]).toLowerCase(),
    status: s(r["Status"]),
    row: JSON.stringify(r),
    updatedAt: now,
  };
}

async function sheetRequisitions(requesterEmail: string) {
  const r = await callAppsScriptOrThrow<{ isOffice?: boolean; requisitions?: SheetRow[] }>(
    { action: "listRequisitions", requesterEmail, status: "", job: "" },
    { timeoutMs: 50_000 },
  );
  return { full: !!r.isOffice, rows: (r.requisitions ?? []).map((x) => reqRow(x)).filter((x) => x.reqId) };
}

/**
 * Copy the requisitions `requesterEmail` may see into `requisitions`. Same
 * shape as `syncMileage`: an office email gets every request, so that answer
 * REPLACES the table (the backfill); anyone else's own requests are upserted.
 * `logRequisition` does not answer with the row it wrote, so this read is how
 * a new request reaches the DB.
 */
export async function syncRequisitions(requesterEmail: string): Promise<{ rows: number; full: boolean }> {
  const { full, rows } = await sheetRequisitions(requesterEmail);
  await ensureDb();
  await db.transaction(async (tx) => {
    if (full) await tx.delete(requisitions);
    for (let i = 0; i < rows.length; i += 500) {
      await tx
        .insert(requisitions)
        .values(rows.slice(i, i + 500))
        .onConflictDoUpdate({
          target: requisitions.reqId,
          set: {
            date: sql`excluded.date`,
            requestedBy: sql`excluded.requested_by`,
            requesterEmail: sql`excluded.requester_email`,
            status: sql`excluded.status`,
            row: sql`excluded.row`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
  });
  return { rows: rows.length, full };
}

/** After a successful requisition write. Does nothing with the flag off. Never throws. */
export async function mirrorRequisitionWrite(requesterEmail: string): Promise<void> {
  if (!requisitionsDbWrites()) return;
  try {
    await syncRequisitions(requesterEmail);
  } catch (e) {
    console.error("[stage7] requisitions DB write failed", e);
  }
}

/** The sheet's requisitions against `requisitions`. Reads only. Needs an office email. */
export async function compareRequisitions(requesterEmail: string) {
  const { full, rows } = await sheetRequisitions(requesterEmail);
  if (!full) throw new Error("The Requisitions sheet answered with one person's requests. Sign in with an office email.");
  await ensureDb();
  return diffRows(rows, await db.select().from(requisitions), (x) => x.reqId);
}
