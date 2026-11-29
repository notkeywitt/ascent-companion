/**
 * PTO / sick-time accrual — SERVER orchestration (DB + roster + JobTread reads).
 * The pure math lives in ./leave; this module wires it to real data:
 *   - the employee roster (Apps Script "Employee" tab, over the shared secret),
 *   - worked hours (JobTread time entries, read live per user),
 *   - the companion DB (policies, balances, ledger).
 *
 * IMPORTANT: accrual is entirely companion-DB math and reads-only against
 * JobTread — it writes NOTHING to JobTread, so it is safe to run regardless of
 * COMPANION_WRITES_ENABLED. Only posting leave as a JobTread time entry (a
 * separate, gated path) writes to JobTread.
 *
 * Server-only (imports the DB + the grant-holding jobtread lib). Never import
 * into a client component.
 */
import { and, eq, like, lt, or } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { leaveBalances, leaveImportAliases, leavePolicies, leaveRequests, leaveTransactions } from "@/db/schema";
import { getLeaveConfig, getPaveConfig, hasGrant, leavePostingReady, writesEnabled } from "@/lib/config";
import { createTimeEntry, deleteTimeEntry, getUserTimeEntries, jtIsoToOrgLocal, orgLocalToJtIso } from "@/lib/jobtread";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import {
  buildImportPlan,
  parseBalanceCsv,
  round2 as round2Import,
  type ImportPlan,
} from "@/lib/leaveImport";
import {
  accrualForPeriod,
  nextPeriodId,
  periodBounds,
  periodIdForDate,
  resolveAccrualRate,
  round2,
  workedHoursInPeriod,
  type AccrualPolicy,
  type LeaveType,
  type TenureTier,
  type WorkedBucketEntry,
} from "@/lib/leave";

// Entries whose JobTread job id or cost-code number is one of these are treated
// as leave time (so leave doesn't itself earn accrual). Cost codes are compared
// space-insensitively so "88 10 00" / "881000" both match the JobTread number.
const normCode = (s: string): string => String(s ?? "").replace(/\s+/g, "");
const LEAVE_JOB_IDS = new Set(splitCsv(process.env.LEAVE_JOB_IDS));
const LEAVE_COST_CODES = new Set(splitCsv(process.env.LEAVE_COST_CODES).map(normCode));

// A guard so a bad hire date can't spin the per-employee period loop forever.
const MAX_PERIODS_PER_EMPLOYEE = 500;

function splitCsv(v: string | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// ── Roster ────────────────────────────────────────────────────────────────────
export interface RosterEmployee {
  employeeId: string;
  name: string;
  email: string;
  jtUserId: string;
  hireDate: string; // "YYYY-MM-DD" or "" if not set on the roster yet
  leavePayType: string; // JT pay-type name for posting this person's leave
  status: string;
}

// Apps Script goes through the shared client (src/lib/appsScript.ts) — timeout,
// retry policy, and the 302/`ok` protocol in one place. Retry is decided by
// action name: `listEmployeesFull` is a read and retries; `emailTimeOffRequest`
// sends real mail and never does.
function normalizeDate(v: unknown): string {
  const s = String(v ?? "").trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

/** The full roster from Apps Script, normalized. Callers filter for accrual. */
export async function fetchRoster(): Promise<RosterEmployee[]> {
  const data = (await callAppsScriptOrThrow({ action: "listEmployeesFull" })) as {
    ok?: boolean;
    error?: string;
    employees?: Array<Record<string, unknown>>;
  };
  if (data?.ok === false) throw new Error(data.error || "Could not load employees.");
  return (data.employees ?? []).map((e) => {
    const first = String(e.firstName ?? "").trim();
    const last = String(e.lastName ?? "").trim();
    return {
      employeeId: String(e.id ?? "").trim(),
      name: [first, last].filter(Boolean).join(" ") || String(e.name ?? "").trim(),
      email: String(e.email ?? "").trim().toLowerCase(),
      jtUserId: String(e.jtUserId ?? "").trim(),
      hireDate: normalizeDate(e.hireDate),
      leavePayType: String(e.leavePayType ?? "").trim(),
      status: String(e.status ?? "").trim(),
    };
  });
}

/** Resolve a signed-in Google email to its roster employee, or null. */
export async function employeeByEmail(email: string): Promise<RosterEmployee | null> {
  const want = (email ?? "").trim().toLowerCase();
  if (!want) return null;
  const roster = await fetchRoster();
  return roster.find((e) => e.email === want) ?? null;
}

/** Employees eligible to accrue: linked to JobTread and not clearly inactive. */
export function accruingEmployees(roster: RosterEmployee[]): RosterEmployee[] {
  return roster.filter(
    (e) => e.employeeId && e.jtUserId && !/inactive|terminat|former|left/i.test(e.status),
  );
}

// ── Policies ──────────────────────────────────────────────────────────────────
// Seed values only used the first time /time-off is opened; the office edits
// them afterwards. Sick mirrors the common California floor (1 hr per 30 worked,
// 48 hr cap, usable after 90 days). PTO ships at rate 0 so nothing accrues until
// the office sets the real rate.
const DEFAULT_POLICIES: AccrualPolicy[] = [
  { leaveType: "sick", hoursPerHourWorked: round2(1 / 30), annualCap: 48, carryoverCap: 48, waitingDays: 90, tenureTiers: [] },
  { leaveType: "pto", hoursPerHourWorked: 0, annualCap: 0, carryoverCap: 0, waitingDays: 0, tenureTiers: [] },
];

function parseTiers(json: string): TenureTier[] {
  try {
    const arr = JSON.parse(json);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((t) => ({ afterMonths: Number(t.afterMonths), hoursPerHourWorked: Number(t.hoursPerHourWorked) }))
      .filter((t) => Number.isFinite(t.afterMonths) && Number.isFinite(t.hoursPerHourWorked));
  } catch {
    return [];
  }
}

interface PolicyRow {
  leaveType: string;
  label: string;
  hoursPerHourWorked: string;
  annualCap: string;
  carryoverCap: string;
  waitingDays: number;
  tenureTiers: string;
  active: boolean;
}

function rowToPolicy(r: PolicyRow): AccrualPolicy {
  return {
    leaveType: r.leaveType as LeaveType,
    hoursPerHourWorked: Number(r.hoursPerHourWorked) || 0,
    annualCap: Number(r.annualCap) || 0,
    carryoverCap: Number(r.carryoverCap) || 0,
    waitingDays: r.waitingDays || 0,
    tenureTiers: parseTiers(r.tenureTiers),
  };
}

const DEFAULT_LABEL: Record<string, string> = { sick: "Sick Time", pto: "PTO / Vacation" };

/** Read policies, seeding defaults on first use. Returns the raw rows. */
export async function getPolicyRows(): Promise<PolicyRow[]> {
  await ensureDb();
  const rows = (await db.select().from(leavePolicies)) as PolicyRow[];
  const have = new Set(rows.map((r) => r.leaveType));
  const missing = DEFAULT_POLICIES.filter((p) => !have.has(p.leaveType));
  if (missing.length) {
    const now = new Date().toISOString();
    for (const p of missing) {
      await db.insert(leavePolicies).values({
        leaveType: p.leaveType,
        label: DEFAULT_LABEL[p.leaveType] ?? p.leaveType,
        hoursPerHourWorked: String(p.hoursPerHourWorked),
        annualCap: String(p.annualCap),
        carryoverCap: String(p.carryoverCap),
        waitingDays: p.waitingDays,
        tenureTiers: JSON.stringify(p.tenureTiers),
        active: true,
        updatedAt: now,
      });
    }
    return (await db.select().from(leavePolicies)) as PolicyRow[];
  }
  return rows;
}

export async function getActivePolicies(): Promise<AccrualPolicy[]> {
  return (await getPolicyRows()).filter((r) => r.active).map(rowToPolicy);
}

export async function updatePolicy(
  leaveType: string,
  fields: Partial<{
    label: string;
    hoursPerHourWorked: number;
    annualCap: number;
    carryoverCap: number;
    waitingDays: number;
    tenureTiers: TenureTier[];
    active: boolean;
  }>,
): Promise<void> {
  await ensureDb();
  const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (fields.label !== undefined) patch.label = fields.label;
  if (fields.hoursPerHourWorked !== undefined) patch.hoursPerHourWorked = String(fields.hoursPerHourWorked);
  if (fields.annualCap !== undefined) patch.annualCap = String(fields.annualCap);
  if (fields.carryoverCap !== undefined) patch.carryoverCap = String(fields.carryoverCap);
  if (fields.waitingDays !== undefined) patch.waitingDays = fields.waitingDays;
  if (fields.tenureTiers !== undefined) patch.tenureTiers = JSON.stringify(fields.tenureTiers);
  if (fields.active !== undefined) patch.active = fields.active;
  await db.update(leavePolicies).set(patch).where(eq(leavePolicies.leaveType, leaveType));
}

// ── Worked hours ──────────────────────────────────────────────────────────────
/** One user's completed JobTread entries → org-local, per-day buckets. Open
 *  (un-clocked-out) entries have no duration and are skipped. */
export async function fetchWorkedEntries(jtUserId: string): Promise<WorkedBucketEntry[]> {
  if (!hasGrant()) throw new Error("JT_GRANT_KEY is not set.");
  const entries = await getUserTimeEntries(getPaveConfig(), jtUserId);
  const out: WorkedBucketEntry[] = [];
  for (const e of entries) {
    if (!e.endedAt) continue; // still running — no hours yet
    const start = Date.parse(e.startedAt);
    const end = Date.parse(e.endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const localDate = jtIsoToOrgLocal(e.startedAt).slice(0, 10);
    if (!localDate) continue;
    out.push({
      localDate,
      hours: round2((end - start) / 3_600_000),
      isLeave: LEAVE_JOB_IDS.has(e.jobId) || LEAVE_COST_CODES.has(normCode(e.costCode)),
    });
  }
  return out;
}

// ── Accrual run ───────────────────────────────────────────────────────────────
export interface AccrualLine {
  employeeId: string;
  name: string;
  leaveType: LeaveType;
  period: string;
  workedHours: number;
  rate: number;
  hours: number; // granted this period
}

export interface AccrualResult {
  committed: boolean;
  throughPeriod: string;
  lines: AccrualLine[];
  totalsByType: Record<string, number>;
  skipped: Array<{ employeeId: string; name: string; reason: string }>;
}

function todayLocalDate(): string {
  return jtIsoToOrgLocal(new Date().toISOString()).slice(0, 10) || new Date().toISOString().slice(0, 10);
}

/** The pay periods to accrue for one employee: every COMPLETED period after the
 *  last one already accrued (or from hire / first worked period on a first run),
 *  up to and including `throughPeriod`. A period counts as completed only once
 *  its end date has passed. */
function periodsToAccrue(
  lastAccrued: string,
  hireDate: string,
  entries: WorkedBucketEntry[],
  throughPeriod: string,
  today: string,
): string[] {
  let start: string;
  if (lastAccrued) {
    start = nextPeriodId(lastAccrued);
  } else if (hireDate) {
    start = periodIdForDate(hireDate);
  } else {
    const earliest = entries.reduce((min, e) => (!min || e.localDate < min ? e.localDate : min), "");
    if (!earliest) return [];
    start = periodIdForDate(earliest);
  }
  const out: string[] = [];
  let p = start;
  for (let i = 0; i < MAX_PERIODS_PER_EMPLOYEE; i++) {
    if (p > throughPeriod) break;
    if (periodBounds(p).end >= today) break; // not finished yet
    out.push(p);
    p = nextPeriodId(p);
  }
  return out;
}

interface LedgerRow {
  employeeId: string;
  leaveType: string;
  kind: string;
  hours: string;
  period: string;
  createdAt: string;
}

/**
 * Run accrual for every eligible employee, from where each left off up through
 * the last completed pay period (or `throughPeriod` if given). `commit=false`
 * previews without writing. Idempotent: committed accrual rows carry a unique
 * (employee, type, period) key, so re-running never double-credits.
 */
export async function runAccrual(opts: {
  commit: boolean;
  throughPeriod?: string;
  actor?: string;
}): Promise<AccrualResult> {
  await ensureDb();
  const today = todayLocalDate();
  const cap = opts.throughPeriod?.trim() || periodIdForDate(today); // clamp; per-employee loop excludes unfinished periods
  const policies = await getActivePolicies();
  const roster = accruingEmployees(await fetchRoster());

  const lines: AccrualLine[] = [];
  const skipped: AccrualResult["skipped"] = [];
  const totalsByType: Record<string, number> = {};

  // Existing accrual totals per employee×type×year, so the annual cap is
  // honoured across periods within a run.
  const allTx = (await db.select().from(leaveTransactions)) as LedgerRow[];
  const yearTotals = new Map<string, number>(); // `${emp}|${type}|${year}` -> hrs
  const lastAccrued = new Map<string, string>(); // `${emp}|${type}` -> latest period
  for (const t of allTx) {
    if (t.kind !== "accrual") continue;
    const year = t.period.slice(0, 4);
    const yk = `${t.employeeId}|${t.leaveType}|${year}`;
    yearTotals.set(yk, (yearTotals.get(yk) ?? 0) + Number(t.hours));
    const k = `${t.employeeId}|${t.leaveType}`;
    if (t.period > (lastAccrued.get(k) ?? "")) lastAccrued.set(k, t.period);
  }

  const toInsert: Array<{ employeeId: string; leaveType: LeaveType; period: string; hours: number }> = [];

  for (const emp of roster) {
    let entries: WorkedBucketEntry[];
    try {
      entries = await fetchWorkedEntries(emp.jtUserId);
    } catch (e) {
      skipped.push({ employeeId: emp.employeeId, name: emp.name, reason: e instanceof Error ? e.message : "hours fetch failed" });
      continue;
    }
    for (const policy of policies) {
      const k = `${emp.employeeId}|${policy.leaveType}`;
      const periods = periodsToAccrue(lastAccrued.get(k) ?? "", emp.hireDate, entries, cap, today);
      for (const period of periods) {
        const worked = workedHoursInPeriod(entries, period);
        const asOf = periodBounds(period).end;
        const rate = resolveAccrualRate(policy, emp.hireDate, asOf);
        const year = period.slice(0, 4);
        const yk = `${emp.employeeId}|${policy.leaveType}|${year}`;
        const accruedThisYear = yearTotals.get(yk) ?? 0;
        const hours = accrualForPeriod({ rate, workedHours: worked, accruedThisYear, annualCap: policy.annualCap });
        if (hours <= 0) continue;
        yearTotals.set(yk, accruedThisYear + hours);
        lines.push({ employeeId: emp.employeeId, name: emp.name, leaveType: policy.leaveType, period, workedHours: worked, rate, hours });
        totalsByType[policy.leaveType] = round2((totalsByType[policy.leaveType] ?? 0) + hours);
        toInsert.push({ employeeId: emp.employeeId, leaveType: policy.leaveType, period, hours });
      }
    }
  }

  if (opts.commit && toInsert.length) {
    const now = new Date().toISOString();
    for (const row of toInsert) {
      await db
        .insert(leaveTransactions)
        .values({
          employeeId: row.employeeId,
          leaveType: row.leaveType,
          kind: "accrual",
          hours: String(row.hours),
          period: row.period,
          note: "",
          createdBy: opts.actor ?? "accrual",
          createdAt: now,
        })
        .onConflictDoNothing();
    }
    // Recompute affected balances from the ledger (authoritative).
    const affected = new Map<string, { employeeId: string; leaveType: LeaveType; jtUserId: string }>();
    for (const row of toInsert) {
      affected.set(`${row.employeeId}|${row.leaveType}`, {
        employeeId: row.employeeId,
        leaveType: row.leaveType,
        jtUserId: roster.find((e) => e.employeeId === row.employeeId)?.jtUserId ?? "",
      });
    }
    for (const a of affected.values()) await recomputeBalance(a.employeeId, a.leaveType, a.jtUserId);
  }

  return { committed: !!opts.commit, throughPeriod: cap, lines, totalsByType, skipped };
}

// ── Balances & ledger ─────────────────────────────────────────────────────────
/** Rebuild one balance row from its ledger (accrual + adjustment − taken). */
export async function recomputeBalance(
  employeeId: string,
  leaveType: LeaveType,
  jtUserId = "",
): Promise<void> {
  await ensureDb();
  const rows = (await db
    .select()
    .from(leaveTransactions)
    .where(and(eq(leaveTransactions.employeeId, employeeId), eq(leaveTransactions.leaveType, leaveType)))) as LedgerRow[];
  let accrued = 0;
  let used = 0;
  let through = "";
  for (const r of rows) {
    const h = Number(r.hours) || 0;
    if (r.kind === "accrual") {
      accrued += h;
      if (r.period > through) through = r.period;
    } else if (r.kind === "taken") {
      used += Math.abs(h);
    } else {
      // adjustment: signed — positive adds accrued, negative counts as used
      if (h >= 0) accrued += h;
      else used += Math.abs(h);
    }
  }
  const balance = round2(accrued - used);
  const now = new Date().toISOString();
  const existing = (await db
    .select()
    .from(leaveBalances)
    .where(and(eq(leaveBalances.employeeId, employeeId), eq(leaveBalances.leaveType, leaveType)))) as Array<{ id: number }>;
  if (existing.length) {
    await db
      .update(leaveBalances)
      .set({ accrued: String(round2(accrued)), used: String(round2(used)), balance: String(balance), accruedThroughPeriod: through, jtUserId, updatedAt: now })
      .where(eq(leaveBalances.id, existing[0].id));
  } else {
    await db.insert(leaveBalances).values({
      employeeId,
      jtUserId,
      leaveType,
      accrued: String(round2(accrued)),
      used: String(round2(used)),
      balance: String(balance),
      accruedThroughPeriod: through,
      updatedAt: now,
    });
  }
}

/** Record a manual adjustment or an opening-balance import row, then rebuild the
 *  balance. Positive hours add, negative subtract. */
export async function recordAdjustment(opts: {
  employeeId: string;
  jtUserId?: string;
  leaveType: LeaveType;
  hours: number;
  note: string;
  actor: string;
}): Promise<void> {
  await ensureDb();
  await db.insert(leaveTransactions).values({
    employeeId: opts.employeeId,
    leaveType: opts.leaveType,
    kind: "adjustment",
    hours: String(round2(opts.hours)),
    period: "",
    note: opts.note,
    createdBy: opts.actor,
    createdAt: new Date().toISOString(),
  });
  await recomputeBalance(opts.employeeId, opts.leaveType, opts.jtUserId ?? "");
}

// ── Sync / retry (reconciliation) ─────────────────────────────────────────────
/** Approved leave requests that never made it to JobTread: `jtEntryId` blank,
 *  or an EXPIRED post claim (a post that died part-way). An ACTIVE claim is
 *  left out — that post is still running. Enriched with the employee name
 *  (best-effort). */
export async function listUnsyncedLeave(): Promise<Array<Record<string, unknown>>> {
  await ensureDb();
  const rows = (await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.status, "approved"), claimable()))) as Array<Record<string, unknown>>;
  let roster: RosterEmployee[] = [];
  try {
    roster = await fetchRoster();
  } catch {
    roster = [];
  }
  const nameById = new Map(roster.map((r) => [r.employeeId, r.name]));
  return rows
    .map(
      (r): Record<string, unknown> => ({
        ...r,
        jtEntryId: realEntryId(String(r.jtEntryId ?? "")), // an expired claim reads as not posted
        name: nameById.get(String(r.employeeId)) ?? "",
      }),
    )
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Re-attempt the JobTread post for one already-approved request. The balance
 *  was decremented at approval, so this only (re)creates the JobTread entry and
 *  links it back — never touches the balance. */
export async function retryLeavePost(
  requestId: number,
): Promise<{ ok: true; jtPosted: boolean; jtStatus: string; jtError?: string } | { ok: false; error: string }> {
  await ensureDb();
  const [req] = (await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.id, requestId))) as Array<{
    id: number;
    employeeId: string;
    jtUserId: string;
    leaveType: string;
    startDate: string;
    hours: string;
    status: string;
    jtEntryId: string;
  }>;
  if (!req) return { ok: false, error: "Request not found." };
  if (req.status !== "approved") return { ok: false, error: `Request is ${req.status}, not approved.` };
  if (leavePostState(req.jtEntryId) === "posted") return { ok: true, jtPosted: true, jtStatus: "already posted" };
  // An active claim is refused; an expired one (process died mid-post) is taken over.
  const token = await claimLeavePost(req.id);
  if (!token) return { ok: false, error: POST_IN_PROGRESS };

  const post = await postClaimedLeave(req, token, async () => {
    if (!writesEnabled()) return "";
    const roster = await fetchRoster().catch(() => [] as RosterEmployee[]);
    const emp = roster.find((e) => e.employeeId === req.employeeId);
    return (emp?.leavePayType || getLeaveConfig().payType || "").trim();
  });
  return { ok: true, jtPosted: !!post.jtEntryId, jtStatus: post.jtStatus, jtError: post.jtError };
}

// ── The post claim ────────────────────────────────────────────────────────────
// Approve, repost and the time-sync retry can all post the same request to
// JobTread. Two taps, or a tap racing the retry, used to post it twice (and two
// approves wrote two "taken" rows). So a post first CLAIMS the request with one
// conditional UPDATE: `jtEntryId` is set to a claim token only where it is still
// blank, or holds an EXPIRED token. One caller wins; the others are refused.
// The claim is released to the real entry id on success, or back to "" when
// the post fails.
//
// The token carries its own start time — `claim:<ISO instant>` — so whether a
// claim is ACTIVE or EXPIRED is read from the token alone, in SQL (ISO strings
// compare in time order) and in leavePostState below.
const CLAIM_PREFIX = "claim:";
// ponytail: time-based expiry. A process killed after JobTread created the
// entry but before it was recorded can still double-post on takeover; a
// JobTread lookup by the entry note would close that.
export const CLAIM_STALE_MS = 10 * 60_000;
const POST_IN_PROGRESS = "A JobTread post for this request is already in progress. Refresh in a minute.";

/** A fresh claim token, stamped with when it was taken. */
function newClaimToken(now = new Date()): string {
  return CLAIM_PREFIX + now.toISOString();
}

/**
 * What a request's `jtEntryId` says about its JobTread post:
 *   "unposted"       blank — never posted, or a failed post released its claim
 *   "active-claim"   a post is running now; leave it alone
 *   "expired-claim"  a post started and never finished; treat as not posted
 *   "posted"         a real JobTread time entry id
 * A claim token whose time cannot be read counts as expired.
 */
export function leavePostState(
  jtEntryId: string,
  now = Date.now(),
): "unposted" | "active-claim" | "expired-claim" | "posted" {
  if (!jtEntryId) return "unposted";
  if (!jtEntryId.startsWith(CLAIM_PREFIX)) return "posted";
  const at = Date.parse(jtEntryId.slice(CLAIM_PREFIX.length));
  return Number.isFinite(at) && now - at < CLAIM_STALE_MS ? "active-claim" : "expired-claim";
}

/** The real JobTread entry id, or "" for blank and for any claim token. */
function realEntryId(jtEntryId: string): string {
  return leavePostState(jtEntryId) === "posted" ? jtEntryId : "";
}

/** SQL: `jtEntryId` is blank, or holds an expired claim token. */
function claimable(now = new Date()) {
  const expiredBefore = newClaimToken(new Date(now.getTime() - CLAIM_STALE_MS));
  return or(
    eq(leaveRequests.jtEntryId, ""),
    and(like(leaveRequests.jtEntryId, `${CLAIM_PREFIX}%`), lt(leaveRequests.jtEntryId, expiredBefore)),
  );
}

/** Claim an APPROVED request for posting. The token when this caller won it, else null. */
async function claimLeavePost(id: number): Promise<string | null> {
  const now = new Date();
  const token = newClaimToken(now);
  const won = (await db
    .update(leaveRequests)
    .set({ jtEntryId: token, updatedAt: now.toISOString() })
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.status, "approved"), claimable(now)))
    .returning({ id: leaveRequests.id })) as Array<{ id: number }>;
  return won.length > 0 ? token : null;
}

/**
 * Post a CLAIMED request and release the claim: to the new entry id (stamped on
 * the request and its "taken" ledger row), or back to "" when nothing posted.
 * A throw releases the claim too, so the request can be retried. The release
 * matches THIS caller's token only, so a claim taken over after expiry is never
 * released by the caller it replaced.
 */
async function postClaimedLeave(
  req: { id: number; employeeId: string; jtUserId: string; leaveType: string; startDate: string; hours: string },
  token: string,
  payType: () => Promise<string>,
  takenId?: number,
): Promise<{ jtEntryId: string; jtStatus: string; jtError?: string }> {
  let jtEntryId = "";
  try {
    const post = await postApprovedLeaveToJobTread(req, await payType());
    jtEntryId = post.jtEntryId;
    if (jtEntryId) {
      await db
        .update(leaveTransactions)
        .set({ jtEntryId })
        .where(
          takenId !== undefined
            ? eq(leaveTransactions.id, takenId)
            : and(
                eq(leaveTransactions.employeeId, req.employeeId),
                eq(leaveTransactions.leaveType, req.leaveType),
                eq(leaveTransactions.kind, "taken"),
                eq(leaveTransactions.note, `request #${req.id}`),
              ),
        );
    }
    return post;
  } finally {
    await db
      .update(leaveRequests)
      .set({ jtEntryId, updatedAt: new Date().toISOString() })
      .where(and(eq(leaveRequests.id, req.id), eq(leaveRequests.jtEntryId, token)));
  }
}

export async function listBalances(): Promise<Array<Record<string, unknown>>> {
  await ensureDb();
  return (await db.select().from(leaveBalances)) as Array<Record<string, unknown>>;
}

// ── TSheets / QuickBooks balance import ───────────────────────────────────────
// QuickBooks is where sick and PTO really live; TSheets exports the balances as
// a CSV. The import treats those numbers as authoritative: for each employee it
// writes ONE signed `adjustment` ledger row per leave type — the difference
// between the CSV number and the companion balance — so the balance lands
// exactly on the CSV value while the ledger keeps its full history. Re-importing
// the same file is a no-op (every delta is 0). Companion DB only; nothing is
// written to JobTread.

/** Remembered CSV-line → employee mappings ("" = always skip that line). */
export async function getImportAliases(): Promise<Record<string, string>> {
  await ensureDb();
  const rows = (await db.select().from(leaveImportAliases)) as Array<{ csvKey: string; employeeId: string }>;
  const out: Record<string, string> = {};
  for (const r of rows) out[r.csvKey] = r.employeeId ?? "";
  return out;
}

/** Persist the manual mappings the office made on the review screen. */
export async function saveImportAliases(map: Record<string, string>, actor: string): Promise<void> {
  await ensureDb();
  const now = new Date().toISOString();
  for (const [csvKey, employeeId] of Object.entries(map)) {
    const key = csvKey.trim().toLowerCase();
    if (!key) continue;
    await db
      .insert(leaveImportAliases)
      .values({ csvKey: key, employeeId: employeeId.trim(), createdBy: actor, updatedAt: now })
      .onConflictDoUpdate({
        target: leaveImportAliases.csvKey,
        set: { employeeId: employeeId.trim(), createdBy: actor, updatedAt: now },
      });
  }
}

/** Parse the CSV and diff it against the current balances — no writes. */
export async function previewBalanceImport(opts: {
  csv: string;
  overrides?: Record<string, string>;
}): Promise<ImportPlan & { roster: RosterEmployee[] }> {
  const parsed = parseBalanceCsv(opts.csv);
  const [roster, balances, aliases] = await Promise.all([
    fetchRoster(),
    listBalances(),
    getImportAliases(),
  ]);
  // Anyone not clearly inactive — a balance import needs no JobTread link, so
  // this is deliberately looser than accruingEmployees().
  const active = roster.filter((e) => e.employeeId && !/inactive|terminat|former|left/i.test(e.status));
  const current = new Map<string, number>();
  for (const b of balances) {
    current.set(`${String(b.employeeId)}|${String(b.leaveType)}`, Number(b.balance) || 0);
  }
  const plan = buildImportPlan({
    parsed,
    roster: active.map((e) => ({ employeeId: e.employeeId, name: e.name, email: e.email, jtUserId: e.jtUserId })),
    currentBalance: (employeeId, leaveType) => current.get(`${employeeId}|${leaveType}`) ?? 0,
    // Saved aliases first, then whatever the office just chose on screen.
    overrides: { ...aliases, ...(opts.overrides ?? {}) },
  });
  return { ...plan, roster: active };
}

export interface ImportResult {
  applied: number; // adjustment rows written
  employees: number; // employees whose balance moved
  totalsByType: Record<string, number>; // net hours added per leave type
  plan: ImportPlan;
}

/** Apply the plan: one adjustment per changed (employee × leave type). */
export async function applyBalanceImport(opts: {
  csv: string;
  overrides?: Record<string, string>;
  label?: string; // e.g. the file name, so the ledger says where it came from
  actor: string;
}): Promise<ImportResult> {
  const plan = await previewBalanceImport({ csv: opts.csv, overrides: opts.overrides });
  const source = (opts.label ?? "").trim() || `TSheets export ${new Date().toISOString().slice(0, 10)}`;
  const totalsByType: Record<string, number> = {};
  let applied = 0;
  const touched = new Set<string>();
  for (const row of plan.rows) {
    if (row.status !== "change" || !row.employeeId) continue;
    for (const c of row.changes) {
      if (Math.abs(c.delta) < 0.01) continue;
      await recordAdjustment({
        employeeId: row.employeeId,
        jtUserId: row.jtUserId,
        leaveType: c.leaveType,
        hours: c.delta,
        note: `QuickBooks balance import (${source}) — set to ${c.target} hr`,
        actor: opts.actor,
      });
      totalsByType[c.leaveType] = round2Import((totalsByType[c.leaveType] ?? 0) + c.delta);
      applied++;
      touched.add(row.employeeId);
    }
  }
  // Remember any manual mapping that was used, so the next file matches itself.
  if (opts.overrides && Object.keys(opts.overrides).length) {
    await saveImportAliases(opts.overrides, opts.actor);
  }
  return { applied, employees: touched.size, totalsByType, plan };
}

export async function listLedger(employeeId: string): Promise<Array<Record<string, unknown>>> {
  await ensureDb();
  const rows = (await db
    .select()
    .from(leaveTransactions)
    .where(eq(leaveTransactions.employeeId, employeeId))) as Array<Record<string, unknown>>;
  return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** One employee's current balances, one entry per active leave type (0 if the
 *  employee has no ledger yet). For the field self-service view. */
export async function balancesForEmployee(
  employeeId: string,
): Promise<Array<{ leaveType: LeaveType; balance: number; accrued: number; used: number }>> {
  await ensureDb();
  const rows = (await db
    .select()
    .from(leaveBalances)
    .where(eq(leaveBalances.employeeId, employeeId))) as Array<{
    leaveType: string;
    balance: string;
    accrued: string;
    used: string;
  }>;
  const byType = new Map(rows.map((r) => [r.leaveType, r]));
  const policies = await getActivePolicies();
  return policies.map((p) => {
    const r = byType.get(p.leaveType);
    return {
      leaveType: p.leaveType,
      balance: r ? Number(r.balance) || 0 : 0,
      accrued: r ? Number(r.accrued) || 0 : 0,
      used: r ? Number(r.used) || 0 : 0,
    };
  });
}

// ── Requests (self-service) ───────────────────────────────────────────────────
export async function createLeaveRequest(opts: {
  employeeId: string;
  jtUserId: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  hours: number;
  note: string;
  actor: string;
}): Promise<{ id: number }> {
  await ensureDb();
  const now = new Date().toISOString();
  const [row] = await db
    .insert(leaveRequests)
    .values({
      employeeId: opts.employeeId,
      jtUserId: opts.jtUserId,
      leaveType: opts.leaveType,
      startDate: opts.startDate,
      endDate: opts.endDate,
      hours: String(round2(opts.hours)),
      note: opts.note,
      status: "pending",
      createdBy: opts.actor,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return { id: (row as { id: number }).id };
}

/**
 * Best-effort: email the office that a new time-off request was submitted.
 * Sends via the Apps Script `emailTimeOffRequest` action (Apps Script holds the
 * Gmail grant; the Assistant has no mail client). NEVER throws — the request is
 * already stored by the time this runs, so a mail hiccup must not surface as a
 * failed submission. Returns whether the notice was sent, for logging only.
 */
export async function notifyOfficeOfLeaveRequest(opts: {
  employeeName: string;
  employeeEmail: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  hours: number;
  note: string;
}): Promise<boolean> {
  try {
    const res = (await callAppsScriptOrThrow({
      action: "emailTimeOffRequest",
      employeeName: opts.employeeName,
      employeeEmail: opts.employeeEmail,
      leaveType: opts.leaveType,
      startDate: opts.startDate,
      endDate: opts.endDate,
      hours: opts.hours,
      note: opts.note,
    })) as { ok?: boolean };
    return res?.ok === true;
  } catch {
    return false;
  }
}

export async function listRequests(filter: {
  employeeId?: string;
  status?: string;
}): Promise<Array<Record<string, unknown>>> {
  await ensureDb();
  const rows = (await db.select().from(leaveRequests)) as Array<Record<string, unknown>>;
  return rows
    .filter((r) => (filter.employeeId ? r.employeeId === filter.employeeId : true))
    .filter((r) => (filter.status ? r.status === filter.status : true))
    // A claim token is not a JobTread entry; don't show it as "posted".
    .map((r): Record<string, unknown> => ({ ...r, jtEntryId: realEntryId(String(r.jtEntryId ?? "")) }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * Approve or deny a pending request. Approving records a `taken` ledger row
 * (negative hours) and rebuilds the balance — the companion balance is the
 * truth for PTO/sick. Posting the approved leave to JobTread as a time entry is
 * a separate, gated step (a later phase); `jtEntryId` stays empty until then.
 */
export interface DecideResult {
  ok: true;
  jtPosted: boolean;
  jtEntryId: string;
  jtStatus: string; // human-readable: "posted", "not posted (writes off)", …
  jtError?: string;
}

/** Resolve the JobTread pay type for one employee's leave post. Order: the
 *  per-employee roster "Leave Pay Type" wins (JT pay types are per-worker), else
 *  the by-leave-type default (PTO → "Paid time off", Sick → "Sick Pay"), else
 *  the optional org-wide LEAVE_PAY_TYPE. Best-effort roster read — a roster
 *  hiccup just falls through to the by-leave-type default. */
async function resolveLeavePayType(employeeId: string, leaveType: LeaveType): Promise<string> {
  const cfg = getLeaveConfig();
  const roster = await fetchRoster().catch(() => [] as RosterEmployee[]);
  const emp = roster.find((e) => e.employeeId === employeeId);
  return (emp?.leavePayType || cfg.payTypeByLeave[leaveType] || cfg.payType || "").trim();
}

/** Post an approved leave block to JobTread as one time entry, honouring both
 *  the master write gate and whether the leave mapping is configured. Never
 *  throws — a failure is reported so the approval (and the already-decremented
 *  balance) still stands. */
async function postApprovedLeaveToJobTread(
  req: {
    id: number;
    jtUserId: string;
    leaveType: string;
    startDate: string;
    hours: string;
  },
  payType: string,
): Promise<{ jtEntryId: string; jtStatus: string; jtError?: string }> {
  const leaveType = req.leaveType as LeaveType;
  if (!writesEnabled()) return { jtEntryId: "", jtStatus: "not posted (writes off)" };
  if (!leavePostingReady(leaveType)) return { jtEntryId: "", jtStatus: "not posted (leave mapping not configured)" };
  if (!hasGrant()) return { jtEntryId: "", jtStatus: "not posted (no JobTread grant)" };
  if (!req.jtUserId) return { jtEntryId: "", jtStatus: "not posted (employee not linked to JobTread)" };
  if (!payType) return { jtEntryId: "", jtStatus: "not posted (no Leave Pay Type set for this employee)" };
  // One entry starting at 8:00 local on the start date, spanning the requested
  // hours. Multi-day requests post as a single block on the start date — split
  // the request if a day-by-day breakdown is needed.
  const startedAt = orgLocalToJtIso(`${req.startDate}T08:00:00`);
  if (!startedAt) return { jtEntryId: "", jtStatus: "not posted (no valid start date)" };
  const hours = Number(req.hours) || 0;
  const endedAt = new Date(Date.parse(startedAt) + hours * 3_600_000).toISOString();
  const cfg = getLeaveConfig();
  try {
    const { id } = await createTimeEntry(getPaveConfig(), {
      userId: req.jtUserId,
      jobId: cfg.jobId,
      costItemId: cfg.costItemId[leaveType],
      startedAt,
      endedAt,
      type: payType, // per-employee pay type → posts at their real rate
      notes: `Approved ${leaveType} — request #${req.id}`,
      isApproved: true, // already office-approved, so it counts for payroll
    });
    return { jtEntryId: id, jtStatus: "posted" };
  } catch (e) {
    const jtError = e instanceof Error ? e.message : "Unknown error";
    return { jtEntryId: "", jtStatus: "JobTread error: " + jtError, jtError };
  }
}

export async function decideLeaveRequest(opts: {
  id: number;
  approve: boolean;
  actor: string;
}): Promise<DecideResult | { ok: false; error: string }> {
  await ensureDb();
  const [req] = (await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.id, opts.id))) as Array<{
    id: number;
    employeeId: string;
    jtUserId: string;
    leaveType: string;
    startDate: string;
    hours: string;
    status: string;
  }>;
  if (!req) return { ok: false, error: "Request not found." };
  if (req.status !== "pending") return { ok: false, error: `Request already ${req.status}.` };

  // The decision is a CLAIM: one conditional UPDATE moves the request off
  // "pending". A second approve (double tap, two office screens) matches no row
  // and is refused, so it never writes a second "taken" row or a second post.
  const now = new Date().toISOString();
  const pending = and(eq(leaveRequests.id, opts.id), eq(leaveRequests.status, "pending"));
  const decided = { decidedBy: opts.actor, decidedAt: now, updatedAt: now };
  if (!opts.approve) {
    const won = (await db
      .update(leaveRequests)
      .set({ status: "denied", ...decided })
      .where(pending)
      .returning({ id: leaveRequests.id })) as Array<{ id: number }>;
    if (!won.length) return { ok: false, error: "Request was already decided." };
    return { ok: true, jtPosted: false, jtEntryId: "", jtStatus: "" };
  }
  const token = newClaimToken();
  const won = (await db
    .update(leaveRequests)
    .set({ status: "approved", ...decided, jtEntryId: token })
    .where(pending)
    .returning({ id: leaveRequests.id })) as Array<{ id: number }>;
  if (!won.length) return { ok: false, error: "Request was already decided." };

  // Record the "taken" ledger row + rebuild the balance FIRST — the companion
  // balance is the truth for PTO/sick and must not depend on the JobTread post.
  // If that fails, the claim is undone: the request goes back to pending.
  const hours = Number(req.hours) || 0;
  let takenId: number | undefined;
  try {
    const [taken] = (await db
      .insert(leaveTransactions)
      .values({
        employeeId: req.employeeId,
        leaveType: req.leaveType,
        kind: "taken",
        hours: String(round2(-Math.abs(hours))), // stored negative
        period: "",
        note: `request #${req.id}`,
        createdBy: opts.actor,
        createdAt: now,
      })
      .returning()) as Array<{ id: number }>;
    takenId = taken.id;
    await recomputeBalance(req.employeeId, req.leaveType as LeaveType, req.jtUserId);
  } catch (e) {
    if (takenId !== undefined) await db.delete(leaveTransactions).where(eq(leaveTransactions.id, takenId));
    await db
      .update(leaveRequests)
      .set({ status: "pending", decidedBy: "", decidedAt: "", jtEntryId: "", updatedAt: new Date().toISOString() })
      .where(and(eq(leaveRequests.id, opts.id), eq(leaveRequests.jtEntryId, token)));
    await recomputeBalance(req.employeeId, req.leaveType as LeaveType, req.jtUserId).catch(() => {});
    throw e;
  }

  // Then post to JobTread (gated + configured). A failure never unwinds the
  // approval — it's surfaced so the office can retry the post later. The pay
  // type (per-employee → by-leave-type default → org fallback) is only read
  // when a JobTread post will actually be attempted.
  const post = await postClaimedLeave(
    req,
    token,
    async () => (writesEnabled() ? resolveLeavePayType(req.employeeId, req.leaveType as LeaveType) : ""),
    takenId,
  );

  return { ok: true, jtPosted: !!post.jtEntryId, jtEntryId: post.jtEntryId, jtStatus: post.jtStatus, jtError: post.jtError };
}

/**
 * Retry the JobTread post for an already-APPROVED request that never landed a
 * time entry (writes were off, no pay type, or JT was down at approval time).
 * Refuses if the request isn't approved or already has a JT entry. The balance
 * is left alone — approval already recorded the "taken" hours; this only creates
 * the missing JobTread entry and stamps its id on the request + ledger row.
 */
export async function repostLeaveRequest(opts: {
  id: number;
  actor: string;
}): Promise<DecideResult | { ok: false; error: string }> {
  await ensureDb();
  const [req] = (await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.id, opts.id))) as Array<{
    id: number;
    employeeId: string;
    jtUserId: string;
    leaveType: string;
    startDate: string;
    hours: string;
    status: string;
    jtEntryId: string;
  }>;
  if (!req) return { ok: false, error: "Request not found." };
  if (req.status !== "approved") {
    return { ok: false, error: `Only approved requests can be posted (this one is ${req.status}).` };
  }
  if (leavePostState(req.jtEntryId) === "posted") return { ok: false, error: "Already posted to JobTread." };
  // An active claim is refused; an expired one (process died mid-post) is taken over.
  const token = await claimLeavePost(req.id);
  if (!token) return { ok: false, error: POST_IN_PROGRESS };

  const post = await postClaimedLeave(req, token, async () =>
    writesEnabled() ? resolveLeavePayType(req.employeeId, req.leaveType as LeaveType) : "",
  );
  return { ok: true, jtPosted: !!post.jtEntryId, jtEntryId: post.jtEntryId, jtStatus: post.jtStatus, jtError: post.jtError };
}

/**
 * Cleanly delete a request and propagate to JobTread. For an APPROVED request
 * this (1) deletes its JobTread time entry if one was posted, (2) removes the
 * "taken" ledger row and rebuilds the balance (handing the hours back), then
 * (3) removes the request row. Pending/denied requests carry no ledger row or
 * JT entry, so they're simply removed. If the JobTread delete fails the whole
 * op aborts and NOTHING local changes — so a live JT entry is never orphaned
 * without its local record. Never throws.
 */
export async function deleteLeaveRequest(opts: {
  id: number;
  actor: string;
}): Promise<{ ok: true; jtDeleted: boolean; leaveType: string } | { ok: false; error: string }> {
  await ensureDb();
  const [req] = (await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.id, opts.id))) as Array<{
    id: number;
    employeeId: string;
    jtUserId: string;
    leaveType: string;
    status: string;
    jtEntryId: string;
  }>;
  if (!req) return { ok: false, error: "Request not found." };
  // A post running now must finish first. An expired claim never recorded a
  // JobTread entry, so it is treated as not posted: there is no id to delete.
  const postState = leavePostState(req.jtEntryId);
  if (postState === "active-claim") return { ok: false, error: POST_IN_PROGRESS };
  const jtEntryId = postState === "posted" ? req.jtEntryId : "";

  // 1) JobTread first — if this fails, bail before touching anything local so a
  //    live time entry is never left orphaned.
  let jtDeleted = false;
  if (jtEntryId) {
    if (!hasGrant()) {
      return { ok: false, error: "No JobTread grant configured — cannot delete the linked time entry." };
    }
    try {
      await deleteTimeEntry(getPaveConfig(), jtEntryId);
      jtDeleted = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      return { ok: false, error: `Couldn't delete the JobTread time entry (${msg}). Nothing was changed — fix it in JobTread, then try again.` };
    }
  }

  // 2) Reverse the ledger (an approved request has one negative "taken" row) and
  //    rebuild the balance so the hours are returned. Preserve jtUserId.
  await db
    .delete(leaveTransactions)
    .where(
      and(
        eq(leaveTransactions.employeeId, req.employeeId),
        eq(leaveTransactions.leaveType, req.leaveType),
        eq(leaveTransactions.kind, "taken"),
        eq(leaveTransactions.note, `request #${req.id}`),
      ),
    );
  await recomputeBalance(req.employeeId, req.leaveType as LeaveType, req.jtUserId);

  // 3) Remove the request row.
  await db.delete(leaveRequests).where(eq(leaveRequests.id, req.id));

  return { ok: true, jtDeleted, leaveType: req.leaveType };
}
