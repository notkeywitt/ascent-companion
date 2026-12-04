import { desc, eq } from "drizzle-orm";

import { db, ensureDb, rawDb } from "@/db";
import { punchSheets } from "@/db/schema";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import {
  applyWriteResult,
  asSheetState,
  mergePull,
  pendingWrites,
  sheetCounts,
  type PullSummary,
  type PunchSheetState,
  type SheetRead,
  type WriteResult,
} from "@/lib/punchSheet";

/**
 * Server side of the imported punch lists (src/lib/punchSheet.ts): the
 * `punch_sheets` rows, a save that never loses a neighbour's change, and the
 * two Apps Script calls (PunchSheets.js) that read and write the office's
 * copy of the customer sheet. Writes the companion DB and that one sheet only.
 */

export type PunchSheetRow = typeof punchSheets.$inferSelect;

export interface SheetMeta {
  id: string;
  jobId: string;
  jobName: string;
  title: string;
  spreadsheetId: string;
  gid: string;
  sheetTitle: string;
  sheetUrl: string;
  updatedAt: string;
  updatedBy: string;
}

const meta = (r: PunchSheetRow): SheetMeta => ({
  id: r.id,
  jobId: r.jobId,
  jobName: r.jobName,
  title: r.title,
  spreadsheetId: r.spreadsheetId,
  gid: r.gid,
  sheetTitle: r.sheetTitle,
  sheetUrl: r.sheetUrl,
  updatedAt: r.updatedAt,
  updatedBy: r.updatedBy,
});

export const newItemId = () => crypto.randomUUID();

export async function listSheets() {
  await ensureDb();
  const rows = await db.select().from(punchSheets).orderBy(desc(punchSheets.updatedAt));
  return rows.map((r) => ({ ...meta(r), counts: sheetCounts(asSheetState(JSON.parse(r.value))) }));
}

export async function loadSheet(id: string): Promise<{ meta: SheetMeta; state: PunchSheetState; version: number } | null> {
  await ensureDb();
  const [row] = await db.select().from(punchSheets).where(eq(punchSheets.id, id)).limit(1);
  if (!row) return null;
  return { meta: meta(row), state: asSheetState(JSON.parse(row.value)), version: row.version };
}

export async function insertSheet(row: Omit<PunchSheetRow, "version">) {
  await ensureDb();
  await db.insert(punchSheets).values({ ...row, version: 0 });
}

export async function deleteSheet(id: string) {
  await ensureDb();
  await db.delete(punchSheets).where(eq(punchSheets.id, id));
}

/**
 * Change one list: read it, apply `f`, save only if nobody saved in between
 * (the version still matches), else read again and re-apply. `f` returning the
 * same object saves nothing.
 */
export async function mutateSheet(
  id: string,
  by: string,
  f: (state: PunchSheetState) => PunchSheetState,
  extra: Partial<Pick<PunchSheetRow, "title" | "jobId" | "jobName">> = {},
): Promise<{ meta: SheetMeta; state: PunchSheetState; version: number } | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await loadSheet(id);
    if (!cur) return null;
    const next = f(cur.state);
    if (next === cur.state && !Object.keys(extra).length) return cur;
    const at = new Date().toISOString();
    const sets = ["value = ?", "version = version + 1", "updated_at = ?", "updated_by = ?"];
    const args: (string | number)[] = [JSON.stringify(next), at, by];
    if (extra.title !== undefined) (sets.push("title = ?"), args.push(extra.title));
    if (extra.jobId !== undefined) (sets.push("job_id = ?"), args.push(extra.jobId));
    if (extra.jobName !== undefined) (sets.push("job_name = ?"), args.push(extra.jobName));
    const r = await rawDb().execute({
      sql: `UPDATE punch_sheets SET ${sets.join(", ")} WHERE id = ? AND version = ?`,
      args: [...args, id, cur.version],
    });
    if (r.rowsAffected === 1) {
      return {
        meta: { ...cur.meta, ...extra, updatedAt: at, updatedBy: by },
        state: next,
        version: cur.version + 1,
      };
    }
  }
  throw new Error("Too many people saving at once. Try again.");
}

interface ReadAnswer extends SheetRead {
  title: string;
  url: string;
  gid: number;
  sheetTitle: string;
  sheets: { gid: number; title: string }[];
}

/** Read the linked sheet (one tab) through Apps Script. */
export async function readSheet(spreadsheetId: string, gid: string): Promise<ReadAnswer> {
  const r = await callAppsScriptOrThrow<ReadAnswer>(
    { action: "getPunchSheet", spreadsheetId, gid },
    { timeoutMs: 45_000 },
  );
  return {
    ...r,
    values: (r.values ?? []).map((row) => row.map((v) => String(v ?? ""))),
    options: r.options ?? {},
  };
}

/** Pull the sheet into the list. */
export async function pullSheet(id: string, by: string) {
  const cur = await loadSheet(id);
  if (!cur) return null;
  const read = await readSheet(cur.meta.spreadsheetId, cur.meta.gid);
  let summary: PullSummary = { updated: 0, added: 0, conflicts: 0, gone: 0 };
  const at = new Date().toISOString();
  const saved = await mutateSheet(id, by, (state) => {
    const m = mergePull(state, read, by, at, newItemId);
    summary = m.summary;
    return m.state;
  });
  return saved && { ...saved, summary };
}

const LOCK_MS = 90_000;

/**
 * Send every waiting change to the sheet. One send at a time per list (a lock
 * in the state), so a new item is never appended twice. Answers `busy` when
 * another send holds the lock.
 */
export async function pushSheet(id: string, by: string) {
  const at = new Date().toISOString();
  let took = false;
  const locked = await mutateSheet(id, by, (state) => {
    took = false;
    if (state.pushLock && Date.now() - Date.parse(state.pushLock) < LOCK_MS) return state;
    if (!pendingWrites(state).cells.length && !pendingWrites(state).appends.length) return state;
    took = true;
    return { ...state, pushLock: at };
  });
  if (!locked) return null;
  if (!took) return { ...locked, busy: Boolean(locked.state.pushLock), sent: 0 };

  const sent = pendingWrites(locked.state);
  const { setup } = locked.state;
  let result: WriteResult;
  let failure = "";
  try {
    const r = await callAppsScriptOrThrow<WriteResult>(
      {
        action: "writePunchSheet",
        spreadsheetId: locked.meta.spreadsheetId,
        gid: locked.meta.gid,
        headerRow: setup.headerRow,
        keyCol: setup.keyCol,
        cells: sent.cells.map(({ row, col, key, value }) => ({ row, col, key, value })),
        appends: sent.appends,
      },
      { timeoutMs: 45_000 },
    );
    result = { cells: r.cells ?? [], appends: r.appends ?? [] };
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
    result = { cells: [], appends: [] };
  }
  const done = new Date().toISOString();
  const saved = await mutateSheet(id, by, (state) => {
    const { pushLock: _drop, ...rest } = state;
    void _drop;
    if (failure) return { ...rest, pushError: failure };
    return applyWriteResult(rest, sent, result, done).state;
  });
  return saved && { ...saved, busy: false, sent: sent.cells.length + sent.appends.length };
}
