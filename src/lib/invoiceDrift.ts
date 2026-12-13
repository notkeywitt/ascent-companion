/**
 * DRAFT INVOICES THAT DON'T MATCH — the warnings-inbox side of the draft
 * invoice check (src/lib/jobtread/invoiceDrift.ts does the comparing).
 *
 * Source "invoice-drift". One report per job and billing month: scope
 * "<ym>:<jobId>", one row per bill or time entry that does not match (key
 * "bill:<id>" / "time:<id>"), per draft line nothing explains ("line:<id>"),
 * and "unchecked" when the amounts could not be compared. A job whose draft
 * matches, or that has no draft any more (sent or deleted), reports nothing,
 * which closes its rows.
 *
 * Who runs it:
 *   • a job's Tracking sheet, each time it loads with a draft invoice — the
 *     office sees its own edits at once;
 *   • the sweep (`sweepDraftInvoices`): the digest cron twice a day, and the
 *     Jobs, Labor and Bills pages when they open (at most every 10 minutes per
 *     server), so a change made in JobTread itself is caught too.
 *
 * READ ONLY against JobTread. It writes only the findings rows.
 */
import { getPaveConfig, hasGrant } from "@/lib/config";
import { list, report, type FindingInput } from "@/lib/findings";
import {
  checkDraftInvoice,
  findJobDraftInvoices,
  listDraftInvoices,
  type DriftReason,
  type InvoiceDrift,
} from "@/lib/jobtread";
import { money } from "@/lib/money";

export const DRIFT_SOURCE = "invoice-drift";

const scopeOf = (ym: string, jobId: string) => `${ym}:${jobId}`;
const parseScope = (scope: string) => {
  const i = scope.indexOf(":");
  return i < 0 ? null : { ym: scope.slice(0, i), jobId: scope.slice(i + 1) };
};

/** PURE — the inbox rows for one job's check. */
export function driftFindings(d: InvoiceDrift): FindingInput[] {
  const head = `${d.jobLabel ? `${d.jobLabel} · ` : ""}Draft invoice${d.number != null ? ` #${d.number}` : ""}`;
  const base = {
    subject: d.jobId,
    link: `/jobs-hub?jobId=${encodeURIComponent(d.jobId)}&ym=${d.ym}`,
  };
  return [
    ...d.bills.map((m) => ({ ...base, key: `bill:${m.id}`, kind: `bill-${m.reason}`, title: `${head} · ${m.label}: ${m.why}` })),
    ...d.time.map((m) => ({ ...base, key: `time:${m.id}`, kind: `time-${m.reason}`, title: `${head} · ${m.label}: ${m.why}` })),
    ...d.lines.map((l) => ({
      ...base,
      key: `line:${l.id}`,
      kind: "line",
      title: `${head} · The line "${l.name}" (${money(l.price)}) has no bill or labor behind it as it stands. It may have been changed in JobTread.`,
    })),
    ...(d.unchecked ? [{ ...base, key: "unchecked", kind: "unchecked", title: `${head} could not be checked: ${d.unchecked}` }] : []),
  ];
}

/**
 * Check one job's draft for one month and file what it finds. Returns the
 * check (null: no draft for the month). Throws when a read fails, and then
 * files nothing, so the rows stay as they were.
 */
export async function checkAndReport(jobId: string, ym: string, invoiceId?: string): Promise<InvoiceDrift | null> {
  const d = await checkDraftInvoice(getPaveConfig(), jobId, ym, invoiceId);
  await report(DRIFT_SOURCE, d ? driftFindings(d) : [], scopeOf(ym, jobId));
  return d;
}

/** Open rows' months for one job, or for every job. */
async function openScopes(jobId?: string): Promise<{ ym: string; jobId: string }[]> {
  const rows = await list({ source: DRIFT_SOURCE, hidden: true });
  const seen = new Map<string, { ym: string; jobId: string }>();
  for (const r of rows) {
    const s = parseScope(r.scope);
    if (s && (!jobId || s.jobId === jobId)) seen.set(r.scope, s);
  }
  return [...seen.values()];
}

/** Run `fn` over `items`, at most `n` at a time. Never throws. */
async function eachLimited<T>(items: T[], n: number, fn: (t: T) => Promise<unknown>): Promise<number> {
  let next = 0;
  let failed = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const t = items[next++];
        try {
          await fn(t);
        } catch {
          failed++;
        }
      }
    }),
  );
  return failed;
}

/**
 * Every month of one job: each draft it has now, and each month that still
 * has open rows (a draft sent or deleted since closes them). After an edit on
 * a page that does not know the month (Labor, Bills).
 */
export async function checkJob(jobId: string): Promise<(InvoiceDrift | null)[]> {
  const drafts = await findJobDraftInvoices(getPaveConfig(), jobId);
  const months = new Set(drafts.flatMap((d) => (d.issueDate ? [d.issueDate.slice(0, 7)] : [])));
  for (const s of await openScopes(jobId)) months.add(s.ym);
  const out: (InvoiceDrift | null)[] = [];
  await eachLimited([...months], 2, async (ym) => out.push(await checkAndReport(jobId, ym)));
  return out;
}

const SWEEP_GAP_MS = 10 * 60_000;
let lastSweep = 0;

/**
 * Check every draft client invoice in the company, and every job+month that
 * still has open rows. At most once per 10 minutes per server unless `force`
 * (the cron). ponytail: the gap is kept per server instance, like
 * refreshSources. Never throws.
 */
export async function sweepDraftInvoices(opts: { force?: boolean } = {}): Promise<string> {
  if (!hasGrant()) return "Draft invoice check: no JobTread key.";
  if (!opts.force && Date.now() - lastSweep < SWEEP_GAP_MS) return "Draft invoice check: ran recently.";
  lastSweep = Date.now();
  try {
    const drafts = await listDraftInvoices(getPaveConfig());
    const todo = new Map<string, { ym: string; jobId: string }>();
    for (const d of drafts) if (d.ym) todo.set(scopeOf(d.ym, d.jobId), { ym: d.ym, jobId: d.jobId });
    for (const s of await openScopes()) todo.set(scopeOf(s.ym, s.jobId), s);
    const failed = await eachLimited([...todo.values()], 3, (s) => checkAndReport(s.jobId, s.ym));
    return `Draft invoice check: ${todo.size} checked${failed ? `, ${failed} could not be read` : ""}.`;
  } catch (e) {
    lastSweep = 0;
    return `Draft invoice check failed: ${e instanceof Error ? e.message : String(e)}`;
  }
}

/** One marked bill or time entry: why, in a word, and the row's full text. */
export interface RowMark {
  reason: DriftReason;
  text: string;
}

/** What the pages mark: open rows by job, bill and time entry. */
export interface DriftMarks {
  /** jobId → its open rows: the months, and how many. */
  jobs: Record<string, { months: string[]; count: number; title: string }>;
  bills: Record<string, RowMark>;
  time: Record<string, RowMark>;
}

/** The open rows, shaped for the pages. A row someone marked "Not a problem" is left out. */
export async function driftMarks(reader?: string): Promise<DriftMarks> {
  const rows = await list({ source: DRIFT_SOURCE, reader });
  const out: DriftMarks = { jobs: {}, bills: {}, time: {} };
  for (const r of rows) {
    const s = parseScope(r.scope);
    if (!s) continue;
    const j = (out.jobs[s.jobId] ??= { months: [], count: 0, title: "" });
    if (!j.months.includes(s.ym)) j.months.push(s.ym);
    j.count++;
    j.title = `The draft invoice doesn't match its bills and labor (${j.count} change${j.count === 1 ? "" : "s"}). Open the job's Tracking sheet to update it.`;
    const id = r.key.slice(r.key.indexOf(":") + 1);
    const [type, reason] = r.kind.split("-") as [string, DriftReason];
    if (type === "bill") out.bills[id] = { reason, text: r.title };
    else if (type === "time") out.time[id] = { reason, text: r.title };
  }
  return out;
}
