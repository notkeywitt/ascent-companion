import { blob, sqliteTable, integer, primaryKey, real, text } from "drizzle-orm/sqlite-core";

/**
 * RFIs — assistant-owned (JobTread has no RFI object). Linked to a JobTread job
 * by its id.
 */
export const rfis = sqliteTable("rfis", {
  id: integer("id").primaryKey({ autoIncrement: true }), // display "RFI #<id>"
  jobId: text("job_id").notNull(), // JobTread job id
  subject: text("subject").notNull(),
  question: text("question").notNull().default(""),
  status: text("status").notNull().default("open"), // open | answered | closed
  assignee: text("assignee").notNull().default(""), // vendor name
  dueDate: text("due_date").notNull().default(""), // YYYY-MM-DD
  dateSent: text("date_sent").notNull().default(""), // YYYY-MM-DD
  dateAnswered: text("date_answered").notNull().default(""), // YYYY-MM-DD
  answer: text("answer").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type Rfi = typeof rfis.$inferSelect;
export type NewRfi = typeof rfis.$inferInsert;

/**
 * Feature requests — coworkers request panel updates. Global (not job-scoped).
 */
export const featureRequests = sqliteTable("feature_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  requester: text("requester").notNull().default(""),
  status: text("status").notNull().default("open"), // open | planned | done | declined
  // The /queue skill's two fields. pushThrough: the express lane — /queue does
  // this request first and ships it alone. result: what /queue did, written back.
  pushThrough: integer("push_through", { mode: "boolean" }).notNull().default(false),
  result: text("result").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type FeatureRequest = typeof featureRequests.$inferSelect;
export type NewFeatureRequest = typeof featureRequests.$inferInsert;

/**
 * Extra allowed sign-in emails (on top of the ALLOWED_EMAILS env founders).
 * Each member carries a role and optional per-user view overrides:
 *  - role:       "admin" | "office" | "lead" | "field" — the base view set (see lib/views).
 *  - viewsAllow: JSON string[] of view ids granted ON TOP of the role.
 *  - viewsDeny:  JSON string[] of view ids removed from the role.
 * Env founders are never in this table and are always treated as "admin".
 * New members added via /admin default to "field" (see the API); the column
 * default of "field" only backfills pre-existing rows created before roles
 * existed — re-grade those on /admin after deploy.
 */
export const allowedUsers = sqliteTable("allowed_users", {
  email: text("email").primaryKey(),
  addedBy: text("added_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  role: text("role").notNull().default("field"), // "admin" | "office" | "lead" | "field" | "bookkeeper"
  viewsAllow: text("views_allow").notNull().default("[]"), // JSON string[]
  viewsDeny: text("views_deny").notNull().default("[]"), // JSON string[]
});

export type AllowedUser = typeof allowedUsers.$inferSelect;

/**
 * The skin an admin set for one person (/admin → Skins). Each set (a new
 * `updatedAt`) switches every device they sign in on ONCE; they can change it
 * after in Appearance. No row = nothing pushed. `palette` is a
 * `Palette` id from src/lib/palette.ts.
 */
export const userSkins = sqliteTable("user_skins", {
  email: text("email").primaryKey(), // lower-cased login email
  palette: text("palette").notNull(),
  setBy: text("set_by").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
});

/**
 * The signed-in email → JobTread identity link, cached out of the Employee
 * roster (Apps Script `timeEntryBootstrap`).
 *
 * WHY THIS TABLE EXISTS — it is a load-time fix, not new data. The roster is
 * the source of truth, but it lives behind the Apps Script web app, and ONE
 * round trip there costs ~3 s of pure Google overhead before the script runs
 * (measured 2026-08-26 with a rejected request). /employee-time used to pay
 * that three times on a single load — its bootstrap, its clock check, and the
 * leave balances — all asking the same question: "who is this person?". The
 * answer changes only when an admin re-links somebody, so it is cached here and
 * refreshed on a TTL (see lib/jtUserLink). A stale row is repaired by the
 * refresh, or immediately by an admin re-link.
 *
 * `employeeId` is the roster row's own id — it lets /api/time-off/me read
 * balances straight from this DB instead of pulling the roster to translate an
 * email.
 */
export const jtUserLinks = sqliteTable("jt_user_links", {
  email: text("email").primaryKey(), // lower-cased login email
  name: text("name").notNull().default(""), // the roster's display name
  jtUserId: text("jt_user_id").notNull().default(""), // "" = on the roster, not linked to JobTread
  jtUserName: text("jt_user_name").notNull().default(""),
  employeeId: text("employee_id").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""), // ISO — drives the TTL refresh
});

export type JtUserLinkRow = typeof jtUserLinks.$inferSelect;

/**
 * DB-editable layer on top of the hardcoded ROLE_VIEWS defaults in lib/views.ts
 * — lets an admin change what a whole role sees (not just one person) from
 * /admin. No row for a role = use the hardcoded default unchanged. "admin" is
 * never given a row here (see lib/views' roleBaseFor) so a bad edit can't lock
 * every admin out of the admin console.
 */
export const roleAccess = sqliteTable("role_access", {
  role: text("role").primaryKey(), // "office" | "lead" | "field"
  viewsAllow: text("views_allow").notNull().default("[]"), // JSON string[], on top of the hardcoded default
  viewsDeny: text("views_deny").notNull().default("[]"), // JSON string[], removed from the hardcoded default
  updatedAt: text("updated_at").notNull().default(""),
});

export type RoleAccessRow = typeof roleAccess.$inferSelect;

/**
 * An admin's edit to one role's side menu (Admin → Access → Side Menu). No row
 * = the shipped menu (RAIL_TOP / BARS in lib/workspaces.ts). It changes what
 * the sidebar lists, never what the role can open — that is role_access.
 * Read fresh on every page render, like page_copy, so a save shows at once.
 */
export const roleMenu = sqliteTable("role_menu", {
  role: text("role").primaryKey(), // "admin" | "office" | "lead" | "field"
  itemsAdd: text("items_add").notNull().default("[]"), // JSON menu keys, added to the top group
  itemsHide: text("items_hide").notNull().default("[]"), // JSON menu keys, taken off the menu
  itemsOrder: text("items_order").notNull().default("[]"), // JSON menu keys, in the admin's order
  updatedAt: text("updated_at").notNull().default(""),
});

/**
 * DB-editable layer on top of the hardcoded defaults in lib/digest/settings.ts
 * — lets an admin turn a check on/off or tune its config from /admin without a
 * redeploy. One row per check id; no row = use the hardcoded default
 * unchanged. `enabled` is nullable (null = no override, not "disabled").
 * `config` is a JSON-encoded PARTIAL override, merged key-by-key over that
 * check's default config (see mergeSettings in lib/digest/overrides.ts) — it
 * is never a wholesale replacement, so an admin edit to one field can't
 * accidentally blank out the rest.
 *
 * Unlike role_access, this is read FRESH on every digest run, not baked into
 * a session at sign-in — the digest's caller is a scheduler with no session
 * at all, so there is nothing to bake it into.
 */
export const digestSettingsOverrides = sqliteTable("digest_settings_overrides", {
  checkId: text("check_id").primaryKey(), // matches DigestCheck.id, e.g. "calendar-events"
  enabled: integer("enabled", { mode: "boolean" }),
  config: text("config"),
  updatedAt: text("updated_at").notNull().default(""),
});

export type DigestSettingsOverrideRow = typeof digestSettingsOverrides.$inferSelect;

/**
 * Assistant-side per-bill workflow flags, keyed by JobTread document id:
 *  - saved:    the "Save" button was clicked and a line write succeeded (auto).
 *  - reviewed: the office explicitly marked the bill reviewed/done (a toggle).
 * Used to show indicators in the coding queue so it's clear at a glance which
 * draft bills have been worked. (Table name kept as "saved_bills" from when it
 * only tracked saves.)
 */
export const savedBills = sqliteTable("saved_bills", {
  docId: text("doc_id").primaryKey(), // JobTread vendorBill document id
  savedAt: text("saved_at").notNull().default(""), // ISO ts of most recent save; "" = never saved
  savedBy: text("saved_by").notNull().default(""), // email, if known
  reviewed: integer("reviewed", { mode: "boolean" }).notNull().default(false), // explicit "reviewed" toggle
  reviewedAt: text("reviewed_at").notNull().default(""), // ISO ts of most recent mark-reviewed
  reviewedBy: text("reviewed_by").notNull().default(""), // email, if known
  // "Needs review" — a companion-owned flag for a bill that needs work the app
  // can't do (a correction to a paid / invoiced / QuickBooks-pushed bill). The
  // note explains the issue. Distinct from `reviewed` above (which means "coding
  // looked at, done") — a bill can be both marked-reviewed AND flagged for a
  // billing correction. Surfaced in the Needs Review queue and as a bill chip.
  needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
  reviewNote: text("review_note").notNull().default(""), // free-text note about the issue
  reviewFlaggedAt: text("review_flagged_at").notNull().default(""), // ISO ts of the most recent flag
  reviewFlaggedBy: text("review_flagged_by").notNull().default(""), // signed-in email, if known
});

export type SavedBill = typeof savedBills.$inferSelect;

/** Accounts Payable: bills whose check the office marked mailed. No row = not mailed. */
export const checkMailed = sqliteTable("check_mailed", {
  docId: text("doc_id").primaryKey(), // JobTread vendorBill document id
  mailedAt: text("mailed_at").notNull().default(""), // ISO ts
  mailedBy: text("mailed_by").notNull().default(""), // signed-in email
});

/**
 * Sunset monthly statement payment cache, keyed by the sheet ExpID ("STMT-…").
 * The /payments view lists Sunset statements and shows what to type at the TSYS
 * hosted page. The payment header (account name, statement #, printed early-pay
 * discount, net) only exists on the statement PDF, so it's model-extracted once
 * (via the listSunsetStatements/extractSunsetStatements Apps Script actions) and
 * cached here. `status`/`paidAt` are companion-owned workflow state — re-reading
 * a statement refreshes the extracted fields but must NEVER reset paid state.
 * Amounts are stored as-printed text to avoid float drift.
 */
export const sunsetStatements = sqliteTable("sunset_statements", {
  expId: text("exp_id").primaryKey(), // sheet ExpID, e.g. "STMT-1a2b3c4d"
  project: text("project").notNull().default(""),
  statementDate: text("statement_date").notNull().default(""), // YYYY-MM-DD or YYYY-MM
  pdfUrl: text("pdf_url").notNull().default(""), // Drive URL of the statement PDF
  accountName: text("account_name").notNull().default(""), // "ASCENT - <token>"
  statementNumber: text("statement_number").notNull().default(""), // top-right #
  total: text("total").notNull().default(""), // statement grand total
  discount: text("discount").notNull().default(""), // printed prompt discount
  net: text("net").notNull().default(""), // total - discount (what you pay)
  extractedAt: text("extracted_at").notNull().default(""), // "" = not yet extracted
  status: text("status").notNull().default("unpaid"), // unpaid | paid
  paidAt: text("paid_at").notNull().default(""),
  paidBy: text("paid_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type SunsetStatement = typeof sunsetStatements.$inferSelect;

/**
 * Office links from a Sunset statement line to the JobTread bill it pays — the
 * "Link" on /payments. A statement prints each invoice under the job account it
 * was rung up on; when the office moves a bill to another job, or the number was
 * misread, the automatic match cannot find it. A link tells the reconcile which
 * bill the line means, whatever job it sits on. One link per statement line.
 *
 * Reconcile metadata only: it never touches the bill, the sheet or Drive. The
 * appscript reconcile (`_sunreconAssignMonth`) applies it before any automatic
 * match. `lineKey` is the line's invoice number normalized the way appscript
 * normalizes it (`sunsetLineKey` in src/lib/sunsetLinks.ts).
 */
export const sunsetStatementLinks = sqliteTable("sunset_statement_links", {
  id: text("id").primaryKey(), // `${statementExpId}|${lineKey}`
  statementExpId: text("statement_exp_id").notNull(),
  lineNumber: text("line_number").notNull(), // as printed on the statement
  lineKey: text("line_key").notNull(),
  docId: text("doc_id").notNull().default(""), // the JobTread bill, when it has one
  invoiceNumber: text("invoice_number").notNull().default(""), // fallback target
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export type SunsetStatementLink = typeof sunsetStatementLinks.$inferSelect;

/**
 * PTO / sick-time accrual — assistant-owned (JobTread has no accrual object).
 * Four tables replace what TSheets did: policy config, per-person balances, an
 * append-only ledger the balances are reconstructable from, and self-service
 * time-off requests. Hours are stored as REAL. Worked hours (the accrual driver)
 * are read live from JobTread time entries — never stored here.
 *
 * One policy row per leave type ("sick", "pto"). `hoursPerHourWorked` is the
 * flat accrual rate (e.g. 1 hr per 30 worked = 0.0333). `tenureTiers` is an
 * empty array today (flat rate); populating it later with
 * [{ afterMonths, hoursPerHourWorked }, …] turns on tiered-by-tenure with no
 * migration. Caps of 0 mean "no cap".
 */
export const leavePolicies = sqliteTable("leave_policies", {
  leaveType: text("leave_type").primaryKey(), // "sick" | "pto"
  label: text("label").notNull().default(""), // display, e.g. "Sick Time"
  hoursPerHourWorked: text("hours_per_hour_worked").notNull().default("0"), // rate as text to avoid float drift
  annualCap: text("annual_cap").notNull().default("0"), // max hrs accrued/yr; 0 = none
  carryoverCap: text("carryover_cap").notNull().default("0"), // max hrs carried to next yr; 0 = none
  waitingDays: integer("waiting_days").notNull().default(0), // days after hire before usage allowed
  tenureTiers: text("tenure_tiers").notNull().default("[]"), // JSON [{afterMonths, hoursPerHourWorked}]
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  updatedAt: text("updated_at").notNull(),
});

export type LeavePolicy = typeof leavePolicies.$inferSelect;

/**
 * Current balance per employee × leave type. Employee is keyed by the roster
 * "Employee ID" (the stable anchor in the Employees sheet); jtUserId is cached
 * for the JobTread post. `accruedThroughPeriod` is the idempotency high-water
 * mark (last pay period accrual has run for, e.g. "2026-07-B"). Unique on
 * (employeeId, leaveType).
 */
export const leaveBalances = sqliteTable("leave_balances", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  employeeId: text("employee_id").notNull(),
  jtUserId: text("jt_user_id").notNull().default(""),
  leaveType: text("leave_type").notNull(), // "sick" | "pto"
  accrued: text("accrued").notNull().default("0"), // lifetime hrs accrued
  used: text("used").notNull().default("0"), // lifetime hrs taken
  balance: text("balance").notNull().default("0"), // current available hrs
  accruedThroughPeriod: text("accrued_through_period").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export type LeaveBalance = typeof leaveBalances.$inferSelect;

/**
 * Append-only ledger — the source of truth balances are rebuildable from.
 * `kind`: "accrual" (period grant), "taken" (leave used), "adjustment" (manual
 * correction / opening-balance import). `hours` is signed: + adds to balance,
 * − subtracts. `period` is the pay-period id for accrual rows (empty otherwise);
 * a partial unique index on (employeeId, leaveType, period) WHERE kind='accrual'
 * makes re-running accrual for a period a no-op. `jtEntryId` links a "taken" row
 * to the JobTread time entry it posted.
 */
export const leaveTransactions = sqliteTable("leave_transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  employeeId: text("employee_id").notNull(),
  leaveType: text("leave_type").notNull(),
  kind: text("kind").notNull(), // "accrual" | "taken" | "adjustment"
  hours: text("hours").notNull().default("0"), // signed
  period: text("period").notNull().default(""), // pay-period id for accrual rows
  note: text("note").notNull().default(""),
  jtEntryId: text("jt_entry_id").notNull().default(""), // linked JT time entry (taken)
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export type LeaveTransaction = typeof leaveTransactions.$inferSelect;

/**
 * Self-service time-off requests. Field employees submit; office approves/denies.
 * On approval a JobTread time entry is created (gated) and its id stored in
 * `jtEntryId`, alongside a "taken" ledger row.
 */
export const leaveRequests = sqliteTable("leave_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  employeeId: text("employee_id").notNull(),
  jtUserId: text("jt_user_id").notNull().default(""),
  leaveType: text("leave_type").notNull(),
  startDate: text("start_date").notNull().default(""), // YYYY-MM-DD
  endDate: text("end_date").notNull().default(""), // YYYY-MM-DD (== start for one day)
  hours: text("hours").notNull().default("0"), // total requested hrs
  note: text("note").notNull().default(""),
  status: text("status").notNull().default("pending"), // pending | approved | denied | cancelled
  decidedBy: text("decided_by").notNull().default(""),
  decidedAt: text("decided_at").notNull().default(""),
  jtEntryId: text("jt_entry_id").notNull().default(""), // JT time entry created on approval
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type LeaveRequest = typeof leaveRequests.$inferSelect;

/**
 * Remembered manual mappings for the TSheets/QuickBooks balance import: a CSV
 * line's key (its username, or its name when there is none) → the roster
 * employee it belongs to. An empty employeeId means "always skip this line"
 * (e.g. a retired duplicate login). Auto-matching by email/name runs first;
 * this table only carries the ones a human had to resolve.
 */
export const leaveImportAliases = sqliteTable("leave_import_aliases", {
  csvKey: text("csv_key").primaryKey(),
  employeeId: text("employee_id").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export type LeaveImportAlias = typeof leaveImportAliases.$inferSelect;

/**
 * Append-only user activity log — powers the Admin → Activity dashboard (who
 * signs in and what they use). Three event kinds:
 *  - "login":  one row per successful Google sign-in (written server-side from
 *    NextAuth's signIn event, so it can't be spoofed by a client).
 *  - "view":   one row per in-app navigation (written by the /api/usage-track
 *    beacon; the email is taken from the session, never trusted from the body).
 *  - "coding": one row per bill-coding save to JobTread (written server-side by
 *    /api/code after a successful write; email from the session). `path` holds
 *    the coded bill's page (`/bill/<docId>`); `detail` holds a JSON array of the
 *    re-codes made (RecodeEntry[] — line, from, to); `viewId` is unused.
 * `viewId` is the gate view the path resolves to (see lib/views), handy for
 * "most-used features" rollups; `path` keeps the raw pathname. Old rows are
 * pruned on each login (see pruneUsageEvents), so the table stays bounded.
 */
export const usageEvents = sqliteTable("usage_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  kind: text("kind").notNull(), // "login" | "view" | "coding"
  path: text("path").notNull().default(""), // raw pathname (view + coding events)
  viewId: text("view_id").notNull().default(""), // resolved gate view id, if any
  detail: text("detail").notNull().default(""), // JSON RecodeEntry[] for coding events
  createdAt: text("created_at").notNull(), // ISO timestamp
});

export type UsageEvent = typeof usageEvents.$inferSelect;

/**
 * RETIRED 2026-12-02, with labor_rate_catalog below: nothing reads or writes
 * either table. The Labor Rates Map (labor_rates_map) sets each job's rates, and
 * the Labor page adds a pay type at the map rate when an employee lacks one.
 * The rows stay so nothing is lost; drop both with `copyThenDrop` if wanted.
 *
 * Labor-rate GROUPS — a group is usually a project ("Berger Bunkhouse", "Ferron").
 * A group's name is prepended to each of its rates when pushed to JobTread, so a
 * rate "Regular Pay" in group "Berger Bunkhouse" becomes the JobTread pay type
 * "Berger Bunkhouse - Regular Pay". The special GLOBAL group is virtual (group_id
 * 0, never a row here): its rates push with NO prefix (just "Regular Pay"). Real
 * groups get id >= 1.
 */
export const laborRateGroups = sqliteTable("labor_rate_groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(), // unique; prepended as "<name> - <rate>"
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type LaborRateGroup = typeof laborRateGroups.$inferSelect;

/**
 * Labor-rate catalog — assistant-owned list of named per-project pay rates, which
 * the /labor-rates page applies to employees. JobTread has NO central pay-type
 * catalog: a rate lives only on each membership's `timeEntryTypes` as a
 * `{name, hourlyRate}` copy with no id. So this table is the definition, and
 * "apply to employees" writes copies into each membership via updateMembership.
 *
 * `name` is the SHORT rate name (e.g. "Regular Pay", "Tile"). `groupId` points at
 * a labor_rate_groups row (or 0 = the virtual Global group). The JobTread pay-type
 * name pushed is the EFFECTIVE name = group ? `${group.name} - ${name}` : name —
 * computed at apply time, so renaming a group changes future pushes (existing JT
 * copies keep the old name until re-applied). Unique on (group_id, name).
 * `hourlyRate` stored as text to avoid float drift (Number() at the JT boundary).
 */
export const laborRateCatalog = sqliteTable("labor_rate_catalog", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(), // short rate name; unique within its group
  groupId: integer("group_id").notNull().default(0), // 0 = Global (no prefix)
  hourlyRate: text("hourly_rate").notNull().default("0"), // as text; Number() at the JT boundary
  sortOrder: integer("sort_order").notNull().default(0), // owner ordering within a group
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type LaborRate = typeof laborRateCatalog.$inferSelect;
export type NewLaborRate = typeof laborRateCatalog.$inferInsert;

/**
 * Pay-type rules — which pay type an employee gets on a job and cost code, so
 * the time page can pick it for them. Edited on /labor-rates; matched by
 * lib/payTypeMatch (exact cost code first, then `cost_code = ""` = any code on
 * the job). Companion-only: JobTread has no such mapping. `pay_type` is the
 * JobTread pay-type NAME, the same string a time entry's `type` carries.
 * Unique on (jt_user_id, job_id, cost_code).
 */
export const payTypeRules = sqliteTable("pay_type_rules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jtUserId: text("jt_user_id").notNull(),
  jobId: text("job_id").notNull(),
  jobName: text("job_name").notNull().default(""), // display only; the id is the key
  costCode: text("cost_code").notNull().default(""), // cost code number; "" = any code on the job
  payType: text("pay_type").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * Job labor-rate map — which pay type a job's cost code is paid at, whoever
 * does the work. The Labor page checks the month's time entries against it
 * and offers a fix for each pair that disagrees (lib/laborRateMatch). Edited
 * only by accepting a suggestion there. `pay_type` is the JobTread pay-type
 * NAME, the string a time entry's `type` carries. Unique on (job_id, cost_code).
 */
export const jobCodeRates = sqliteTable("job_code_rates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(),
  jobName: text("job_name").notNull().default(""), // display only; the id is the key
  costCode: text("cost_code").notNull(), // cost code number
  payType: text("pay_type").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * Labor Rates Map — the hourly dollar rate each job pays each of its Labor cost
 * codes. Edited on /labor-rates; the Labor page's Check pay rates assigns it to
 * time entries by cost code. Unique on (job_id, cost_code).
 */
export const laborRatesMap = sqliteTable("labor_rates_map", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(),
  costCode: text("cost_code").notNull(), // cost code number
  hourlyRate: real("hourly_rate").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * Default cost codes — the code an employee lands on when they pick a job on
 * the time page. Edited on /labor-rates beside the pay-type rules. `cost_code`
 * is the code NUMBER; the time page picks that job's labor line carrying it.
 * Unique on (jt_user_id, job_id).
 */
export const costCodeDefaults = sqliteTable("cost_code_defaults", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jtUserId: text("jt_user_id").notNull(),
  jobId: text("job_id").notNull(),
  jobName: text("job_name").notNull().default(""),
  costCode: text("cost_code").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * Lead tracking — the Companion's layer ON TOP of a JobTread "New Lead" customer.
 *
 * JobTread owns WHICH accounts are leads (the customer "Status" custom field —
 * see src/lib/leads.ts). It has nowhere to record what we're doing about one, so
 * the pipeline stage, the committed next action, and the last-contact date live
 * here, keyed by the JT account id. Nothing in this table is written back to
 * JobTread; a lead disappearing from the list means its Status changed in JT,
 * and its row here is simply left behind (harmless, and it comes back if the
 * Status is restored).
 *
 * Every date is a plain YYYY-MM-DD string, matching the rest of the schema.
 */
export const leads = sqliteTable("leads", {
  accountId: text("account_id").primaryKey(), // JobTread account id — the join key
  stage: text("stage").notNull().default("new"), // new | contacted | site_visit | estimating | proposal_sent
  nextAction: text("next_action").notNull().default(""), // what we owe this lead
  nextActionDate: text("next_action_date").notNull().default(""), // YYYY-MM-DD; past = overdue
  lastContactDate: text("last_contact_date").notNull().default(""), // YYYY-MM-DD; drives staleness
  estValue: text("est_value").notNull().default(""), // as text; Number() only for display
  // What the job actually is, in our words. JobTread has nowhere to put a lead's
  // scope, and the website form's answer only exists for a lead that used it —
  // so this is the one field that reads the same for every lead on the board.
  projectScope: text("project_scope").notNull().default(""),
  notes: text("notes").notNull().default(""), // our working notes (JT's Notes field stays read-only)
  // "" = not decided | "qualified" | "not_qualified" | "not_converted". Not qualified is the lead
  // archive: the row leaves the board and the home panel, and stays for our records.
  qualification: text("qualification").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;

/**
 * When a quiet lead turns amber, and when it turns red. ONE row, org-wide.
 *
 * Org-wide rather than per device on purpose: these thresholds are also what
 * the /leads "Gone quiet" filter and its headline count mean, so a per-device
 * value would let the board call a lead quiet while the home panel painted it
 * calm. The defaults live in lib/leadBoard.ts (`LEAD_QUIET_DEFAULTS`) and are
 * what NO ROW means — this table only ever holds a deliberate change.
 */
export const leadSettings = sqliteTable("lead_settings", {
  id: text("id").primaryKey(), // always LEAD_SETTINGS_ID — one row, ever
  warnDays: integer("warn_days").notNull().default(7),
  alertDays: integer("alert_days").notNull().default(14),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

/** The only primary key `lead_settings` ever uses. */
export const LEAD_SETTINGS_ID = "default";

export type LeadSettingsRow = typeof leadSettings.$inferSelect;

/**
 * The contact log for a lead — one row per touch (call, email, meeting, site
 * visit, or a bare note). Append-only from the UI's point of view.
 *
 * Logging a touch is also what advances `leads.last_contact_date`, so the
 * staleness aging on the page can never drift from the activity timeline.
 */
export const leadActivities = sqliteTable("lead_activities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: text("account_id").notNull(), // JobTread account id
  kind: text("kind").notNull().default("note"), // call | email | meeting | site_visit | note
  note: text("note").notNull().default(""),
  occurredAt: text("occurred_at").notNull().default(""), // YYYY-MM-DD
  createdBy: text("created_by").notNull().default(""), // signed-in email
  createdAt: text("created_at").notNull(),
});

export type LeadActivity = typeof leadActivities.$inferSelect;
export type NewLeadActivity = typeof leadActivities.$inferInsert;

/**
 * Leads logged WITHOUT JobTread — the intake form from the public website
 * (ascentbuildingco.com/new-inquiry) filled in by us, for a lead that phoned,
 * walked in, or came through Casey. See src/lib/leadInquiry.ts for the question
 * set; every answer is stored as text, exactly as typed.
 *
 * This is the one lead record the Companion OWNS rather than mirrors. It exists
 * precisely so nothing has to be written to JobTread to start tracking a lead:
 * an inquiry row is a lead on the board immediately, keyed by its own `id`
 * (prefixed "inq_", so it can never collide with a JobTread account id), which
 * is what its `leads`/`lead_activities` rows key on too.
 *
 * On "Push to JobTread" a real customer account is created and its id lands in
 * `jt_account_id`. From that moment JobTread owns the lead: the board stops
 * rendering this row and shows the JobTread account instead (with these answers
 * joined back on for reference), and the tracking + contact-log rows are re-keyed
 * from `id` to the account id so no follow-up history is lost. A non-empty
 * `jt_account_id` is also the idempotency guard — it's what stops a second push
 * creating a duplicate customer.
 */
export const leadInquiries = sqliteTable("lead_inquiries", {
  id: text("id").primaryKey(), // "inq_<random>" — the board/tracking key until pushed
  name: text("name").notNull().default(""), // becomes the JT customer name
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  contactMethod: text("contact_method").notNull().default(""), // Phone | Text | Email
  residency: text("residency").notNull().default(""), // Full-time | Part-time | …
  address: text("address").notNull().default(""), // the form's "Project Location"
  services: text("services").notNull().default(""), // multi-select, comma-joined
  projectDetails: text("project_details").notNull().default(""),
  designStatus: text("design_status").notNull().default(""),
  budget: text("budget").notNull().default(""), // multi-select, comma-joined
  startDate: text("start_date").notNull().default(""), // YYYY-MM-DD
  targetDate: text("target_date").notNull().default(""), // YYYY-MM-DD
  leadSource: text("lead_source").notNull().default(""), // JT "Lead Source" option
  customerType: text("customer_type").notNull().default(""), // JT "Type" option
  notes: text("notes").notNull().default(""), // our intake notes
  /**
   * Provenance. A lead typed in by hand leaves these empty; one ingested from a
   * website form submission carries the Gmail message id it came from — which is
   * ALSO the de-duplication key (partial unique index, non-empty values only), so
   * re-scanning the mailbox can never file the same submission twice.
   */
  sourceMessageId: text("source_message_id").notNull().default(""),
  sourceForm: text("source_form").notNull().default(""), // which website form
  relatedFiles: text("related_files").notNull().default(""), // JSON [{name,url}]
  /** "" until someone has actually looked at an ingested submission. */
  reviewedAt: text("reviewed_at").notNull().default(""),
  reviewedBy: text("reviewed_by").notNull().default(""),
  jtAccountId: text("jt_account_id").notNull().default(""), // "" = not pushed yet
  pushedAt: text("pushed_at").notNull().default(""),
  pushedBy: text("pushed_by").notNull().default(""),
  createdBy: text("created_by").notNull().default(""), // signed-in email
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type LeadInquiry = typeof leadInquiries.$inferSelect;
export type NewLeadInquiry = typeof leadInquiries.$inferInsert;

/**
 * Tombstones for website submissions that were ingested and then DELETED off the
 * board. De-dup in the ingest keys on `source_message_id` in `lead_inquiries` —
 * but deleting an inquiry removes that row, and with it the guard, so the next
 * mailbox scan re-files the very submission someone just threw away. Recording
 * the message id here keeps it dismissed for good: the ingest skips any id
 * present in either table.
 */
export const leadInquiryDismissals = sqliteTable("lead_inquiry_dismissals", {
  sourceMessageId: text("source_message_id").primaryKey(),
  dismissedAt: text("dismissed_at").notNull(),
  dismissedBy: text("dismissed_by").notNull().default(""),
});

/**
 * Assistant-side "flag for review" marks on JobTread TIME ENTRIES — the labor
 * twin of `saved_bills.reviewed`. Set from Labor Review when an entry looks
 * wrong (wrong code, wrong hours, a day that needs asking about) and someone
 * has to come back to it.
 *
 * NOT a JobTread write: JT has no such field on a time entry, and inventing one
 * would fight the mirror. The flag is companion-owned workflow state only, so it
 * works regardless of the write gate. A row exists once an entry has ever been
 * flagged; un-flagging sets `flagged` false rather than deleting, so the last
 * flagged-by/at is still there.
 */
export const flaggedTimeEntries = sqliteTable("flagged_time_entries", {
  timeEntryId: text("time_entry_id").primaryKey(), // JobTread timeEntry id
  jobId: text("job_id").notNull().default(""), // so a job's flags load in one query
  flagged: integer("flagged", { mode: "boolean" }).notNull().default(false),
  flaggedAt: text("flagged_at").notNull().default(""), // ISO ts of the most recent flag
  flaggedBy: text("flagged_by").notNull().default(""), // signed-in email, if known
});

export type FlaggedTimeEntry = typeof flaggedTimeEntries.$inferSelect;

/**
 * Editable page copy — the on-screen text the office can reword without a
 * deploy, keyed by the ids in src/lib/copy.ts.
 *
 * Same override model as `role_access` above: the ENGLISH LIVES IN THE CODE
 * (the `text` field of each COPY entry) and a row here only ever overrides it.
 * An empty table means every page renders its built-in wording, so a wiped or
 * unreachable DB can never blank the UI — and deleting a row is how you revert
 * to the shipped text.
 *
 * Keys are validated against the registry on write, so a typo can't create a
 * dangling row the editor never shows again.
 */
export const pageCopy = sqliteTable("page_copy", {
  key: text("key").primaryKey(), // a COPY registry id, e.g. "home.dest.recode.label"
  value: text("value").notNull(), // the replacement text
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

export type PageCopyRow = typeof pageCopy.$inferSelect;

/**
 * Each person's desktop Home arrangement: which widgets show, in what order,
 * and which take the full width (src/lib/homeWidgets.ts). One row per signed-in
 * email; no row means the default layout. Added 2026-11-13 (OVERHAUL_PLAN
 * Phase 4), owner-approved schema.
 */
export const homeLayouts = sqliteTable("home_layouts", {
  email: text("email").primaryKey(), // lowercased
  value: text("value").notNull(), // JSON HomeLayout {order, hidden, wide}
  updatedAt: text("updated_at").notNull().default(""),
});

/**
 * ARCHIVED 2026-09-29 — nothing reads or writes this table any more.
 *
 * It held the admin's home-launcher layout (`id = 'home'`) and the All Pages
 * menu's order (`id = 'pages'`), both edited from the home page. Stage 1 of
 * NAVIGATION_PLAN.md replaced both with one list, src/lib/workspaces.ts. The
 * owner asked for the rows to be KEPT, not deleted, so reverting that commit
 * brings the saved layouts back as they were. Do not drop the table or its rows
 * without asking.
 */
export const navLayout = sqliteTable("nav_layout", {
  id: text("id").primaryKey(), // "home" — one row today, keyed for future launchers
  value: text("value").notNull(), // a NavLayout serialized as JSON
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

export type NavLayoutRow = typeof navLayout.$inferSelect;

/**
 * Notices — short announcements office or admin pushes to the team, shown on
 * whatever page the reader has open (the same "find you where you are"
 * mechanism as the unmatched-vendor alert; see src/components/Notices.tsx).
 * Companion-owned; nothing to do with JobTread.
 *
 * ONE row carries all four decisions: what it says (`title`/`body`/`tone`), how
 * it shows (`display` banner or popup, `dismissible`), when it shows
 * (`startsAt`/`endsAt` + `active`) and who sees it (`audienceRoles` +
 * `audienceEmails`). The when and the who are decided by the pure helpers in
 * src/lib/notices.ts, which the feed, the authoring route and the authoring
 * panel all share — see the column notes below.
 *
 * `active` is the manual on/off switch, independent of the schedule: flip it
 * off to stop showing a notice without deleting it (and its read history).
 *
 * A notice is dismissed PER USER and stays gone: an acknowledgement dismisses
 * the reader's `findings` row (source `notices`), and the user-facing feed never
 * returns a notice that reader dismissed. So re-activating an old notice won't re-nag people who
 * already saw it — deliberately; author a NEW notice to reach everyone again.
 * An UNDISMISSIBLE notice writes no read row, which is what keeps a standing
 * banner in view for its whole window.
 */
export const notices = sqliteTable("notices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  tone: text("tone").notNull().default("info"), // "info" | "warning" | "success"
  // How it reaches the reader: an in-flow BANNER under the header (the default,
  // and what a scheduled announcement should be), or the interrupting POPUP.
  display: text("display").notNull().default("banner"), // "banner" | "popup"
  // A banner the reader can clear. Off makes it a STANDING notice — it stays on
  // every page until its end time passes or an author switches it off, which is
  // the only way to keep something in view that must not be dismissed away.
  dismissible: integer("dismissible", { mode: "boolean" }).notNull().default(true),
  // The schedule window, ISO stamps; "" means open-ended at that end. A notice
  // shows only inside it (see `noticeStatus` in src/lib/notices.ts) — so an
  // author writes Monday's announcement on Friday and it appears on its own.
  startsAt: text("starts_at").notNull().default(""),
  endsAt: text("ends_at").notNull().default(""),
  // WHO sees it. Both lists empty = everyone; otherwise the two are OR'd, so a
  // notice can hit a group and a named person at once. The rules live in
  // src/lib/notices.ts — read them there, don't re-derive the match here.
  audienceRoles: text("audience_roles").notNull().default(""), // CSV of role names
  audienceEmails: text("audience_emails").notNull().default(""), // CSV of login emails
  // LEGACY single-target pair, kept so rows written before multi-targeting
  // still resolve. `audienceType` is "all" | "targeted" on everything written
  // today; "role"/"user" + `audienceValue` is the old shape, folded into the
  // lists above by `noticeRoles`/`noticeEmails`.
  audienceType: text("audience_type").notNull().default("all"),
  audienceValue: text("audience_value").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by").notNull().default(""), // the author's login email
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export type Notice = typeof notices.$inferSelect;
export type NewNotice = typeof notices.$inferInsert;

/**
 * Bill search index — the local, instantly-searchable snapshot of every vendor
 * bill and its line items, backing the /bill-search page. Companion-owned CACHE,
 * never a source of truth: JobTread is authoritative for current bills and the
 * Google Sheet archive is the historical record. This table just makes "search
 * every bill and line for '2x4' or 'Preferred Plumbing' in under a second"
 * possible without paging JobTread live on every keystroke.
 *
 * TWO SOURCES, JOINED HERE (see src/lib/billSearch.ts):
 *  - `source='jobtread'` — swept straight from the live Pave API (all vendorBill
 *    statuses), keyed by `jtDocId`. This owns everything currently in JobTread.
 *  - `source='sheet'`    — the ONE-TIME seed of PRE-JobTread history out of the
 *    Expenditure/lineItem sheets (only rows NOT in JobTread, i.e. the sheet's
 *    `inJt=0`), keyed by `expId`. These have no JobTread document to open, so
 *    they display via their Drive PDF (`pdfFileId`) instead.
 * Splitting the two by "is it in JobTread?" is what avoids any dedup guesswork:
 * the sheet seed only supplies rows JobTread doesn't have. `expId`↔`externalId`
 * (stored as `invoiceId` on JT rows) is the safety net for the rare pre-JT row
 * later pushed into JobTread.
 *
 * The full-text index itself is a separate FTS5 virtual table (`bill_fts`),
 * created in raw SQL in db/index.ts — FTS5 has no Drizzle type, so it isn't
 * modelled here; this table + `billLineIndex` are the row store it points at.
 */
export const billIndex = sqliteTable("bill_index", {
  id: integer("id").primaryKey({ autoIncrement: true }), // also the bill_fts rowid
  source: text("source").notNull().default("jobtread"), // "jobtread" | "sheet"
  jtDocId: text("jt_doc_id").notNull().default(""), // JobTread document id ("" for pre-JT rows)
  expId: text("exp_id").notNull().default(""), // sheet ExpID ("" for JT-only rows)
  vendor: text("vendor").notNull().default(""), // display name — the "Preferred Plumbing" search target
  vendorId: text("vendor_id").notNull().default(""), // JobTread account id or sheet VendorID
  invoiceId: text("invoice_id").notNull().default(""), // vendor's own invoice # (JT externalId / sheet Invoice ID)
  billNumber: text("bill_number").notNull().default(""), // JobTread document number
  amount: real("amount").notNull().default(0), // pre-tax cost
  status: text("status").notNull().default(""), // JobTread status; "" for historical rows
  issueDate: text("issue_date").notNull().default(""), // YYYY-MM-DD
  jobId: text("job_id").notNull().default(""),
  jobName: text("job_name").notNull().default(""),
  customer: text("customer").notNull().default(""),
  csi: text("csi").notNull().default(""), // bill-level CSI, when the source has one
  pdfFileId: text("pdf_file_id").notNull().default(""), // Drive file id — pre-JT display link
  isSunset: integer("is_sunset", { mode: "boolean" }).notNull().default(false), // link to /payments
  updatedAt: text("updated_at").notNull().default(""), // ISO — last time this row was (re)indexed
});

export type BillIndexRow = typeof billIndex.$inferSelect;
export type NewBillIndexRow = typeof billIndex.$inferInsert;

/** One line item of an indexed bill — the "2x4" search target. */
export const billLineIndex = sqliteTable("bill_line_index", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  billId: integer("bill_id").notNull(), // → bill_index.id
  lineId: text("line_id").notNull().default(""), // JobTread costItem id or sheet LineItemID
  description: text("description").notNull().default(""),
  csi: text("csi").notNull().default(""),
  qty: real("qty").notNull().default(0),
  unitPrice: real("unit_price").notNull().default(0),
  amount: real("amount").notNull().default(0),
});

export type BillLineIndexRow = typeof billLineIndex.$inferSelect;
export type NewBillLineIndexRow = typeof billLineIndex.$inferInsert;

/**
 * Small key/value store for the bill-search index's own bookkeeping — the last
 * successful refresh time (drives the "rebuild when stale" trigger), the
 * in-flight refresh lock, and the one-time seed's progress cursor. Kept separate
 * from `schema_meta` (which holds the DDL fingerprint) so index bookkeeping and
 * schema versioning never collide.
 */
export const billIndexMeta = sqliteTable("bill_index_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});

export type BillIndexMetaRow = typeof billIndexMeta.$inferSelect;

/**
 * The Admin Daily Digest — ONE ROW PER DAY, keyed by the company-timezone date.
 *
 * `results` is the JSON array of each check's structured outcome (id, title,
 * category, status, summary, items), NOT rendered text. Storing the structure is
 * what lets the home screen re-render and re-group a digest generated hours
 * earlier, and what would let a later feature trend "uncaptured bills per week"
 * without re-running anything. `summary` is the single model paragraph written
 * over those results; `summary_source` says whether a model actually answered or
 * the local fallback wrote it.
 *
 * "Refresh now" overwrites the row for the same date rather than appending, so a
 * day has exactly one digest no matter how many times it is regenerated. `log`
 * is the run log — which checks ran, when, and how they came out — kept with the
 * digest because a check that quietly stopped finding anything is the failure
 * mode this feature has to be debuggable against.
 *
 * See src/lib/digest/ for the checks themselves.
 */
export const dailyDigest = sqliteTable("daily_digest", {
  date: text("date").primaryKey(), // YYYY-MM-DD, company timezone
  generatedAt: text("generated_at").notNull(), // ISO timestamp of the run
  status: text("status").notNull().default("ok"), // ok | partial | error
  summary: text("summary").notNull().default(""), // the one-paragraph summary
  summarySource: text("summary_source").notNull().default("fallback"), // always "fallback" since 2026-09-04; old rows carry gemini|claude
  results: text("results").notNull().default("[]"), // JSON StoredCheckResult[]
  durationMs: integer("duration_ms").notNull().default(0),
  log: text("log").notNull().default("[]"), // JSON string[]
});

export type DailyDigestRow = typeof dailyDigest.$inferSelect;
export type NewDailyDigestRow = typeof dailyDigest.$inferInsert;

/**
 * The monthly client-invoice review's memory — what the office has already
 * ruled on, so a finding they overruled once stops coming back every month.
 *
 * `key` is the finding's stable identity (`findingKey` in lib/invoiceReview/
 * types.ts: kind|jobId|subject) and is the primary key, so ruling on the same
 * finding twice rewrites the note instead of stacking rows. A "job-kind" ruling
 * is stored under the wildcard key (kind|jobId|*) and covers every sibling
 * finding of that kind on that job.
 *
 * Lifting a ruling flips `active` rather than deleting the row, so "we decided
 * this was fine in August and changed our minds in October" stays on the record.
 * This is the ONLY thing the invoice review writes anywhere — it never touches
 * JobTread, Drive, or a number.
 */
export const invoiceReviewRulings = sqliteTable("invoice_review_rulings", {
  key: text("key").primaryKey(),
  kind: text("kind").notNull().default(""), // FindingKind
  jobId: text("job_id").notNull().default(""),
  scope: text("scope").notNull().default("finding"), // finding | job-kind
  reason: text("reason").notNull().default(""), // why the office overruled it
  createdBy: text("created_by").notNull().default(""), // signed-in email
  createdAt: text("created_at").notNull().default(""), // ISO
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export type InvoiceReviewRulingRow = typeof invoiceReviewRulings.$inferSelect;
export type NewInvoiceReviewRulingRow = typeof invoiceReviewRulings.$inferInsert;

/**
 * Every client-invoice review that has ever run — the feature's HISTORY.
 *
 * WHY THIS EXISTS. Until this table, a review was computed, read, and thrown
 * away. That made three things structurally impossible: knowing what a month
 * looked like last time it was checked, telling a NEW problem from one that has
 * been sitting there since March, and learning what "normal" is for a customer
 * so an anomaly can be noticed at all. A reviewer with no memory of its own
 * work cannot get better at the job. Everything in the learning layer reads
 * from here.
 *
 * MANY ROWS PER MONTH, not one. A month is re-reviewed as the office fixes
 * things, and the sequence of runs IS the record of that being worked — so a
 * run is appended, never overwritten (contrast `daily_digest`, which is keyed
 * by date and rewritten in place, because yesterday's morning brief has no
 * second draft). The newest row for a `ym` is the current view of that month.
 *
 * `payload` is the whole `ReviewPayload` as JSON — evidence, findings and
 * summary — so a stored run re-renders exactly as it did live, without
 * re-reading JobTread, Drive or Gmail. The counts beside it are denormalized
 * from those same findings purely so a trend can be read without parsing every
 * blob; `payload` is the source of truth if they ever disagree.
 *
 * `evidenceHash` fingerprints what the checks were run against, so a re-run
 * that found the world unchanged is recognisable as such.
 *
 * Written by `saveRun` (src/lib/invoiceReview/runs.ts) — from the review route
 * and from the scheduled run. Still nothing here touches JobTread.
 */
export const invoiceReviewRuns = sqliteTable("invoice_review_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** The BILLING month reviewed, YYYY-MM. Not the month the run happened in. */
  ym: text("ym").notNull(),
  ranAt: text("ran_at").notNull(), // ISO timestamp
  /** Signed-in email, or "cron" for the scheduled run. */
  ranBy: text("ran_by").notNull().default(""),
  /** The full ReviewPayload as JSON. */
  payload: text("payload").notNull().default("{}"),
  /** Denormalized from the findings — live (unsuppressed) counts. */
  errorCount: integer("error_count").notNull().default(0),
  warningCount: integer("warning_count").notNull().default(0),
  infoCount: integer("info_count").notNull().default(0),
  suppressedCount: integer("suppressed_count").notNull().default(0),
  /** Absolute dollars across live findings that carry an amount. */
  amountAtStake: real("amount_at_stake").notNull().default(0),
  /** True only when the mailbox leg actually ran AND wasn't truncated — i.e.
   *  when the capture question was fully answered. */
  captureComplete: integer("capture_complete", { mode: "boolean" }).notNull().default(false),
  /** Count of `evidence.warnings` — non-zero means the run was partial. */
  evidenceWarningCount: integer("evidence_warning_count").notNull().default(0),
  /** Fingerprint of the evidence the checks ran against. */
  evidenceHash: text("evidence_hash").notNull().default(""),
  durationMs: integer("duration_ms").notNull().default(0),
});

export type InvoiceReviewRunRow = typeof invoiceReviewRuns.$inferSelect;
export type NewInvoiceReviewRunRow = typeof invoiceReviewRuns.$inferInsert;

/**
 * ONE ROW PER FINDING PER BILLING MONTH — when it first appeared, when it was
 * last seen, and whether it ever went away.
 *
 * WHY THIS EXISTS. Two questions the review could never answer, both of which
 * the office asks constantly:
 *
 *   1. "Is this new, or has it been sitting there since March?" A list where a
 *      fresh problem and a nine-month-old one look identical gets skimmed.
 *   2. "Is this check any good?" A check nobody ever acts on is noise, and
 *      noise is the failure mode that kills a review — but nothing measured it.
 *
 * Both fall out of the same observation: a finding that STOPS APPEARING was
 * fixed, and a finding that gets a ruling was set aside. So this table watches
 * findings come and go, and the precision of every check is derived from the
 * behaviour that follows it. Nobody has to score anything; the office's
 * ordinary work IS the signal.
 *
 * DENORMALIZED ON PURPOSE. The findings are already in each run's `payload`,
 * but answering "how old is this one" from JSON blobs means parsing every run
 * of the month on every page load. This is the same data shaped for the
 * question actually being asked.
 *
 * Keyed by (ym, key), not key alone: a finding's key is stable but not always
 * unique across months — `backup-duplicate`, for one, keys on a vendor and an
 * amount that can recur — and merging two months into one row would report a
 * brand-new problem as nine months old.
 *
 * `resolvedAt` empty means still open. Rows are never deleted: "this came back
 * after we fixed it" is exactly the thing worth being able to see.
 */
export const invoiceReviewFindingState = sqliteTable("invoice_review_finding_state", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** The BILLING month this finding belongs to, YYYY-MM. */
  ym: text("ym").notNull(),
  /** The finding's stable identity (`findingKey` in lib/invoiceReview/types.ts). */
  key: text("key").notNull(),
  kind: text("kind").notNull().default(""),
  /** Which check emitted it, resolved from the registry — so precision can be
   *  attributed to a check rather than to a kind. */
  checkId: text("check_id").notNull().default(""),
  jobId: text("job_id").notNull().default(""),
  severity: text("severity").notNull().default(""),
  amount: real("amount").notNull().default(0),
  /** The finding's one-line title at last sight, so history reads without a payload. */
  title: text("title").notNull().default(""),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  /** How many runs have carried it. A high count with no ruling is a finding
   *  nobody is acting on — which is a signal about the CHECK. */
  runsSeen: integer("runs_seen").notNull().default(1),
  /** ISO time of the first run that no longer carried it. "" = still open. */
  resolvedAt: text("resolved_at").notNull().default(""),
  /** True if it carried a standing ruling when last seen — i.e. it was set
   *  aside rather than fixed. The two must never be counted together. */
  wasSuppressed: integer("was_suppressed", { mode: "boolean" }).notNull().default(false),
});

export type InvoiceReviewFindingStateRow = typeof invoiceReviewFindingState.$inferSelect;

/**
 * THE INBOX — one row per warning, from every source (lib/findings).
 *
 * A source reports what it sees now; a row it stops reporting resolves. The
 * identity is (source, scope, key). `scope` is the month for invoice review
 * (so `invoice_review_dispositions` joins on scope + key unchanged), the
 * reader's email for a per-user finding, and "" otherwise.
 *
 * Rows are never deleted. A finding that comes back reopens and keeps its
 * first-seen time and its dismissal.
 */
export const findings = sqliteTable("findings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** "invoice-review" | "stuck-vendors" | ... */
  source: text("source").notNull(),
  scope: text("scope").notNull().default(""),
  /** Stable within source + scope. */
  key: text("key").notNull(),
  kind: text("kind").notNull().default(""),
  /** What it is about: a job id, a vendor name. */
  subject: text("subject").notNull().default(""),
  /** error | warning | info */
  severity: text("severity").notNull().default("warning"),
  title: text("title").notNull().default(""),
  /** Where the fix lives today. */
  link: text("link").notNull().default(""),
  /** Inline fix id. "" = none. */
  fixAction: text("fix_action").notNull().default(""),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  /** "" = open. */
  resolvedAt: text("resolved_at").notNull().default(""),
  /** ISO time. "" = not snoozed. */
  snoozedUntil: text("snoozed_until").notNull().default(""),
  /** Email. "" = not dismissed. */
  dismissedBy: text("dismissed_by").notNull().default(""),
  dismissedAt: text("dismissed_at").notNull().default(""),
  dismissReason: text("dismiss_reason").notNull().default(""),
});

export type FindingRow = typeof findings.$inferSelect;

/** A reader's own Later on a finding (owner, 2026-12-09): hidden from that
 *  reader only, on every device, until `until`. */
export const findingSnoozes = sqliteTable(
  "finding_snoozes",
  {
    findingId: integer("finding_id").notNull(),
    email: text("email").notNull(),
    until: text("until").notNull(),
  },
  (t) => [primaryKey({ columns: [t.findingId, t.email] })],
);

/**
 * MISTAKES THE REVIEW DIDN'T CATCH — the training set.
 *
 * THIS IS THE MOST IMPORTANT TABLE IN THE FEATURE, and the one that makes the
 * system get better rather than merely quieter. Every other memory here
 * records what the review already knows. This one records where it was BLIND:
 * the office found a billing mistake, and no check saw it.
 *
 * That is the only input from which a genuinely new check can be written. A
 * ruling teaches the review to say less; a miss teaches it to look somewhere it
 * has never looked. Claude reads the accumulated log and proposes a check
 * specification; a human accepts it and it becomes a file under `checks/`. The
 * proposal is never applied automatically — see the note in learn.ts.
 *
 * Deliberately cheap to file. A half-filled row that says "billed Ferron twice
 * for the same dumpster, caught it reading the PDF" is worth more than a
 * perfect row nobody had time to write, so only `description` is required.
 */
export const invoiceReviewMisses = sqliteTable("invoice_review_misses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** The billing month the mistake was in, YYYY-MM. */
  ym: text("ym").notNull().default(""),
  /** What was wrong, in the office's own words. The only required field. */
  description: text("description").notNull(),
  /** Dollars, when it had a figure. */
  amount: real("amount").notNull().default(0),
  jobId: text("job_id").notNull().default(""),
  jobName: text("job_name").notNull().default(""),
  customerName: text("customer_name").notNull().default(""),
  /** The JobTread invoice, when it was about one. */
  invoiceId: text("invoice_id").notNull().default(""),
  /** How it actually came to light — "client called", "spotted in the PDF".
   *  This is the field that most often suggests where a check should look. */
  howCaught: text("how_caught").notNull().default(""),
  /** An existing check id the office thinks SHOULD have caught it, if any. A
   *  miss attributed to an existing check is a bug in that check; a miss
   *  attributed to nothing is a check that doesn't exist yet. */
  shouldHaveBeenCaughtBy: text("should_have_been_caught_by").notNull().default(""),
  /** Set once a check exists that would now catch it — the loop closing. */
  addressedAt: text("addressed_at").notNull().default(""),
  addressedNote: text("addressed_note").notNull().default(""),
  recordedBy: text("recorded_by").notNull().default(""),
  recordedAt: text("recorded_at").notNull(),
});

export type InvoiceReviewMissRow = typeof invoiceReviewMisses.$inferSelect;
export type NewInvoiceReviewMissRow = typeof invoiceReviewMisses.$inferInsert;

/**
 * THE REVIEW'S STANDING INSTRUCTIONS — the owner's durable preferences for how
 * the monthly summary is written ("always lead with anything on the Ferron
 * job", "we never bill Shop, stop mentioning it").
 *
 * DIFFERENT FROM A RULING. A ruling silences one finding, or one kind on one
 * job, and it changes what the review REPORTS. An instruction changes nothing
 * about what is found — every active row is injected into the summary prompt on
 * every run, so Claude shapes the paragraph around it. It is memory for Claude,
 * not a note the office reads back.
 *
 * The same split, and the same reasoning, as `digest_instructions`.
 *
 * Deactivated rather than deleted, so "why did the review stop leading with
 * that" stays answerable.
 */
export const invoiceReviewInstructions = sqliteTable("invoice_review_instructions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export type InvoiceReviewInstructionRow = typeof invoiceReviewInstructions.$inferSelect;

/**
 * CLAUDE'S VERDICT ON ONE FINDING — the output of the investigation pass.
 *
 * WHY THIS IS SEPARATE FROM THE FINDING. A finding is what a CHECK decided, and
 * it is reproducible: run the same evidence through the same check and you get
 * the same finding. A disposition is what CLAUDE made of it after chasing it —
 * a judgement, not a computation, and one that could come out differently on a
 * second pass. Keeping them in different tables keeps that distinction visible
 * instead of letting a model's opinion harden into a fact about the month.
 *
 * THE BOUNDARY THIS TABLE MUST NOT CROSS. A disposition never changes a number,
 * never suppresses a finding, and never counts as a ruling. Only the office can
 * rule (see `invoice_review_rulings`), and only a ruling silences anything.
 * `verdict: "probably-fine"` still leaves the finding on the list — it just
 * tells the reader where to start.
 *
 * Keyed (ym, key) so a second investigation of the same month overwrites rather
 * than stacking: the newest reading is the one worth keeping, and the run
 * history already records what the month looked like at each point in time.
 */
export const invoiceReviewDispositions = sqliteTable("invoice_review_dispositions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ym: text("ym").notNull(),
  /** The finding's stable identity (`findingKey` in lib/invoiceReview/types.ts). */
  key: text("key").notNull(),
  /** confirmed | probably-fine | needs-human. See investigate.ts for what each means. */
  verdict: text("verdict").notNull().default("needs-human"),
  /** Claude's reasoning, in a sentence or two. The whole value of the pass. */
  why: text("why").notNull().default(""),
  /** What it suggests doing about it, when it has a concrete suggestion. */
  suggestedAction: text("suggested_action").notNull().default(""),
  /** Which model produced this, so a change in quality is attributable. */
  model: text("model").notNull().default(""),
  createdAt: text("created_at").notNull(),
  /** `findingPrint` of the finding the verdict was written against. "" on rows
   *  older than the column: those carry forward as they always did. */
  seen: text("seen").notNull().default(""),
});

export type InvoiceReviewDispositionRow = typeof invoiceReviewDispositions.$inferSelect;

/**
 * ONE ROW PER MONTH — the state of that month's investigation pass.
 *
 * WHY THIS EXISTS. The pass is a minutes-long tool loop, and it used to be
 * awaited inside the browser's own request: a phone that locked, a tab that
 * went to the background, or a network hop killed the fetch, the office saw
 * "Load failed", and there was no record anywhere of what had happened. The run
 * is now DETACHED (`after()` in the investigate route) and reports its progress
 * here, so the page polls a fact in the database instead of holding a
 * connection open for five minutes.
 *
 * KEYED BY `ym`, REWRITTEN IN PLACE. A month has one current investigation, not
 * a history of them — the verdicts themselves are the output worth keeping, and
 * they live in `invoice_review_dispositions`. This table is the run's status
 * line: who started it, whether it is still going, and why it stopped if it
 * did.
 *
 * `status` is 'running' | 'done' | 'error'. A 'running' row whose `startedAt`
 * is older than the route's own ceiling is READ as a failure without being
 * rewritten — a run that was killed mid-flight (a deploy, a timeout) cannot
 * come back and file its own defeat, so the reader has to infer it.
 */
export const invoiceReviewInvestigations = sqliteTable("invoice_review_investigations", {
  /** The BILLING month investigated, YYYY-MM. */
  ym: text("ym").primaryKey(),
  /** running | done | error. */
  status: text("status").notNull().default("running"),
  /** Which model ran it, from the allowlist in lib/invoiceReview/investigateModels.ts. */
  model: text("model").notNull().default(""),
  /** Claude's closing "where to start" paragraph. Now durable — it used to live
   *  only in the response and vanished on reload. */
  note: text("note").notNull().default(""),
  /** Why it stopped, when status is 'error'. */
  error: text("error").notNull().default(""),
  startedAt: text("started_at").notNull(),
  /** Signed-in email of whoever pressed the button. */
  startedBy: text("started_by").notNull().default(""),
  finishedAt: text("finished_at").notNull().default(""),
  /** How many findings the pass was given. */
  findingsConsidered: integer("findings_considered").notNull().default(0),
  /** How many verdicts it came back with. */
  dispositionCount: integer("disposition_count").notNull().default(0),
  /** True when it hit its step limit before finishing the list. */
  truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
  /** The loop's token usage as JSON, cache counters included — a silent caching
   *  regression is only visible if it is written down. */
  usage: text("usage").notNull().default("{}"),
  /** Claude Code's full report for the month, markdown. Drawn on the page under
   *  the short `note`. */
  report: text("report").notNull().default(""),
});

export type InvoiceReviewInvestigationRow = typeof invoiceReviewInvestigations.$inferSelect;

/**
 * ONE ROW PER EVENT of the scheduled monthly check on the office Mac
 * (scripts/monthly-check/run.sh → /api/invoice-review/agent action "log").
 *
 * The Mac's own log file is not readable from the app, and a run that fails
 * before it claims a pass would otherwise leave no trace on the page. So the
 * runner posts each start and each outcome here, with the tail of its log on a
 * failure. Append-only; the page shows the newest few.
 */
export const monthlyCheckRuns = sqliteTable("monthly_check_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** The billing month, or "" when the run failed before it picked one. */
  ym: text("ym").notNull().default(""),
  /** started | done | error */
  status: text("status").notNull(),
  message: text("message").notNull().default(""),
  /** Last lines of the Mac's log, on a failure. */
  log: text("log").notNull().default(""),
  at: text("at").notNull(),
});

/**
 * The Daily Digest's todo/reminder memory — what the owner asked to be reminded
 * of via the reply box (see src/lib/digest/checks/digestTodos.ts and
 * src/app/api/digest/reply/route.ts). Assistant-owned; JobTread has no such
 * object, and this is deliberately separate from `jobtreadTodos` (which mirrors
 * JT's own to-do list) — this table is only ever written by a parsed reply.
 *
 * `status`: "open" (shows every day), "snoozed" (hidden until `snoozeUntil`),
 * "done" (a reply resolved it — kept, not deleted, so "did I already handle
 * that" has an answer). `snoozeUntil` empty means no snooze is in effect.
 */
export const digestTodos = sqliteTable("digest_todos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  status: text("status").notNull().default("open"), // open | snoozed | done
  snoozeUntil: text("snooze_until").notNull().default(""), // YYYY-MM-DD; "" = not snoozed
  source: text("source").notNull().default("reply"), // reply | manual
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  completedAt: text("completed_at").notNull().default(""),
});

export type DigestTodo = typeof digestTodos.$inferSelect;
export type NewDigestTodo = typeof digestTodos.$inferInsert;

/**
 * Sender-pattern rules the owner set via a digest reply ("ignore emails from
 * so-and-so"), merged into the email-followups check's `ignoreSenders` at run
 * time (see emailFollowUps.ts) — never written to JobTread or Apps Script.
 * `pattern` is matched case-insensitively as a substring, same convention as the
 * static `ignoreSenders`/`excludeVendors` lists in settings.ts. Deactivated
 * rather than deleted (`active` false) so "why did we stop flagging this
 * sender" stays answerable.
 */
export const digestIgnoreRules = sqliteTable("digest_ignore_rules", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull().default("email_sender"), // email_sender (only kind today)
  pattern: text("pattern").notNull(),
  reason: text("reason").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
});

export type DigestIgnoreRule = typeof digestIgnoreRules.$inferSelect;
export type NewDigestIgnoreRule = typeof digestIgnoreRules.$inferInsert;

/**
 * Audit trail for the digest reply box — one row per submitted reply, with the
 * raw text and what Claude parsed out of it. Never read back by the digest
 * itself (the todos/ignore-rules tables above are what checks actually read);
 * this exists purely so a confusing parse is debuggable after the fact.
 */
export const digestReplies = sqliteTable("digest_replies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  digestDate: text("digest_date").notNull().default(""), // YYYY-MM-DD, the digest this replied to
  text: text("text").notNull(),
  actionsApplied: text("actions_applied").notNull().default("[]"), // JSON — what got parsed & applied
  createdBy: text("created_by").notNull().default(""), // signed-in email
  createdAt: text("created_at").notNull(),
});

export type DigestReply = typeof digestReplies.$inferSelect;
export type NewDigestReply = typeof digestReplies.$inferInsert;

/**
 * The Daily Digest's STANDING INSTRUCTIONS — the owner's durable preferences for
 * how the morning brief is written ("stop telling me about the Simon logo
 * emails", "always list overdue invoices first"), set via the reply box (see
 * src/app/api/digest/reply/route.ts) or Admin → Digest, and read by
 * getActiveInstructions (src/lib/digest/instructions.ts).
 *
 * DIFFERENT FROM `digestTodos`. A todo is a one-time reminder that gets
 * completed and then disappears. A standing instruction never "finishes": it
 * was memory for the model that wrote the brief, not a note the owner reads
 * back.
 *
 * ⚠️ INERT SINCE 2026-09-04 — the brief is no longer model-written
 * (`fallbackSummary` in src/lib/digest/run.ts), so no run reads these rows.
 * Kept, not dropped, so the preferences survive a written brief coming back.
 *
 * Deactivated (`active` false) rather than deleted when the owner says to forget
 * one, so "why did the digest stop mentioning X" stays answerable.
 */
export const digestInstructions = sqliteTable("digest_instructions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdBy: text("created_by").notNull().default(""), // signed-in email, if known
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull().default(""),
});

export type DigestInstruction = typeof digestInstructions.$inferSelect;
export type NewDigestInstruction = typeof digestInstructions.$inferInsert;

/**
 * UNSYNCED CODING WORK — the cross-device backup for a Tracking Sheets draft.
 *
 * Tracking Sheets stages coding in the browser and writes JobTread only on Sync
 * (see src/lib/codingDraft.ts for why that stays true). localStorage is what
 * actually catches the accident — it is written on every change and survives a
 * crash — and THIS table is the second layer: it is what lets the work follow
 * the office from the phone to the desk, and what survives a cleared browser.
 *
 * So it is a BACKUP, never the source of truth. A restore reads localStorage
 * first and only falls back here; a row can legitimately be a couple of seconds
 * behind the browser, because it is pushed on a debounce.
 *
 * Per user (`email`) and per SCOPE (`key`): one job-month on the board
 * ("job:<jtJobId>:<YYYY-MM>"), or one bill in the needs-coding queue
 * ("bill:<docId>"). Two people coding the same job hold their own drafts, which
 * is the point — a draft is somebody's unfinished decision, not shared state.
 *
 * `payload` is the whole CodingDraft as JSON: staged recodes, in-flight line
 * text, staged sales tax. Rows are deleted on Sync and on Revert, and swept once
 * they pass DRAFT_TTL_DAYS.
 */
export const codingDrafts = sqliteTable(
  "coding_drafts",
  {
    email: text("email").notNull(), // signed-in user, lowercased
    key: text("key").notNull(), // the scope — see jobDraftKey / billDraftKey
    payload: text("payload").notNull().default("{}"), // JSON CodingDraft
    updatedAt: text("updated_at").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.email, t.key] })],
);

export type CodingDraftRow = typeof codingDrafts.$inferSelect;
export type NewCodingDraftRow = typeof codingDrafts.$inferInsert;

/**
 * The OPEN mileage trip — one per driver, deleted the moment the trip is ended
 * or cancelled. It is the cross-device backup for a trip the phone's
 * localStorage is holding; see the two-layer note in src/lib/mileageTrip.ts.
 *
 * This is not the mileage RECORD. A finished trip goes to the Project Database
 * "Mileage" tab through Apps Script, as it always has — a half-finished trip has
 * no miles yet and must never reach that sheet.
 */
export const mileageOpenTrips = sqliteTable("mileage_open_trips", {
  email: text("email").primaryKey(), // signed-in user, lowercased
  payload: text("payload").notNull().default("{}"), // JSON ActiveTrip
  updatedAt: text("updated_at").notNull().default(""),
});

export type MileageOpenTripRow = typeof mileageOpenTrips.$inferSelect;
export type NewMileageOpenTripRow = typeof mileageOpenTrips.$inferInsert;

/**
 * One finished-trip save, keyed by the client key the phone made for it. The
 * phone keeps an unconfirmed save and sends it again on the next app open
 * (src/lib/mileageOutbox.ts); this row is what stops that second send writing
 * the trip to the Mileage sheet twice. `state`: saving | saved | failed.
 * `result` is the JSON reply of the save that worked. Swept after 30 days.
 */
export const mileageSaves = sqliteTable("mileage_saves", {
  clientKey: text("client_key").primaryKey(),
  email: text("email").notNull().default(""),
  state: text("state").notNull().default("saving"),
  result: text("result").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
});

/**
 * THE FINANCIAL JOURNAL — every write this app makes to a money record, kept
 * forever, in one append-only list.
 *
 * ── WHY IT EXISTS ───────────────────────────────────────────────────────────
 * Every JobTread write leaves this app carrying ONE grant key, so JobTread's own
 * history shows the API, not the person. Before this table the app wrote to bill
 * amounts, sales tax, issue dates, vendor invoice numbers, bill status, cost
 * codes and time entries with no record of who changed what, from what, to
 * what. A deleted bill line left no trace at all. This is the record a dispute,
 * an audit or a "who moved this charge" question is answered from.
 *
 * ── APPEND-ONLY, AND NEVER TRIMMED ──────────────────────────────────────────
 * There is no update path and no delete path in `src/lib/financialJournal.ts`,
 * on purpose. The Apps Script side's `writeAuditLog` deletes its oldest 500 rows
 * once it passes 2,000 — the audit trail expiring first is exactly the failure
 * this table must not repeat. Rows are small (a few hundred bytes) and the write
 * rate is human-paced, so keeping every row is cheap.
 *
 * ── WHAT ONE ROW IS ─────────────────────────────────────────────────────────
 * One field-level change, or one whole-record create/delete. A single user
 * action that changes four lines writes four rows sharing one `requestId`, so
 * the journal can be read either as a stream of changes or as a list of actions.
 *
 * `before` is only as good as its provenance, which is why `beforeSource` is
 * stored next to it: "read" means the app read the live value immediately before
 * writing, "client" means the browser reported what it was showing (useful, not
 * evidence), "none" means it was not captured. A journal that hides which of
 * the three it holds is worse than one that admits it.
 */
export const financialEvents = sqliteTable(
  "financial_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** ISO timestamp the event was recorded. */
    at: text("at").notNull(),
    /** Signed-in email, from the SESSION — never from the request body. */
    actor: text("actor").notNull().default(""),
    /** The actor's role at the time, so a later role change can't rewrite history. */
    actorRole: text("actor_role").notNull().default(""),
    /** Dotted verb: "bill.tax.set", "line.delete", "time-entry.update". */
    action: text("action").notNull(),
    /** What kind of thing changed: "bill" | "line" | "time-entry" | "invoice" | … */
    entity: text("entity").notNull().default(""),
    /** The changed record's JobTread id. */
    entityId: text("entity_id").notNull().default(""),
    /** Parent document (the bill a line belongs to), when there is one. */
    docId: text("doc_id").notNull().default(""),
    /** JobTread job id, when known — the journal's most useful filter. */
    jobId: text("job_id").notNull().default(""),
    /** Which field changed; "" for a whole-record create or delete. */
    field: text("field").notNull().default(""),
    /** Prior value as text (JSON for anything not a scalar). */
    before: text("before").notNull().default(""),
    /** New value as text. */
    after: text("after").notNull().default(""),
    /** How `before` was obtained: "read" | "client" | "none". See the note above. */
    beforeSource: text("before_source").notNull().default("none"),
    /** Dollars this event moved, when the change has a figure. Null when it doesn't. */
    amount: real("amount"),
    /** The API route that wrote it, for tracing a row back to code. */
    route: text("route").notNull().default(""),
    /** Groups every row written by ONE user action. */
    requestId: text("request_id").notNull().default(""),
    /** "ok" | "error" | "preview" — an attempt that failed is still a record. */
    outcome: text("outcome").notNull().default("ok"),
    /** The failure message when `outcome` is "error". */
    error: text("error").notNull().default(""),
    /** Anything else worth keeping, as JSON. Never load-bearing. */
    meta: text("meta").notNull().default("{}"),
  },
);

export type FinancialEventRow = typeof financialEvents.$inferSelect;
export type NewFinancialEventRow = typeof financialEvents.$inferInsert;

/**
 * The billing month the office is filing bills into — ONE row, org-wide.
 *
 * No row means the automatic rule (the 10th cutoff in src/lib/billing.ts), so
 * this table only ever holds a deliberate override. It is org-wide and not
 * per-device on purpose: it decides where a bill FILES, so two people uploading
 * bills the same afternoon must land in the same month.
 */
export const billingMonthSetting = sqliteTable("billing_month_setting", {
  id: text("id").primaryKey(), // always BILLING_MONTH_SETTING_ID — one row, ever
  ym: text("ym").notNull(), // "2026-09"
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

/** The only primary key `billing_month_setting` ever uses. */
export const BILLING_MONTH_SETTING_ID = "default";

export type BillingMonthSettingRow = typeof billingMonthSetting.$inferSelect;

/**
 * ASCENT'S OWN DETAILS and the documents that back them (Office Dashboard).
 *
 * `company_details` is key → value, one row per fact: the sales tax rate, P&O,
 * UBI, reseller permit and contractor license numbers. Rates are stored as
 * decimals ("0.0835"). These began as the Project Database's "Details" tab,
 * copied in ONCE (src/lib/companyDetails.ts); this table is now the source of
 * truth and nothing writes the sheet back.
 *
 * `company_documents` holds the files themselves (the reseller permit, the
 * contractor license, insurance certificates…), in the row as a BLOB, the same
 * way `onboarding_forms` keeps a PDF. Nothing trims either table.
 */
export const companyDetails = sqliteTable("company_details", {
  key: text("key").primaryKey(), // "tax", "po", "ubi", "reseller_permit", "contractor_license"
  value: text("value").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

export const companyDocuments = sqliteTable("company_documents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(), // what the office calls it: "Reseller permit"
  fileName: text("file_name").notNull().default(""),
  mime: text("mime").notNull().default("application/pdf"),
  size: integer("size").notNull().default(0),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull().default(""),
});

/**
 * COMPANY VEHICLES — the Office Dashboard's Vehicles card (src/lib/vehicles.ts).
 * One row per vehicle, its photo in the row as a BLOB. `vehicle_files` holds
 * its documents (registration, insurance card…), the same way as
 * `company_documents`. Companion-only; nothing here is JobTread data.
 */
export const vehicles = sqliteTable("vehicles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(), // "2019 F-250 (white)"
  plate: text("plate").notNull().default(""),
  vin: text("vin").notNull().default(""),
  insuranceCarrier: text("insurance_carrier").notNull().default(""),
  insurancePolicy: text("insurance_policy").notNull().default(""),
  insuranceExpiry: text("insurance_expiry").notNull().default(""), // YYYY-MM-DD
  registrationDue: text("registration_due").notNull().default(""), // YYYY-MM-DD
  notes: text("notes").notNull().default(""),
  photo: blob("photo", { mode: "buffer" }),
  photoMime: text("photo_mime").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

export const vehicleFiles = sqliteTable("vehicle_files", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  vehicleId: integer("vehicle_id").notNull(),
  name: text("name").notNull(),
  fileName: text("file_name").notNull().default(""),
  mime: text("mime").notNull().default("application/pdf"),
  size: integer("size").notNull().default(0),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull().default(""),
});

/**
 * FIRST AID / CPR CARDS — each employee's cards (src/lib/safetyCards.ts). The
 * card's photo or scan sits in the row as a BLOB. A card 30 days from expiry or
 * past it reports to the warnings inbox. Companion-only.
 */
export const safetyCards = sqliteTable("safety_cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  employeeId: text("employee_id").notNull().default(""), // the roster's Employee ID
  employeeName: text("employee_name").notNull(),
  cardType: text("card_type").notNull(), // first-aid | cpr | both | other
  expires: text("expires").notNull().default(""), // YYYY-MM-DD
  note: text("note").notNull().default(""),
  scan: blob("scan", { mode: "buffer" }),
  scanMime: text("scan_mime").notNull().default(""),
  scanName: text("scan_name").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * INCIDENT REPORTS — every injury or near miss reported from the phone
 * (src/lib/incidents.ts), and the yearly injury log built from them (the OSHA
 * 300 log and 300A summary). `recordable` is the office's ruling: "" follows
 * the rule in incidentRules.ts. Photos sit in `incident_photos`. Companion-only.
 */
export const incidents = sqliteTable("incidents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  occurredAt: text("occurred_at").notNull(), // YYYY-MM-DDTHH:MM, company time
  jobId: text("job_id").notNull().default(""),
  jobName: text("job_name").notNull().default(""),
  personEmployeeId: text("person_employee_id").notNull().default(""),
  personName: text("person_name").notNull().default(""),
  personTitle: text("person_title").notNull().default(""),
  isEmployee: integer("is_employee", { mode: "boolean" }).notNull().default(false),
  whatHappened: text("what_happened").notNull().default(""),
  location: text("location").notNull().default(""),
  injury: integer("injury", { mode: "boolean" }).notNull().default(false),
  bodyPart: text("body_part").notNull().default(""),
  injuryKind: text("injury_kind").notNull().default(""),
  treatment: text("treatment").notNull().default("none"), // none | first-aid | doctor | hospital
  daysAway: integer("days_away").notNull().default(0),
  daysLight: integer("days_light").notNull().default(0),
  lostConsciousness: integer("lost_consciousness", { mode: "boolean" }).notNull().default(false),
  died: integer("died", { mode: "boolean" }).notNull().default(false),
  witnesses: text("witnesses").notNull().default(""),
  recordable: text("recordable").notNull().default(""), // "" | yes | no
  reportedBy: text("reported_by").notNull().default(""),
  reportedByName: text("reported_by_name").notNull().default(""),
  reportedAt: text("reported_at").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

export const incidentPhotos = sqliteTable("incident_photos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  incidentId: integer("incident_id").notNull(),
  fileName: text("file_name").notNull().default(""),
  mime: text("mime").notNull(),
  size: integer("size").notNull().default(0),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  uploadedBy: text("uploaded_by").notNull().default(""),
});

/**
 * SUPPLIES — what is on the shelf, and what is running low (src/lib/supplies.ts).
 * One list, two areas: `shop` (the Tools group's Shop Supplies page) and
 * `office` (the Office Dashboard's Office Supplies card). A row at or under its
 * `reorderAt` reports to the warnings inbox; 0 means no warning.
 * `requestedAt` is stamped when a requisition is filed for it and cleared once
 * the count is back above the reorder level. Companion-only; not JobTread data.
 */
export const supplies = sqliteTable("supplies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  area: text("area").notNull(), // "shop" | "office"
  name: text("name").notNull(), // "Nitrile gloves (L)"
  unit: text("unit").notNull().default(""), // "boxes"
  onHand: real("on_hand").notNull().default(0),
  reorderAt: real("reorder_at").notNull().default(0),
  location: text("location").notNull().default(""), // "Shelf B"
  requestedAt: text("requested_at").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * The PAGE GUIDES — per-element help an admin writes from inside the app.
 *
 * One row per page (`path` = the folded pathname, see src/lib/pageGuide.ts),
 * holding that page's whole topic list as JSON. Override-only like nav_layout:
 * no row means the page has no guide, so an empty or unreachable table costs
 * the help and never the page.
 */
export const pageGuides = sqliteTable("page_guides", {
  path: text("path").primaryKey(), // "/bill/*", "/trackingsheet"
  value: text("value").notNull(), // GuideTopic[] serialized as JSON
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

export type PageGuideRow = typeof pageGuides.$inferSelect;

/**
 * SPEC SELECTION LISTS — an architect's finish schedule, read into rows.
 *
 * One row per IMPORT, so each revision the architect sends is kept; the page
 * shows the newest for the job. `value` is the resolved SpecList (see
 * src/lib/specList.ts) as JSON. Companion data only: nothing here is written to
 * JobTread.
 */
export const specLists = sqliteTable("spec_lists", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(), // JobTread job id
  fileName: text("file_name").notNull().default(""),
  value: text("value").notNull(), // SpecList serialized as JSON
  importedAt: text("imported_at").notNull(),
  importedBy: text("imported_by").notNull().default(""), // signed-in email
});

export type SpecListRow = typeof specLists.$inferSelect;

/**
 * The PDF each spec list was read from, so the page can show the architect's
 * own document with its links live. One row per import, keyed by the
 * spec_lists id; an import over the size cap keeps its rows but no file.
 */
export const specFiles = sqliteTable("spec_files", {
  listId: integer("list_id").primaryKey(),
  name: text("name").notNull().default(""),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
});

/**
 * The job's Drive files, read once on /specs so AscentBot can search them
 * without a model or Drive call per question (lib/specDocs). One row per job
 * and Drive file; a re-read of the same link replaces the row. `text` is the
 * PDF text layer with "[Page N]" headers, then its web links; "" when the file
 * could not be read, and `note` says why.
 */
export const specDocs = sqliteTable("spec_docs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(), // JobTread job id
  driveId: text("drive_id").notNull(),
  name: text("name").notNull().default(""),
  folder: text("folder").notNull().default(""), // path under the linked folder
  mimeType: text("mime_type").notNull().default(""),
  modified: text("modified").notNull().default(""), // Drive's, as read; "" retries on the next read
  pages: integer("pages").notNull().default(0),
  text: text("text").notNull().default(""),
  note: text("note").notNull().default(""),
  importedAt: text("imported_at").notNull(),
  importedBy: text("imported_by").notNull().default(""),
});

export type SpecDocRow = typeof specDocs.$inferSelect;

/**
 * The Drive files and folders linked to a job — ONE list, shared by
 * Specifications (read for AscentBot) and House Manual (Job files). `readAt`
 * is when Specifications last read the link for AscentBot; "" = never.
 */
export const jobSources = sqliteTable(
  "job_sources",
  {
    jobId: text("job_id").notNull(), // JobTread job id
    driveId: text("drive_id").notNull(),
    name: text("name").notNull().default(""),
    url: text("url").notNull().default(""),
    isFolder: integer("is_folder", { mode: "boolean" }).notNull().default(false),
    readAt: text("read_at").notNull().default(""),
    addedAt: text("added_at").notNull(),
    addedBy: text("added_by").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.driveId] })],
);

/**
 * A job's homeowner's manual, as the office edited it on /house-manual. One
 * row per job; `value` is a HouseManual (src/lib/houseManual.ts) as JSON. No
 * row means the page shows a fresh draft built from JobTread and the spec list.
 */
export const houseManuals = sqliteTable("house_manuals", {
  jobId: text("job_id").primaryKey(), // JobTread job id
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
  // The live copy the Squarespace page loads from /m/<publicToken>. Saving does
  // not touch it; only Publish does. Empty html = not published.
  publishedHtml: text("published_html").notNull().default(""),
  publishedAt: text("published_at").notNull().default(""),
  publishedBy: text("published_by").notNull().default(""),
  publicToken: text("public_token").notNull().default(""), // made once, kept through unpublish
});

/**
 * A job's Punch List (the final inspection checklist) on the Jobs page. One
 * row per job; `value` is a PunchState (src/lib/punchList.ts) as JSON. No row
 * means the job shows the whole template, nothing done.
 */
export const punchLists = sqliteTable("punch_lists", {
  jobId: text("job_id").primaryKey(), // JobTread job id
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

/**
 * An imported punch list: the app's working copy of a Google Sheet the office
 * copied from a customer (src/lib/punchSheet.ts). `value` is a PunchSheetState
 * as JSON. `version` goes up by one on every save, and a save that finds it
 * moved tries again, so two phones never overwrite each other.
 */
export const punchSheets = sqliteTable("punch_sheets", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull().default(""), // JobTread job id
  jobName: text("job_name").notNull().default(""),
  title: text("title").notNull(),
  spreadsheetId: text("spreadsheet_id").notNull(),
  gid: text("gid").notNull().default(""),
  sheetTitle: text("sheet_title").notNull().default(""),
  sheetUrl: text("sheet_url").notNull().default(""),
  value: text("value").notNull(),
  version: integer("version").notNull().default(0),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
});

/**
 * A job's Preconstruction Checklist (src/lib/preconChecklist.ts): one JSON
 * `PreconState` per job — step statuses and notes, hidden and added steps, open
 * questions. Companion data only.
 */
export const preconChecklists = sqliteTable("precon_checklists", {
  jobId: text("job_id").primaryKey(), // JobTread job id
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

/**
 * NOTES — kept forever (src/lib/notes.ts). One row per note, edited in place.
 * Nothing deletes a row here, and no route offers to.
 *
 *   job_id / job_label  the job ("" = no job); the label is a snapshot
 *   note_date           the day it is about, "YYYY-MM-DD"
 *   billing_ym          the billing month it belongs to, "YYYY-MM"
 *   involves            JSON array of names
 *   author_*            from the session, never the request body
 */
export const jobNotes = sqliteTable("job_notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull().default(""),
  jobLabel: text("job_label").notNull().default(""),
  noteDate: text("note_date").notNull(),
  billingYm: text("billing_ym").notNull(),
  body: text("body").notNull(),
  involves: text("involves").notNull().default("[]"),
  // JSON [{docId, label}] — the bills this note is about (JobTread document ids).
  bills: text("bills").notNull().default("[]"),
  authorEmail: text("author_email").notNull().default(""),
  authorName: text("author_name").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  editCount: integer("edit_count").notNull().default(0),
});

/**
 * Every edit to a note, append-only: the whole note (the NoteFields JSON)
 * before and after one save, with who saved it and when. Never updated,
 * never deleted, never trimmed.
 */
export const jobNoteEdits = sqliteTable("job_note_edits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  noteId: integer("note_id").notNull(),
  editedAt: text("edited_at").notNull(),
  editedByEmail: text("edited_by_email").notNull().default(""),
  editedByName: text("edited_by_name").notNull().default(""),
  before: text("before").notNull(),
  after: text("after").notNull(),
});

/**
 * JOB DEPOSITS — one row per job: the deposit amount and the JobTread payments
 * that paid it. Its draws are `deposit_draws`. See src/lib/depositLinks.ts.
 *
 *   deposit_amount       what the client paid up front. Null: none entered.
 *   deposit_payment_ids  JSON list of the JobTread payment ids that paid it.
 *   draws_imported       1 once the job's deposit was moved from the 2026-10
 *                        model (`importOldDeposit`).
 *   previously_applied   read once, by that move; nothing else reads it.
 *
 * The table also holds five retired columns (payment_ids, opening_amount,
 * opening_as_of, draw_rule, draw_amount) from the first deposit model. Nothing
 * reads them.
 */
export const depositLinks = sqliteTable("deposit_links", {
  jobId: text("job_id").primaryKey(),
  depositAmount: real("deposit_amount"),
  depositPaymentIds: text("deposit_payment_ids").notNull().default("[]"),
  drawsImported: integer("draws_imported").notNull().default(0),
  previouslyApplied: real("previously_applied").notNull().default(0),
  note: text("note").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

export type DepositLinksRow = typeof depositLinks.$inferSelect;

/**
 * A DRAW on a job's deposit: an amount taken off it, optionally attached to the
 * Deposit (CD) line on the client invoice that took it. See
 * src/lib/depositLinks.ts.
 */
export const depositDraws = sqliteTable("deposit_draws", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jobId: text("job_id").notNull(),
  amount: real("amount").notNull(),
  date: text("date").notNull().default(""), // YYYY-MM-DD
  note: text("note").notNull().default(""),
  lineId: text("line_id"), // JobTread CD line
  createdAt: text("created_at").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
});

/**
 * MONTH ACTION STAMPS — the last time a month-closing action ran, for the
 * "ran Oct 3" stamps on the Tracking Sheets all-jobs cards. One row per
 * (action, scope, ym), overwritten by the next run: a stamp, not a journal.
 * See src/lib/monthActions.ts.
 *
 * `scope` is the id the action ran on — the JobTread job id for
 * "document-access", the tracking-sheet project id for "tracking-sync", and ""
 * for the company-wide "labor-report".
 */
export const monthActionRuns = sqliteTable(
  "month_action_runs",
  {
    action: text("action").notNull(),
    scope: text("scope").notNull().default(""),
    ym: text("ym").notNull(), // "2026-09"
    at: text("at").notNull(), // ISO timestamp
    by: text("by").notNull().default(""), // signed-in email
    note: text("note").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.action, t.scope, t.ym] })],
);

export type MonthActionRunRow = typeof monthActionRuns.$inferSelect;

/**
 * AI USAGE — one row per Claude call the app makes, priced when recorded.
 * Written by `trackClaudeUsage` (src/lib/aiUsage.ts), best-effort; read by the
 * AI Cost admin page and the Checks page's per-run cost. `cost_usd` is null for
 * a model with no price on file, so its tokens are kept and never misread as
 * free.
 */
export const aiUsage = sqliteTable("ai_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  at: text("at").notNull(),
  /** What the call was for — "invoice-review.summary", "bill-extract", "chat". */
  feature: text("feature").notNull(),
  model: text("model").notNull().default(""),
  /** What it was about — a billing month, a bill id. "" when nothing narrower fits. */
  ref: text("ref").notNull().default(""),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  costUsd: real("cost_usd"),
});

/**
 * NEW-HIRE PAPERWORK — /onboarding (the new hire) and /onboarding/office (the
 * office). See src/lib/onboarding/store.ts.
 *
 * onboarding_forms        one row per blank form the office uploaded (W-4,
 *                         I-9, Direct Deposit…): the PDF, and the field setup
 *                         as JSON (src/lib/onboarding/fields.ts FieldConfig[]).
 * onboarding_intakes      one row per invited new hire, keyed on the sign-in
 *                         email. `profile` is the profile step's answers as
 *                         JSON; the roster row (Employee tab) gets the same
 *                         values. No Social Security number is ever stored.
 * onboarding_submissions  one FILLED, signed PDF per hire per form. These hold
 *                         SSNs and bank numbers, so "Sent to bookkeeper" on the
 *                         office page deletes them.
 */
export const onboardingForms = sqliteTable("onboarding_forms", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  fileName: text("file_name").notNull().default(""),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  fields: text("fields").notNull().default("[]"),
  pages: integer("pages").notNull().default(0),
  sort: integer("sort").notNull().default(0),
  active: integer("active").notNull().default(1),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const onboardingIntakes = sqliteTable("onboarding_intakes", {
  email: text("email").primaryKey(), // lower-cased sign-in email
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name").notNull().default(""),
  position: text("position").notNull().default(""),
  hireDate: text("hire_date").notNull().default(""), // YYYY-MM-DD or ""
  employeeId: text("employee_id").notNull().default(""), // the Employee tab row
  profile: text("profile").notNull().default("{}"),
  profileAt: text("profile_at"),
  invitedAt: text("invited_at").notNull(),
  invitedBy: text("invited_by").notNull().default(""),
  sentAt: text("sent_at"),
  sentBy: text("sent_by").notNull().default(""),
});

export const onboardingSubmissions = sqliteTable(
  "onboarding_submissions",
  {
    email: text("email").notNull(),
    formId: integer("form_id").notNull(),
    formName: text("form_name").notNull().default(""),
    bytes: blob("bytes", { mode: "buffer" }).notNull(),
    signedName: text("signed_name").notNull().default(""),
    submittedAt: text("submitted_at").notNull(),
    ip: text("ip").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.email, t.formId] })],
);

/**
 * ASCENTBOT MEMORY — the Google Chat bot (src/app/api/google-chat). See
 * src/lib/chatMemory.ts.
 *
 * chat_space_jobs  which JobTread job a Google Chat space is about. Set when
 *                  someone tells the bot ("this space is for the Smith job").
 * chat_turns       every question the bot was asked, every answer it gave and
 *                  every decision it was told to remember. Keyed by space AND
 *                  job, so a decision stays findable if the job gets a new
 *                  space. `thread` is Google's thread name, kept for the day
 *                  the bot reads whole threads.
 */
export const chatSpaceJobs = sqliteTable("chat_space_jobs", {
  space: text("space").primaryKey(), // Google's "spaces/AAAA…"
  jobId: text("job_id").notNull(),
  jobName: text("job_name").notNull().default(""),
  linkedBy: text("linked_by").notNull().default(""), // email
  linkedAt: text("linked_at").notNull(),
});

export const chatTurns = sqliteTable("chat_turns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  space: text("space").notNull(),
  thread: text("thread").notNull().default(""),
  jobId: text("job_id").notNull().default(""), // "" when the space is not linked
  kind: text("kind").notNull(), // question | answer | note
  author: text("author").notNull().default(""), // display name; "" for an answer
  text: text("text").notNull(),
  at: text("at").notNull(),
});

/**
 * The text of a file AscentBot has opened (fileReader.ts), kept so the next
 * page, or the next question about it, needs no second fetch or scan read.
 * `key` is "drive:<id>" or "jobtread:<id>".
 */
export const fileTexts = sqliteTable("file_texts", {
  key: text("key").primaryKey(),
  name: text("name").notNull().default(""),
  pages: integer("pages").notNull().default(0),
  text: text("text").notNull().default(""),
  note: text("note").notNull().default(""),
  readAt: text("read_at").notNull(),
});

/**
 * Whether a bill's scanned invoice is handwritten (src/lib/billHandwriting.ts).
 * Claude looks at the scan once; the answer is kept here so the bill lists can
 * show the ✍ chip without a second call. Companion-only, never JobTread.
 */
export const billHandwriting = sqliteTable("bill_handwriting", {
  docId: text("doc_id").primaryKey(),
  fileId: text("file_id").notNull().default(""),
  handwritten: integer("handwritten", { mode: "boolean" }).notNull().default(false),
  checkedAt: text("checked_at").notNull(),
});

/**
 * The Signal chats on the office Mac mini (signalChats.ts), reported by
 * scripts/signal-sync/ each run and assigned on the AscentBot page. `rule`:
 * "" = not set yet, "job", "office" or "skip". Only "job" and "office" chats
 * are sent. `sent_to` is Signal's received_at of the newest message stored, so
 * the next run sends only what is newer; 0 = send its whole history.
 */
export const signalChats = sqliteTable("signal_chats", {
  chat: text("chat").primaryKey(), // the chat's name in Signal
  type: text("type").notNull().default(""), // group | private
  messages: integer("messages").notNull().default(0),
  lastAt: text("last_at").notNull().default(""),
  rule: text("rule").notNull().default(""),
  jobId: text("job_id").notNull().default(""),
  jobName: text("job_name").notNull().default(""),
  sentTo: integer("sent_to").notNull().default(0),
  setBy: text("set_by").notNull().default(""),
  setAt: text("set_at").notNull().default(""),
  seenAt: text("seen_at").notNull(),
});

/** How far AscentBot has read each job space's messages (chatSync.ts): the newest createTime stored. */
export const chatSpaceSync = sqliteTable("chat_space_sync", {
  space: text("space").primaryKey(),
  syncedTo: text("synced_to").notNull(),
});

/**
 * Display names of the people seen in Chat, keyed by Google's "users/123". The
 * Chat API lists a message's sender by that id alone under app authentication,
 * so names are learned from the events people send the bot.
 */
export const chatUsers = sqliteTable("chat_users", {
  user: text("user").primaryKey(),
  name: text("name").notNull().default(""),
  email: text("email").notNull().default(""),
  seenAt: text("seen_at").notNull(),
});

/**
 * Who may ask AscentBot and what their answers may draw on (src/lib/botAccess.ts,
 * src/lib/botUsers.ts; edited on /ascentbot, admin only).
 *
 * bot_roles  a named set of areas ("financials", "staff", "email"). Job
 *            knowledge is not an area: every allowed asker has it.
 * bot_users  one row per Workspace email, pointing at a role. `active` = 0
 *            keeps the row and the role but stops the bot answering them.
 *
 * Seeded once, when the tables are first created: roles "Full access" and
 * "Jobs only", and the five pilot askers on Full access.
 */
export const botRoles = sqliteTable("bot_roles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  areas: text("areas").notNull().default("[]"), // JSON BotArea[]
  createdAt: text("created_at").notNull(),
});

export const botUsers = sqliteTable("bot_users", {
  email: text("email").primaryKey(), // lower-case
  name: text("name").notNull().default(""),
  roleId: text("role_id").notNull(),
  active: integer("active").notNull().default(1),
  addedBy: text("added_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Per-vendor COI request state (src/lib/vendorCoi.ts, /api/vendor-coi/status).
 * The expiry date lives in JobTread's "COI Expires" field, not here.
 *
 * last_requested_on  "YYYY-MM-DD" of the last COI request, or "".
 * coi_needed         1 = needs a COI, 0 = never asked, NULL = decide from the
 *                    vendor's JobTread Type and COI_EXEMPT_NAMES.
 * lien_waivers       1 = gives lien waivers, 0 = does not, NULL = decide from
 *                    the vendor's JobTread Type (src/lib/lienWaivers.ts).
 *
 * Seeded once with the Oct 23, 2026 request (COI_REQUEST_SEED).
 */
export const vendorCoi = sqliteTable("vendor_coi", {
  accountId: text("account_id").primaryKey(),
  lastRequestedOn: text("last_requested_on").notNull().default(""),
  coiNeeded: integer("coi_needed"),
  lienWaivers: integer("lien_waivers"),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

/**
 * LIEN WAIVERS (src/lib/lienWaivers.ts). One row per JobTread vendor bill and
 * kind ("conditional" | "unconditional"): the date it came in and, when the
 * office kept it, the file in the row as a BLOB (4 MB cap, the
 * `company_documents` rules). Companion-only; nothing here is JobTread data.
 */
export const lienWaivers = sqliteTable(
  "lien_waivers",
  {
    billId: text("bill_id").notNull(), // JobTread document id
    kind: text("kind").notNull(),
    receivedOn: text("received_on").notNull(), // YYYY-MM-DD
    fileName: text("file_name").notNull().default(""),
    mime: text("mime").notNull().default(""),
    size: integer("size").notNull().default(0),
    bytes: blob("bytes", { mode: "buffer" }),
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.billId, t.kind] })],
);

/**
 * A job's Closeout checklist (src/lib/jobCloseout.ts), one JSON row per job.
 * `job_closeout_settings` holds company-wide links (the warranty letter).
 */
export const jobCloseouts = sqliteTable("job_closeouts", {
  jobId: text("job_id").primaryKey(), // JobTread job id
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull().default(""), // signed-in email
});

export const jobCloseoutSettings = sqliteTable("job_closeout_settings", {
  key: text("key").primaryKey(), // "warranty-letter"
  value: text("value").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

/** The four blank lien waiver forms the office links, by key (WAIVER_FORMS). */
export const lienWaiverForms = sqliteTable("lien_waiver_forms", {
  key: text("key").primaryKey(),
  url: text("url").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

/**
 * The tool schedule (src/lib/toolSchedule.ts; docs/CODEBASE_DIRS.md).
 * JobTread has no equipment object and links no schedule task to a cost code, so
 * the plan lives here and the schedule is only read.
 *
 * tool_kinds         a tool type the office added by hand — one the Tools list
 *                    has no tool of ("Scissor lift"). Owned types come from the
 *                    Tools list's ToolType column.
 * tool_kind_codes    RETIRED 2026-11-10 (cost codes dropped); kept, unread.
 * tool_kind_members  RETIRED 2026-11-10 (a tool's type is its ToolType); kept, unread.
 * task_code_rules    RETIRED 2026-11-10 (see task_tool_rules); kept, unread.
 *                    Was: how a schedule task resolved to a cost code. `match` is
 *                    task | name | taskType | phase; `match_key` is the task id,
 *                    the normalized name, the task type id or the normalized
 *                    phase. cost_code_id NULL = "needs no tools".
 * tool_holds         a tool booked by hand, outside the schedule: for a job
 *                    (job_id), or a place that is not a job (job_id "",
 *                    job_name "Shop", "Out for repair").
 * tool_job_excludes  a job whose schedule the tool schedule ignores (a PreCon
 *                    copy of another job's Gantt would double its demand).
 */
export const toolKinds = sqliteTable("tool_kinds", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  notes: text("notes").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const toolKindCodes = sqliteTable(
  "tool_kind_codes",
  {
    kindId: integer("kind_id").notNull(),
    costCodeId: text("cost_code_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kindId, t.costCodeId] })],
);

export const toolKindMembers = sqliteTable("tool_kind_members", {
  toolId: text("tool_id").primaryKey(),
  kindId: integer("kind_id").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export const taskCodeRules = sqliteTable(
  "task_code_rules",
  {
    match: text("match").notNull(),
    matchKey: text("match_key").notNull(),
    costCodeId: text("cost_code_id"),
    label: text("label").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.match, t.matchKey] })],
);

/**
 * Which tool types a schedule task needs (lib/toolSchedule.ts). One row per
 * tool type; kind_id 0 alone means "needs no tools". `match` is task | name |
 * taskType | phase and `match_key` the task id, normalized name, task type id
 * or normalized phase. Replaced task_code_rules + tool_kind_codes on
 * 2026-11-10, when the owner dropped the cost-code step; those two tables are
 * kept, unread, so no saved row is destroyed.
 */
export const taskToolRules = sqliteTable(
  "task_tool_rules",
  {
    match: text("match").notNull(),
    matchKey: text("match_key").notNull(),
    kindId: integer("kind_id").notNull(),
    label: text("label").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.match, t.matchKey, t.kindId] })],
);

/**
 * What a schedule task needs (lib/toolSchedule.ts), one row per need: `target`
 * is "tool:<Tools-list id>" (that tool), "type:<normalized ToolType>" (any tool
 * of that type) or "none" ("needs no tools"). `match` / `match_key` as in
 * task_tool_rules. Replaced task_tool_rules on 2026-11-10, when the catalogue
 * became the Tools list itself; that table is still read as a fallback, its
 * tool kinds read as types, until a rule is saved again.
 */
export const taskToolNeeds = sqliteTable(
  "task_tool_needs",
  {
    match: text("match").notNull(),
    matchKey: text("match_key").notNull(),
    target: text("target").notNull(),
    label: text("label").notNull().default(""),
    updatedBy: text("updated_by").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.match, t.matchKey, t.target] })],
);

export const toolHolds = sqliteTable("tool_holds", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kindId: integer("kind_id").notNull(),
  /** "tool:<id>" or "type:<key>"; "" on older rows = the tool type `kind_id` names. */
  target: text("target").notNull().default(""),
  jobId: text("job_id").notNull(),
  jobName: text("job_name").notNull().default(""),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  qty: integer("qty").notNull().default(1),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const toolJobExcludes = sqliteTable("tool_job_excludes", {
  jobId: text("job_id").primaryKey(),
  jobName: text("job_name").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

/**
 * tool_trailer_items  a Tools-list tool that rides in a trailer (a tool of a
 *                     trailer type, `isTrailerType`). It goes where the
 *                     trailer goes: its location follows the trailer's, and
 *                     booking the trailer books it too. One trailer per tool.
 */
export const toolTrailerItems = sqliteTable("tool_trailer_items", {
  toolId: text("tool_id").primaryKey(),
  trailerId: text("trailer_id").notNull(),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

/**
 * BATCH ADD — tools photographed on a phone in a fast run (QR → tool photo →
 * serial photo → extras), waiting for Claude Code on the office Mac to read the
 * photos and fill the details in (lib/toolBatch.ts, skill /tool-batch).
 *
 * tool_batch_items   one captured tool. `id` is made on the phone, so a retried
 *                    upload never makes a second row. `tool_id` is the QR value,
 *                    or an assigned `noqr-xxxxx` when the scan was skipped.
 *                    status: capturing → ready → analyzing → added | error.
 *                    mode "update" fills in a tool already on the list (a known
 *                    QR scanned in Batch add, or "Ask Claude" in Edit).
 *                    `result` is the JSON Claude filled in.
 * tool_batch_photos  the photos. role: tool | serial | extra. Kept 30 days after
 *                    the tool is added (the tool photo also goes to Drive).
 * tool_batch_events  the analysis log: request (the Analyze button), started,
 *                    done, error. The office Mac reads it to decide a run is due.
 */
export const toolBatchItems = sqliteTable("tool_batch_items", {
  id: text("id").primaryKey(),
  toolId: text("tool_id").notNull(),
  idSource: text("id_source").notNull().default("qr"), // qr | assigned | existing
  // add = a new tool for the Tools list; update = fill in a tool already on it.
  mode: text("mode").notNull().default("add"),
  location: text("location").notNull().default(""), // nearest job site (Project id) from the phone's GPS
  runId: text("run_id").notNull().default(""), // the analysis run that holds it
  status: text("status").notNull().default("capturing"),
  result: text("result").notNull().default(""),
  error: text("error").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const toolBatchPhotos = sqliteTable("tool_batch_photos", {
  id: text("id").primaryKey(),
  itemId: text("item_id").notNull(),
  role: text("role").notNull(), // tool | serial | extra
  mime: text("mime").notNull().default("image/jpeg"),
  bytes: blob("bytes", { mode: "buffer" }).notNull(),
  createdAt: text("created_at").notNull(),
});

export const toolBatchEvents = sqliteTable("tool_batch_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(), // request | started | done | error
  message: text("message").notNull().default(""),
  by: text("by").notNull().default(""),
  at: text("at").notNull(),
});

/**
 * STAGE 7 — the Tools list, moving off the Project Database "Tools" tab
 * (ARCHITECTURE_REVIEW.md finding 1 and Stage 7).
 *
 * One row per tool, keyed by the sheet's ToolId. The columns are the fields
 * Apps Script's tool object carries; `locationLabel` and `photoUrl` are derived
 * (from the Projects tab and from `photoLink`), so they are not stored. Until
 * reads flip, NOTHING reads this table: the sheet is still the record, and
 * `lib/sheetTables.ts` copies each write here only when
 * COMPANION_TOOLS_DB_WRITES is "true".
 */
export const tools = sqliteTable("tools", {
  id: text("id").primaryKey(), // ToolId
  name: text("name").notNull().default(""),
  type: text("type").notNull().default(""),
  condition: text("condition").notNull().default(""),
  toolGroup: text("tool_group").notNull().default(""),
  serial: text("serial").notNull().default(""),
  accessories: text("accessories").notNull().default(""),
  location: text("location").notNull().default(""), // ProjectID
  lastscan: text("lastscan").notNull().default(""), // as the sheet shows it
  lastScanEmail: text("last_scan_email").notNull().default(""),
  photoLink: text("photo_link").notNull().default(""), // Drive share URL
  updatedAt: text("updated_at").notNull().default(""),
});

/**
 * STAGE 7 — logged mileage trips, moving off the "Mileage" tab. Same status as
 * `tools` above: written only when COMPANION_MILEAGE_DB_WRITES is "true", read
 * by nothing yet.
 *
 * Key = TripID + Client Key, because TripID is a to-the-second timestamp and
 * two drivers can share one. `row` is the whole sheet row as JSON ({header:
 * value}, exactly what `listMileage` answers), so a read can return the shape
 * the page already takes. The named columns are only what a read filters on.
 * ponytail: a keyless legacy row that shares its TripID with another keyless
 * row collapses into one here; split the columns out if a report ever needs SQL
 * over the rest.
 */
export const mileageTrips = sqliteTable(
  "mileage_trips",
  {
    tripId: text("trip_id").notNull(),
    clientKey: text("client_key").notNull().default(""),
    date: text("date").notNull().default(""), // YYYY-MM-DD
    driver: text("driver").notNull().default(""),
    loggedBy: text("logged_by").notNull().default(""), // lowercased email
    miles: real("miles").notNull().default(0),
    row: text("row").notNull().default("{}"),
    updatedAt: text("updated_at").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.clientKey] })],
);

/**
 * STAGE 7 — requisitions, moving off the "Requisitions" tab. Same status as
 * `mileage_trips`: written only when COMPANION_REQUISITIONS_DB_WRITES is
 * "true", read by nothing yet. `row` is the whole sheet row as JSON ({header:
 * value}, exactly what `listRequisitions` answers); the named columns are only
 * what a read filters on.
 */
export const requisitions = sqliteTable("requisitions", {
  reqId: text("req_id").primaryKey(),
  date: text("date").notNull().default(""), // YYYY-MM-DD
  requestedBy: text("requested_by").notNull().default(""),
  requesterEmail: text("requester_email").notNull().default(""), // lowercased
  status: text("status").notNull().default(""),
  row: text("row").notNull().default("{}"),
  updatedAt: text("updated_at").notNull().default(""),
});

/** One row per "Split bill" (/api/split-bill): the new bill, the bill it came
 *  from, and the original's total and line count at the split. Read by
 *  src/lib/splitCheck.ts to say whether the pieces still add up. */
export const billSplits = sqliteTable("bill_splits", {
  newDocId: text("new_doc_id").primaryKey(),
  originalDocId: text("original_doc_id").notNull(),
  originalTotal: real("original_total").notNull(),
  originalLineCount: integer("original_line_count").notNull(),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

/**
 * BILL DELETIONS (owner, 2026-12-01). Office and lead mark a bill for deletion;
 * admin deletes it. One row per mark, or per admin delete with no mark. Before
 * the delete, `snapshot` takes the whole bill (header, lines, file names) as
 * JSON, so the bill stays in the app's history after JobTread no longer has it.
 * Status: marked → deleted | cancelled. At most one open ("marked") row per
 * bill (partial unique index). Rules: src/lib/billDeletionRules.ts; DB:
 * src/lib/billDeletions.ts.
 */
export const billDeletions = sqliteTable("bill_deletions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  docId: text("doc_id").notNull(),
  status: text("status").notNull().default("marked"),
  reason: text("reason").notNull().default(""),
  vendor: text("vendor").notNull().default(""),
  jobId: text("job_id").notNull().default(""),
  jobName: text("job_name").notNull().default(""),
  number: text("number").notNull().default(""),
  externalId: text("external_id").notNull().default(""),
  issueDate: text("issue_date").notNull().default(""),
  amount: real("amount").notNull().default(0),
  billType: text("bill_type").notNull().default(""),
  markedBy: text("marked_by").notNull().default(""),
  markedAt: text("marked_at").notNull().default(""),
  deletedBy: text("deleted_by").notNull().default(""),
  deletedAt: text("deleted_at").notNull().default(""),
  cancelledBy: text("cancelled_by").notNull().default(""),
  cancelledAt: text("cancelled_at").notNull().default(""),
  pdfUrl: text("pdf_url").notNull().default(""),
  lastError: text("last_error").notNull().default(""),
  snapshot: text("snapshot").notNull().default(""),
});

/**
 * LEAD RESEARCH — a property dossier for one lead, gathered by Claude Code on
 * Opus on the office Mac mini or the owner's MacBook (skill /lead-research,
 * scripts/lead-research/). It replaces the appscript ParcelEnrichment.js
 * assessor lookup. Logic: src/lib/leadResearch.ts; rules: leadResearchRules.ts.
 *
 * lead_research        one row per run. `lead_key` is the board's lead id: a
 *                      JobTread account id, or "inq_…" for a lead not yet in
 *                      JobTread. status: requested → running → ready (penciled
 *                      in, waiting for review) → reviewed; or error / cancelled.
 *                      The dossier is JSON: `proposals` (JobTread fields),
 *                      `facts` (the app's own property fields), `permits`,
 *                      `sources`. Nothing reaches JobTread until a person
 *                      approves it on /leads/research/<id>.
 * lead_research_files  the photos and documents the run downloaded, held here
 *                      until review. Approve uploads each to JobTread folder
 *                      "Background" and drops the bytes; discard drops them.
 *                      A file is stored in chunks (lead_research_chunks)
 *                      because a Vercel request body stops at 4.5 MB.
 */
export const leadResearch = sqliteTable("lead_research", {
  id: text("id").primaryKey(),
  leadKey: text("lead_key").notNull(),
  leadName: text("lead_name").notNull().default(""),
  address: text("address").notNull().default(""),
  status: text("status").notNull().default("requested"),
  requestNote: text("request_note").notNull().default(""), // what the office asked to look at
  requestedBy: text("requested_by").notNull().default(""),
  requestedAt: text("requested_at").notNull(),
  runner: text("runner").notNull().default(""), // the Mac that ran it
  startedAt: text("started_at").notNull().default(""),
  finishedAt: text("finished_at").notNull().default(""),
  summary: text("summary").notNull().default(""),
  match: text("match").notNull().default(""), // JSON {confidence, note, parcel}
  dossier: text("dossier").notNull().default(""), // JSON — see leadResearchRules.ts
  error: text("error").notNull().default(""),
  reviewedBy: text("reviewed_by").notNull().default(""),
  reviewedAt: text("reviewed_at").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});

export type LeadResearchRow = typeof leadResearch.$inferSelect;

export const leadResearchFiles = sqliteTable("lead_research_files", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("document"), // photo | document
  mime: text("mime").notNull().default("application/octet-stream"),
  size: integer("size").notNull().default(0),
  chunks: integer("chunks").notNull().default(0), // chunks expected
  source: text("source").notNull().default(""), // where it came from (URL)
  description: text("description").notNull().default(""),
  // staged | uploaded | discarded
  status: text("status").notNull().default("staged"),
  jtFileId: text("jt_file_id").notNull().default(""),
  error: text("error").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export type LeadResearchFileRow = typeof leadResearchFiles.$inferSelect;

export const leadResearchChunks = sqliteTable(
  "lead_research_chunks",
  {
    fileId: text("file_id").notNull(),
    seq: integer("seq").notNull(),
    bytes: blob("bytes", { mode: "buffer" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.seq] })],
);

/**
 * AI SCRIPTS — the Claude Code scripts the Macs run (scripts/<id>/run.sh),
 * managed from /ai-scripts. The script list itself is code: src/lib/agentScripts.ts.
 * Logic: src/lib/agentRuns.ts. The Macs reach it through
 * /api/invoice-review/agent/progress via scripts/agent-progress/agent-run.mjs.
 *
 * agent_script_settings  one row per script: model, paused, extra
 *                        instructions, max turns, and a pending "Run now".
 *                        No row = the registry's defaults.
 * agent_runs             one row per Claude Code run: which script, Mac and
 *                        model, its state, the last step, cost and tokens.
 *                        `ref` ties it to the feature's own record (a lead
 *                        research run id). `stop_requested_at` is the Stop
 *                        button; the Mac sees it on its next report.
 * agent_run_events       the steps of a run, read off Claude Code's own
 *                        stream-json output (no extra tokens). Pruned at 30 days.
 * agent_machines         each Mac that checked in, when, and per script.
 */
export const agentScriptSettings = sqliteTable("agent_script_settings", {
  scriptId: text("script_id").primaryKey(),
  model: text("model").notNull().default(""), // "" = the registry default
  paused: integer("paused").notNull().default(0),
  extraPrompt: text("extra_prompt").notNull().default(""),
  maxTurns: integer("max_turns").notNull().default(0), // 0 = no limit
  runRequestedAt: text("run_requested_at").notNull().default(""),
  runRequestedBy: text("run_requested_by").notNull().default(""),
  runArg: text("run_arg").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
});

export const agentRuns = sqliteTable("agent_runs", {
  id: text("id").primaryKey(),
  scriptId: text("script_id").notNull(),
  machine: text("machine").notNull().default(""),
  model: text("model").notNull().default(""),
  title: text("title").notNull().default(""),
  ref: text("ref").notNull().default(""),
  status: text("status").notNull().default("running"), // running | done | error | stopped
  startedAt: text("started_at").notNull(),
  endedAt: text("ended_at").notNull().default(""),
  lastEventAt: text("last_event_at").notNull().default(""),
  lastStep: text("last_step").notNull().default(""),
  steps: integer("steps").notNull().default(0),
  costUsd: real("cost_usd"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  result: text("result").notNull().default(""),
  stopRequestedAt: text("stop_requested_at").notNull().default(""),
  stopRequestedBy: text("stop_requested_by").notNull().default(""),
});

export type AgentRunRow = typeof agentRuns.$inferSelect;

export const agentRunEvents = sqliteTable("agent_run_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  runId: text("run_id").notNull(),
  at: text("at").notNull(),
  kind: text("kind").notNull().default("step"), // step | note | error
  text: text("text").notNull().default(""),
});

export const agentMachines = sqliteTable("agent_machines", {
  name: text("name").primaryKey(),
  lastSeenAt: text("last_seen_at").notNull(),
  scripts: text("scripts").notNull().default("{}"), // JSON { scriptId: lastCheckAt }
  // The commit its repo copy is on, and what its updater last did
  // (scripts/mac-update/update.sh).
  codeVersion: text("code_version").notNull().default(""),
  codeNote: text("code_note").notNull().default(""),
  codeCheckedAt: text("code_checked_at").notNull().default(""),
});

/** Roadmap — each person's priority (0–3) for each proposed feature in src/lib/roadmap.ts. */
export const roadmapVotes = sqliteTable(
  "roadmap_votes",
  {
    email: text("email").notNull(),
    feature: text("feature").notNull(),
    score: integer("score").notNull(),
    name: text("name").notNull().default(""),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.email, t.feature] })],
);
