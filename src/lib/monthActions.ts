/**
 * Month action stamps — when each month-closing action last ran, per billing
 * month. Server-only (it touches the DB). Table: `month_action_runs`.
 *
 * Recorded by the action's own route on success, so a run from any page
 * stamps: /api/document-access (a month's bills), /api/labor-report and
 * /api/tracking-sheet (op "sync"). Read by /api/month-actions for the Tracking
 * Sheets all-jobs cards.
 */
import { and, desc, eq } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { monthActionRuns, type MonthActionRunRow } from "@/db/schema";

/** `labor-report-due` is the debounce stamp behind the automatic refile — see
 *  refileLaborReportAfterWrite (src/lib/laborReport.ts); its `note` is the
 *  write's own instant. */
export type MonthAction =
  | "document-access"
  | "labor-report"
  | "labor-report-due"
  | "tracking-sync"
  /** The sheet's month block was written (scope = projectId). */
  | "finalize"
  | "invoicing-email"
  /** The job's month is closed after its invoice went out (scope = jtJobId).
   *  Locks the month in the app; Unlock deletes the stamp. */
  | "job-closed"
  /** A half-month pay period closed on the Labor page (scope = "a" | "b",
   *  note = the Gmail draft link). */
  | "labor-closed";

/**
 * Stamp one run, replacing the last stamp for the same action, scope and month.
 * Never throws: the action already happened, and a failed stamp must not turn
 * its success into an error.
 */
export async function recordMonthAction(
  action: MonthAction,
  scope: string,
  ym: string,
  by: string,
  note = "",
): Promise<void> {
  try {
    await ensureDb();
    const at = new Date().toISOString();
    await db
      .insert(monthActionRuns)
      .values({ action, scope, ym, at, by, note })
      .onConflictDoUpdate({
        target: [monthActionRuns.action, monthActionRuns.scope, monthActionRuns.ym],
        set: { at, by, note },
      });
  } catch (e) {
    console.error("[monthActions] stamp failed", action, scope, ym, e);
  }
}

/** Every stamp for one billing month. */
export async function listMonthActions(ym: string): Promise<MonthActionRunRow[]> {
  await ensureDb();
  return db.select().from(monthActionRuns).where(eq(monthActionRuns.ym, ym));
}

/** Every stamp of one action, newest first. */
export async function listMonthActionsOf(action: MonthAction): Promise<MonthActionRunRow[]> {
  await ensureDb();
  return db.select().from(monthActionRuns).where(eq(monthActionRuns.action, action)).orderBy(desc(monthActionRuns.at));
}

/** One stamp, or undefined. */
export async function getMonthAction(
  action: MonthAction,
  scope: string,
  ym: string,
): Promise<MonthActionRunRow | undefined> {
  await ensureDb();
  const [row] = await db
    .select()
    .from(monthActionRuns)
    .where(and(eq(monthActionRuns.action, action), eq(monthActionRuns.scope, scope), eq(monthActionRuns.ym, ym)));
  return row;
}

/** Remove one stamp. Unlock uses it to reopen a closed job month. */
export async function deleteMonthAction(action: MonthAction, scope: string, ym: string): Promise<void> {
  await ensureDb();
  await db
    .delete(monthActionRuns)
    .where(and(eq(monthActionRuns.action, action), eq(monthActionRuns.scope, scope), eq(monthActionRuns.ym, ym)));
}
