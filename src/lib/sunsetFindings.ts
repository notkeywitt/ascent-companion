import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { sunsetStatementLinks, sunsetStatements } from "@/db/schema";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { report, type FindingInput } from "@/lib/findings";
import { readSunsetMonthInvoices } from "@/lib/jobtread";
import { money } from "@/lib/money";
import { reconcileState, type ReconcileResult } from "@/lib/sunsetReconcile";
import { statementPaidByInvoices, statementPaidDocIds, type MonthReconcile } from "@/lib/sunsetStatementMonth";

/**
 * The Sunset statement reconcile, read from Apps Script, and its rows in the
 * findings inbox (source `sunset-unreconciled`). Two callers: the /payments read
 * (`/api/sunset-statements/reconcile`) and the end of the digest run, so the
 * rows refresh twice a day with no page open.
 *
 * Read-only on JobTread and the sheets: Apps Script `reconcileSunsetStatements`
 * reads the sheets and runs one Pave query. The writes are companion-only: the
 * `findings` table, and a statement's paid mark (`markSunsetPaidByInvoices`).
 */

/** Sheet sum + a live JobTread bill-status walk; under the route's 45 s maxDuration. */
export const SUNSET_RECONCILE_TIMEOUT_MS = 38_000;

/** The Apps Script reconcile, with the office's links. Throws on a failed read. */
export async function readSunsetReconcile(timeoutMs = SUNSET_RECONCILE_TIMEOUT_MS) {
  await ensureDb();
  const links = (await db.select().from(sunsetStatementLinks)).map((l) => ({
    statementId: l.statementExpId,
    line: l.lineNumber,
    docId: l.docId,
    number: l.invoiceNumber,
  }));
  return callAppsScriptOrThrow({ action: "reconcileSunsetStatements", links }, { timeoutMs });
}

/**
 * Mark paid every unpaid statement whose invoices are all paid in JobTread
 * (`statementPaidByInvoices`; the bookkeeper pays the invoices, not the
 * statement's Office-job bill). Companion cache only, paidBy "JobTread", the
 * same mark the list route sets off a paid Office-job bill. Only ever sets
 * paid. Returns the ExpIDs it marked. Throws on a failed JobTread read.
 */
export async function markSunsetPaidByInvoices(rcBy: Record<string, MonthReconcile>): Promise<string[]> {
  if (!hasGrant()) return [];
  await ensureDb();
  const unpaid = await db.select().from(sunsetStatements).where(eq(sunsetStatements.status, "unpaid"));
  const candidates = unpaid.filter((s) => statementPaidDocIds(rcBy[s.expId]));
  if (!candidates.length) return [];
  const ids = [...new Set(candidates.flatMap((s) => statementPaidDocIds(rcBy[s.expId]) ?? []))];
  const docs = new Map((await readSunsetMonthInvoices(getPaveConfig(), ids)).map((d) => [d.docId, d]));
  const now = new Date().toISOString();
  const marked: string[] = [];
  for (const s of candidates) {
    if (!statementPaidByInvoices(rcBy[s.expId], docs)) continue;
    await db
      .update(sunsetStatements)
      .set({ status: "paid", paidAt: now, paidBy: "JobTread", updatedAt: now })
      .where(eq(sunsetStatements.expId, s.expId));
    marked.push(s.expId);
  }
  return marked;
}

/**
 * The same green rule the page draws (lib/sunsetReconcile), over the unpaid
 * statements in the companion cache. Call it only after a read that answered:
 * an empty map resolves every row.
 * ponytail: the cache keeps a statement removed from the sheet, so its row
 * stays until someone dismisses it. Filter by the sheet list if that happens.
 */
export async function reportSunsetUnreconciled(rcBy: Record<string, ReconcileResult>) {
  const unpaid = await db.select().from(sunsetStatements).where(eq(sunsetStatements.status, "unpaid"));
  const items: FindingInput[] = unpaid.flatMap((s) => {
    const st = reconcileState(s, rcBy[s.expId]);
    if (st.reconciled) return [];
    const why = !st.cmpReady
      ? "not checked yet, the statement is still being read"
      : st.diff !== null && Math.abs(st.diff) > 0.01
        ? `off by ${money(st.diff)}`
        : st.matchIssues
          ? `${st.matchIssues} invoice${st.matchIssues === 1 ? "" : "s"} do not match`
          : "no invoices found for it";
    return [
      {
        key: s.expId,
        kind: "sunset-unreconciled",
        subject: s.project,
        title: `Sunset statement ${s.statementDate}${s.project ? ` (${s.project})` : ""} does not reconcile: ${why}`,
        link: "/payments",
      },
    ];
  });
  await report("sunset-unreconciled", items);
}

/** Read and report, for the digest timer. Never throws; returns a log line. */
export async function refreshSunsetFindings(): Promise<string> {
  try {
    const resp = await readSunsetReconcile();
    if (!resp.reconciliation || typeof resp.reconciliation !== "object") {
      return "sunset-unreconciled: no reconciliation in the reply, nothing reported";
    }
    const marked = await markSunsetPaidByInvoices(resp.reconciliation as Record<string, MonthReconcile>).catch(() => []);
    await reportSunsetUnreconciled(resp.reconciliation as Record<string, ReconcileResult>);
    return `sunset-unreconciled: reported${marked.length ? `; marked paid ${marked.join(", ")}` : ""}`;
  } catch (e) {
    return `sunset-unreconciled: not refreshed (${e instanceof Error ? e.message : String(e)})`;
  }
}
