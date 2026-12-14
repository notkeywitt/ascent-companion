import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { BOT_SEED_ROLES, BOT_SEED_USERS } from "@/lib/botAccess";
import { COI_REQUEST_SEED } from "@/lib/vendorCoi";

// The libSQL client and its Drizzle wrapper are built LAZILY — on first use, not
// at module import.
//
// `next build` imports every route to collect page data, and a module-scope
// createClient() opened ./data/companion.db at IMPORT time. `data/` is
// gitignored, so a clean clone failed the entire build with ConnectionFailed —
// it only ever passed on a machine that already had the directory. Deferring
// construction to the first query means the build never touches the DB, and an
// unreachable database now fails at the query (with a useful stack) instead of
// at import of an unrelated route.
let _client: ReturnType<typeof createClient> | null = null;

function getClient(): ReturnType<typeof createClient> {
  if (!_client) {
    // Local file by default; point DATABASE_URL at Turso/hosted libSQL for deploy.
    const url = process.env.DATABASE_URL ?? "file:./data/companion.db";
    const authToken = process.env.DATABASE_AUTH_TOKEN; // only needed for hosted
    _client = createClient(authToken ? { url, authToken } : { url });
  }
  return _client;
}

/**
 * The raw libSQL client, for the few call sites that need `batch()` (many writes
 * in one round trip) or FTS5 SQL Drizzle can't model — e.g. the bill-search
 * indexer in src/lib/billSearch.ts. Prefer the typed `db` handle everywhere else.
 */
export function rawDb(): ReturnType<typeof createClient> {
  return getClient();
}

function buildDb() {
  return drizzle(getClient(), { schema });
}
type Db = ReturnType<typeof buildDb>;
let _db: Db | null = null;

function getDb(): Db {
  if (!_db) _db = buildDb();
  return _db;
}

/**
 * The Drizzle handle. A Proxy so `import { db } from "@/db"` stays unchanged
 * across all call sites: nothing is constructed until the first property access
 * (i.e. the first real query), which is what keeps the client out of the build.
 */
export const db: Db = new Proxy({} as Db, {
  get(_target, prop) {
    // Read off the real instance directly (this === real), NOT via a receiver of
    // the Proxy — that would route any `this`-using getter back through here.
    // Methods are bound to real so `db.select()` keeps its receiver.
    const real = getDb();
    const value = (real as unknown as Record<string | symbol, unknown>)[prop];
    return typeof value === "function" ? value.bind(real) : value;
  },
});

/**
 * Idempotent schema creation, run before queries in each route so we don't need a
 * separate migration step for the local file during early dev.
 *
 * In production the DB is hosted (Turso), so every statement in `applySchema` is a
 * network round trip — and a serverless instance starts cold with `ensured` unset,
 * so the whole block used to re-run on the first request each instance served
 * (~24 sequential round trips in front of a one-row lookup). Now a warm database
 * costs ONE read: `SCHEMA_FINGERPRINT` is stored in `schema_meta`, and a match
 * short-circuits.
 *
 * ⚠️ The fingerprint is a PINNED CONSTANT, not a hash taken at runtime. It used to
 * be `fingerprintOf(applySchema.toString())`, but this module is compiled twice —
 * into the Edge middleware bundle and into the Node server chunk — and the two
 * minified copies hash differently. Each runtime kept overwriting the other's
 * marker, so every new instance re-ran all ~110 statements in sequence (~11 s).
 * On 2026-11-02 that put 15 s in front of /employee-time and ~1,000 Turso calls
 * into one minute.
 *
 * The constant is the hash of `applySchema`'s TypeScript SOURCE, which both
 * bundles share. `src/db/schemaFingerprint.test.ts` recomputes it from this file
 * and fails with the new value when a statement changes, so a schema edit still
 * cannot ship with a stale marker — `npm run ship` and the lander run that test.
 *
 * The in-flight promise is shared, so concurrent first-callers in one instance wait
 * on a single run instead of each starting their own; a failure clears it so the
 * next caller retries rather than inheriting a rejected promise.
 */
let ensuring: Promise<void> | null = null;

export function ensureDb(): Promise<void> {
  if (!ensuring) {
    ensuring = runEnsure().catch((err) => {
      ensuring = null;
      throw err;
    });
  }
  return ensuring;
}

/**
 * FNV-1a over a string. Deliberately hand-rolled rather than `node:crypto`: this
 * module is reachable from the Edge middleware bundle (via auth.ts), which cannot
 * import node: builtins. It only has to detect change, not resist anything.
 */
export function fingerprintOf(source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${source.length.toString(36)}-${h.toString(36)}`;
}

/**
 * `fingerprintOf` over `applySchema`'s source text in this file. Update it to the
 * value `schemaFingerprint.test.ts` prints whenever you change `applySchema`.
 */
export const SCHEMA_FINGERPRINT = "1nt6-qmg560";

async function runEnsure(): Promise<void> {
  const fingerprint = SCHEMA_FINGERPRINT;
  try {
    const r = await getClient().execute("SELECT value FROM schema_meta WHERE key = 'fingerprint'");
    if (r.rows[0]?.value === fingerprint) return; // schema already at this revision
  } catch {
    /* schema_meta doesn't exist yet — first run against this database */
  }
  await applySchema();
  // Marker written LAST, so a run that dies partway leaves it stale and the next
  // caller re-applies rather than skipping an incomplete schema.
  await getClient().execute(
    `CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  );
  await getClient().execute({
    sql: `INSERT INTO schema_meta (key, value) VALUES ('fingerprint', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    args: [fingerprint],
  });
}

/** Every DDL statement for the companion DB. Idempotent — safe to re-run in full. */
async function applySchema() {
  // email → JobTread identity, cached from the Employee roster so a page load
  // costs one DB read instead of a ~3 s Apps Script round trip (see the table's
  // note in db/schema.ts and lib/jtUserLink.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS jt_user_links (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      jt_user_id TEXT NOT NULL DEFAULT '',
      jt_user_name TEXT NOT NULL DEFAULT '',
      employee_id TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS rfis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      question TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      assignee TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      date_sent TEXT NOT NULL DEFAULT '',
      date_answered TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // Migrations for DBs created before these columns existed (idempotent).
  for (const alter of [
    "ALTER TABLE rfis ADD COLUMN date_sent TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE rfis ADD COLUMN date_answered TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS feature_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      requester TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  for (const alter of [
    "ALTER TABLE feature_requests ADD COLUMN push_through INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE feature_requests ADD COLUMN result TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS allowed_users (
      email TEXT PRIMARY KEY,
      added_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'field',
      views_allow TEXT NOT NULL DEFAULT '[]',
      views_deny TEXT NOT NULL DEFAULT '[]'
    )
  `);
  // Migrations for DBs created before roles/overrides existed (idempotent —
  // each throws once the column is present). Pre-existing members backfill to
  // 'field'; re-grade them on /admin after deploy.
  for (const alter of [
    "ALTER TABLE allowed_users ADD COLUMN role TEXT NOT NULL DEFAULT 'field'",
    "ALTER TABLE allowed_users ADD COLUMN views_allow TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE allowed_users ADD COLUMN views_deny TEXT NOT NULL DEFAULT '[]'",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  // Per-role view-set overrides (DB layer on top of the hardcoded ROLE_VIEWS
  // defaults) — lets /admin change what a whole role sees, not just one person.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS role_access (
      role TEXT PRIMARY KEY,
      views_allow TEXT NOT NULL DEFAULT '[]',
      views_deny TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // Per-role side-menu edits on top of the shipped menu (lib/workspaces.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS role_menu (
      role TEXT PRIMARY KEY,
      items_add TEXT NOT NULL DEFAULT '[]',
      items_hide TEXT NOT NULL DEFAULT '[]',
      items_order TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // The order column came a day after the table (idempotent — throws once present).
  try {
    await getClient().execute("ALTER TABLE role_menu ADD COLUMN items_order TEXT NOT NULL DEFAULT '[]'");
  } catch {
    /* column already exists */
  }
  // Per-user skin an admin set (/admin → Skins). Keyed by email so env founders
  // can have one too. No row = the device's own choice applies.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS user_skins (
      email TEXT PRIMARY KEY,
      palette TEXT NOT NULL,
      set_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // Per-check overrides on top of the hardcoded DIGEST_SETTINGS defaults — lets
  // /admin tune the Daily Digest without a redeploy. Read fresh on every run.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS digest_settings_overrides (
      check_id TEXT PRIMARY KEY,
      enabled INTEGER,
      config TEXT,
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // Accounts Payable: a check printed from QuickBooks is not yet mailed. One row
  // per bill whose check the office has marked mailed; no row = not mailed.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS check_mailed (
      doc_id TEXT PRIMARY KEY,
      mailed_at TEXT NOT NULL DEFAULT '',
      mailed_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS saved_bills (
      doc_id TEXT PRIMARY KEY,
      saved_at TEXT NOT NULL DEFAULT '',
      saved_by TEXT NOT NULL DEFAULT '',
      reviewed INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      needs_review INTEGER NOT NULL DEFAULT 0,
      review_note TEXT NOT NULL DEFAULT '',
      review_flagged_at TEXT NOT NULL DEFAULT '',
      review_flagged_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Migrations for the saved_bills table shipped before the reviewed / needs-
  // review columns existed (idempotent — each throws once the column is present).
  for (const alter of [
    "ALTER TABLE saved_bills ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE saved_bills ADD COLUMN reviewed_at TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE saved_bills ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE saved_bills ADD COLUMN needs_review INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE saved_bills ADD COLUMN review_note TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE saved_bills ADD COLUMN review_flagged_at TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE saved_bills ADD COLUMN review_flagged_by TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS sunset_statements (
      exp_id TEXT PRIMARY KEY,
      project TEXT NOT NULL DEFAULT '',
      statement_date TEXT NOT NULL DEFAULT '',
      pdf_url TEXT NOT NULL DEFAULT '',
      account_name TEXT NOT NULL DEFAULT '',
      statement_number TEXT NOT NULL DEFAULT '',
      total TEXT NOT NULL DEFAULT '',
      discount TEXT NOT NULL DEFAULT '',
      net TEXT NOT NULL DEFAULT '',
      extracted_at TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'unpaid',
      paid_at TEXT NOT NULL DEFAULT '',
      paid_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS sunset_statement_links (
      id TEXT PRIMARY KEY,
      statement_exp_id TEXT NOT NULL,
      line_number TEXT NOT NULL,
      line_key TEXT NOT NULL,
      doc_id TEXT NOT NULL DEFAULT '',
      invoice_number TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  // PTO / sick-time accrual (assistant-owned; JobTread has no accrual object).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leave_policies (
      leave_type TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      hours_per_hour_worked TEXT NOT NULL DEFAULT '0',
      annual_cap TEXT NOT NULL DEFAULT '0',
      carryover_cap TEXT NOT NULL DEFAULT '0',
      waiting_days INTEGER NOT NULL DEFAULT 0,
      tenure_tiers TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leave_balances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      jt_user_id TEXT NOT NULL DEFAULT '',
      leave_type TEXT NOT NULL,
      accrued TEXT NOT NULL DEFAULT '0',
      used TEXT NOT NULL DEFAULT '0',
      balance TEXT NOT NULL DEFAULT '0',
      accrued_through_period TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS leave_balances_emp_type
       ON leave_balances (employee_id, leave_type)`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leave_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      leave_type TEXT NOT NULL,
      kind TEXT NOT NULL,
      hours TEXT NOT NULL DEFAULT '0',
      period TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      jt_entry_id TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  // Re-running accrual for the same employee × leave type × pay period is a
  // no-op — only 'accrual' rows are constrained; 'taken'/'adjustment' carry an
  // empty period and are unconstrained.
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS leave_tx_accrual_period
       ON leave_transactions (employee_id, leave_type, period)
       WHERE kind = 'accrual'`,
  );
  // User activity log (login + page-view + coding events) for the Admin →
  // Activity view.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      kind TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      view_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  // Migration for DBs created before the coding-detail column existed (idempotent).
  try {
    await getClient().execute("ALTER TABLE usage_events ADD COLUMN detail TEXT NOT NULL DEFAULT ''");
  } catch {
    /* column already exists */
  }
  // Indexed on time (window scans for the dashboard) and email (per-user rollups).
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS usage_events_created_at ON usage_events (created_at)`,
  );
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS usage_events_email ON usage_events (email)`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL,
      jt_user_id TEXT NOT NULL DEFAULT '',
      leave_type TEXT NOT NULL,
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      hours TEXT NOT NULL DEFAULT '0',
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      decided_by TEXT NOT NULL DEFAULT '',
      decided_at TEXT NOT NULL DEFAULT '',
      jt_entry_id TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // Remembered CSV-line → employee mappings for the TSheets balance import.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leave_import_aliases (
      csv_key TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  // Labor-rate catalog + groups (assistant-owned; JobTread has no central pay-type
  // catalog). A group (project) prepends its name to each rate on push.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS labor_rate_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS labor_rate_groups_name ON labor_rate_groups (name)`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS labor_rate_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      group_id INTEGER NOT NULL DEFAULT 0,
      hourly_rate TEXT NOT NULL DEFAULT '0',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // Migration for catalogs created before groups existed (idempotent).
  try {
    await getClient().execute("ALTER TABLE labor_rate_catalog ADD COLUMN group_id INTEGER NOT NULL DEFAULT 0");
  } catch {
    /* column already exists */
  }
  // Uniqueness moved from (name) to (group_id, name) — the same short name can
  // exist in different groups. Drop the old single-column unique index if present.
  await getClient().execute(`DROP INDEX IF EXISTS labor_rate_catalog_name`);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS labor_rate_catalog_group_name ON labor_rate_catalog (group_id, name)`,
  );
  // Employee + job + cost code → pay type, for the time page's auto-pick.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS pay_type_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jt_user_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL DEFAULT '',
      cost_code TEXT NOT NULL DEFAULT '',
      pay_type TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS pay_type_rules_set ON pay_type_rules (jt_user_id, job_id, cost_code)`,
  );
  // Job + cost code → the pay type that code is paid at (Labor page's rate check).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_code_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL DEFAULT '',
      cost_code TEXT NOT NULL,
      pay_type TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS job_code_rates_set ON job_code_rates (job_id, cost_code)`,
  );
  // Job + Labor cost code → hourly dollar rate (Pay Rates page's Labor Rates Map).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS labor_rates_map (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      cost_code TEXT NOT NULL,
      hourly_rate REAL NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS labor_rates_map_set ON labor_rates_map (job_id, cost_code)`,
  );
  // Employee + job → the cost code the time page selects first.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS cost_code_defaults (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jt_user_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL DEFAULT '',
      cost_code TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS cost_code_defaults_set ON cost_code_defaults (jt_user_id, job_id)`,
  );
  // Lead tracking on top of JobTread's "New Lead" customers (JT owns the Status
  // custom field that defines the list; these tables hold what we're doing about
  // each one). Keyed by the JT account id — no autoincrement id of our own.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS leads (
      account_id TEXT PRIMARY KEY,
      stage TEXT NOT NULL DEFAULT 'new',
      next_action TEXT NOT NULL DEFAULT '',
      next_action_date TEXT NOT NULL DEFAULT '',
      last_contact_date TEXT NOT NULL DEFAULT '',
      est_value TEXT NOT NULL DEFAULT '',
      project_scope TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // The project scope, for a table created before the field existed (idempotent
  // — same pattern as labor_rate_catalog.group_id).
  try {
    await getClient().execute("ALTER TABLE leads ADD COLUMN project_scope TEXT NOT NULL DEFAULT ''");
  } catch {
    /* column already exists */
  }
  // Qualified / not qualified, for a table created before the field existed.
  try {
    await getClient().execute("ALTER TABLE leads ADD COLUMN qualification TEXT NOT NULL DEFAULT ''");
  } catch {
    /* column already exists */
  }
  // When a quiet lead turns amber, then red — one row, org-wide. No row means
  // the defaults in lib/leadBoard.ts, so this table only holds a real change.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lead_settings (
      id TEXT PRIMARY KEY,
      warn_days INTEGER NOT NULL DEFAULT 7,
      alert_days INTEGER NOT NULL DEFAULT 14,
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lead_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'note',
      note TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS lead_activities_account ON lead_activities (account_id)`,
  );
  // Leads logged without JobTread — the website intake form, filled in by us.
  // Companion-OWNED (not a mirror): the row IS the lead until it's pushed, at
  // which point jt_account_id points at the customer JobTread then owns.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lead_inquiries (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      contact_method TEXT NOT NULL DEFAULT '',
      residency TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      services TEXT NOT NULL DEFAULT '',
      project_details TEXT NOT NULL DEFAULT '',
      design_status TEXT NOT NULL DEFAULT '',
      budget TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL DEFAULT '',
      target_date TEXT NOT NULL DEFAULT '',
      lead_source TEXT NOT NULL DEFAULT '',
      customer_type TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      source_message_id TEXT NOT NULL DEFAULT '',
      source_form TEXT NOT NULL DEFAULT '',
      related_files TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      jt_account_id TEXT NOT NULL DEFAULT '',
      pushed_at TEXT NOT NULL DEFAULT '',
      pushed_by TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // Provenance/review columns, for a table created before web-inquiry ingestion
  // existed (idempotent — same pattern as labor_rate_catalog.group_id).
  for (const column of [
    "source_message_id TEXT NOT NULL DEFAULT ''",
    "source_form TEXT NOT NULL DEFAULT ''",
    "related_files TEXT NOT NULL DEFAULT ''",
    "reviewed_at TEXT NOT NULL DEFAULT ''",
    "reviewed_by TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(`ALTER TABLE lead_inquiries ADD COLUMN ${column}`);
    } catch {
      /* column already exists */
    }
  }
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS lead_inquiries_jt_account ON lead_inquiries (jt_account_id)`,
  );
  // The de-duplication guarantee for ingested submissions: one lead per Gmail
  // message. PARTIAL, so the many hand-logged rows (all "") don't collide.
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS lead_inquiries_source_message
       ON lead_inquiries (source_message_id) WHERE source_message_id != ''`,
  );
  // Tombstones for ingested website submissions deleted off the board. Deleting
  // an inquiry drops its row (and the de-dup guard with it), so without this the
  // next mailbox scan re-files it. The ingest treats an id here as already known.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lead_inquiry_dismissals (
      source_message_id TEXT PRIMARY KEY,
      dismissed_at TEXT NOT NULL,
      dismissed_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // "Flag for review" marks on JobTread time entries, set from Labor Review.
  // Companion-owned workflow state — JobTread has no such field on a time entry.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS flagged_time_entries (
      time_entry_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL DEFAULT '',
      flagged INTEGER NOT NULL DEFAULT 0,
      flagged_at TEXT NOT NULL DEFAULT '',
      flagged_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS flagged_time_entries_job ON flagged_time_entries (job_id)`,
  );
  // Office-edited on-screen text (Admin → Page Text), keyed by the registry ids
  // in src/lib/copy.ts. Override-only: an absent row means the page renders the
  // English shipped in the code, so an empty table is the correct default state.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS page_copy (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Each person's desktop Home widgets (lib/homeWidgets). No row = the default.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS home_layouts (
      email TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // ARCHIVED 2026-09-29: the retired home-launcher layouts. Nothing reads it; the
  // rows are kept on purpose so a revert restores them (see schema.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS nav_layout (
      id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Notices — announcements office/admin push to the team, shown as a banner
  // under the header or as a popup. Companion-owned; a dismissed `findings` row
  // (source 'notices', scope = the reader's email) is the "seen it" mark. See
  // db/schema.ts for the model and src/lib/notices.ts for the schedule + targeting rules.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      tone TEXT NOT NULL DEFAULT 'info',
      display TEXT NOT NULL DEFAULT 'banner',
      dismissible INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT NOT NULL DEFAULT '',
      ends_at TEXT NOT NULL DEFAULT '',
      audience_roles TEXT NOT NULL DEFAULT '',
      audience_emails TEXT NOT NULL DEFAULT '',
      audience_type TEXT NOT NULL DEFAULT 'all',
      audience_value TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  // Banner/schedule/multi-target columns, for a table created when a notice was
  // popup-only and aimed at one role or one person (idempotent — same pattern as
  // lead_inquiries above). The DEFAULTS are what make the backfill safe: an
  // existing row keeps its audience_type/value pair, gains an empty schedule
  // (which reads as "no window", i.e. unchanged), and 'popup' is written over
  // the column default for those rows only, so nothing that used to interrupt
  // silently turns into a banner.
  let noticesGainedDisplay = false;
  for (const column of [
    "display TEXT NOT NULL DEFAULT 'banner'",
    "dismissible INTEGER NOT NULL DEFAULT 1",
    "starts_at TEXT NOT NULL DEFAULT ''",
    "ends_at TEXT NOT NULL DEFAULT ''",
    "audience_roles TEXT NOT NULL DEFAULT ''",
    "audience_emails TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(`ALTER TABLE notices ADD COLUMN ${column}`);
      if (column.startsWith("display ")) noticesGainedDisplay = true;
    } catch {
      /* column already exists */
    }
  }
  if (noticesGainedDisplay) {
    await getClient().execute("UPDATE notices SET display = 'popup'");
  }
  // Bill search index (companion-owned CACHE, not a source of truth): the local
  // snapshot of every vendor bill + line item that makes /bill-search resolve in
  // under a second. `source='jobtread'` rows come from the live Pave sweep (keyed
  // by jt_doc_id); `source='sheet'` rows are the one-time pre-JobTread seed out of
  // the Expenditure/lineItem sheets (keyed by exp_id). See src/lib/billSearch.ts
  // and the table notes in db/schema.ts.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bill_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL DEFAULT 'jobtread',
      jt_doc_id TEXT NOT NULL DEFAULT '',
      exp_id TEXT NOT NULL DEFAULT '',
      vendor TEXT NOT NULL DEFAULT '',
      vendor_id TEXT NOT NULL DEFAULT '',
      invoice_id TEXT NOT NULL DEFAULT '',
      bill_number TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT '',
      issue_date TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      customer TEXT NOT NULL DEFAULT '',
      csi TEXT NOT NULL DEFAULT '',
      pdf_file_id TEXT NOT NULL DEFAULT '',
      is_sunset INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // One bill per JobTread document / per sheet ExpID — partial uniques so the two
  // sources each dedupe on their own key without the empty other-key colliding.
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS bill_index_jt_doc ON bill_index (jt_doc_id) WHERE jt_doc_id != ''`,
  );
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS bill_index_exp ON bill_index (exp_id) WHERE exp_id != ''`,
  );
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS bill_index_issue_date ON bill_index (issue_date)`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bill_line_index (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bill_id INTEGER NOT NULL,
      line_id TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      csi TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0
    )
  `);
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS bill_line_index_bill ON bill_line_index (bill_id)`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bill_index_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    )
  `);
  // The full-text index itself: one FTS5 row per bill (rowid = bill_index.id),
  // carrying vendor / invoice # / concatenated line text. `porter` stems, so
  // "plumbing" also hits "plumb"; a search matches a bill by vendor OR any line.
  // Wrapped because a libSQL build without FTS5 would otherwise fail the whole
  // schema — the search lib falls back to LIKE when this table is absent.
  try {
    await getClient().execute(
      `CREATE VIRTUAL TABLE IF NOT EXISTS bill_fts USING fts5(vendor, invoice, lines, tokenize='porter unicode61')`,
    );
  } catch {
    /* FTS5 unavailable in this libSQL build — search degrades to LIKE (see billSearch.ts) */
  }
  // The Admin Daily Digest: one row per day holding each check's STRUCTURED
  // result plus the single model summary paragraph over them. Rewritten in
  // place by "Refresh now", so a date has exactly one digest. The only thing
  // that feature writes anywhere — see src/lib/digest/.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS daily_digest (
      date TEXT PRIMARY KEY,
      generated_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ok',
      summary TEXT NOT NULL DEFAULT '',
      summary_source TEXT NOT NULL DEFAULT 'fallback',
      results TEXT NOT NULL DEFAULT '[]',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      log TEXT NOT NULL DEFAULT '[]'
    )
  `);

  // The monthly client-invoice review's standing rulings — the office's answers
  // to findings they have already overruled ("we know, it's fine, here's why"),
  // keyed by the finding's stable identity. The only thing that feature writes.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_rulings (
      key TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      scope TEXT NOT NULL DEFAULT 'finding',
      reason TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1
    )
  `);

  // Every client-invoice review that has ever run — the feature's history, and
  // what the learning layer reads. Appended, never overwritten: many rows per
  // billing month, newest first. See db/schema.ts for why.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ym TEXT NOT NULL,
      ran_at TEXT NOT NULL,
      ran_by TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      error_count INTEGER NOT NULL DEFAULT 0,
      warning_count INTEGER NOT NULL DEFAULT 0,
      info_count INTEGER NOT NULL DEFAULT 0,
      suppressed_count INTEGER NOT NULL DEFAULT 0,
      amount_at_stake REAL NOT NULL DEFAULT 0,
      capture_complete INTEGER NOT NULL DEFAULT 0,
      evidence_warning_count INTEGER NOT NULL DEFAULT 0,
      evidence_hash TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0
    )
  `);
  // Reads are always "the newest run(s) for this billing month".
  await getClient().execute(`
    CREATE INDEX IF NOT EXISTS invoice_review_runs_ym_idx
      ON invoice_review_runs (ym, ran_at DESC)
  `);

  // The learning layer (see db/schema.ts for what each is FOR):
  //   finding_state — when each finding appeared, and whether it ever went away.
  //                   "is this new or has it been there since March", and the
  //                   per-check precision derived from what the office does next.
  //   misses        — billing mistakes the review did NOT catch. The training
  //                   set: the only input a genuinely new check can come from.
  //   instructions  — durable preferences injected into the summary prompt.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_finding_state (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ym TEXT NOT NULL,
      key TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      check_id TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      runs_seen INTEGER NOT NULL DEFAULT 1,
      resolved_at TEXT NOT NULL DEFAULT '',
      was_suppressed INTEGER NOT NULL DEFAULT 0
    )
  `);
  // (ym, key), not key alone — a finding key is stable but not unique across
  // months, and merging two months into one row would report a brand-new
  // problem as nine months old.
  await getClient().execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS invoice_review_finding_state_ym_key_idx
      ON invoice_review_finding_state (ym, key)
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_misses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ym TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      invoice_id TEXT NOT NULL DEFAULT '',
      how_caught TEXT NOT NULL DEFAULT '',
      should_have_been_caught_by TEXT NOT NULL DEFAULT '',
      addressed_at TEXT NOT NULL DEFAULT '',
      addressed_note TEXT NOT NULL DEFAULT '',
      recorded_by TEXT NOT NULL DEFAULT '',
      recorded_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_instructions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);

  // Claude's verdict on each finding, from the investigation pass. Kept apart
  // from the findings themselves because a finding is what a check COMPUTED and
  // a disposition is what a model JUDGED — see db/schema.ts. A disposition
  // never suppresses anything; only a ruling does that.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_dispositions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ym TEXT NOT NULL,
      key TEXT NOT NULL,
      verdict TEXT NOT NULL DEFAULT 'needs-human',
      why TEXT NOT NULL DEFAULT '',
      suggested_action TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  try {
    await getClient().execute(
      "ALTER TABLE invoice_review_dispositions ADD COLUMN seen TEXT NOT NULL DEFAULT ''",
    );
  } catch {
    /* column already exists */
  }
  await getClient().execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS invoice_review_dispositions_ym_key_idx
      ON invoice_review_dispositions (ym, key)
  `);

  // The state of each month's INVESTIGATION PASS — one row per month, rewritten
  // in place. The pass is detached (`after()` in the investigate route) because
  // a minutes-long tool loop cannot be held open by a phone; this row is what
  // the page polls instead. See db/schema.ts + lib/invoiceReview/investigations.ts.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS invoice_review_investigations (
      ym TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'running',
      model TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      started_by TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      findings_considered INTEGER NOT NULL DEFAULT 0,
      disposition_count INTEGER NOT NULL DEFAULT 0,
      truncated INTEGER NOT NULL DEFAULT 0,
      usage TEXT NOT NULL DEFAULT '{}'
    )
  `);
  try {
    await getClient().execute(
      "ALTER TABLE invoice_review_investigations ADD COLUMN report TEXT NOT NULL DEFAULT ''",
    );
  } catch {
    /* column already exists */
  }
  // The scheduled monthly check's own run log (office Mac → /api/invoice-review/agent).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS monthly_check_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ym TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      log TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    )
  `);

  // The Daily Digest's todo/reminder memory, sender ignore-rules, and reply audit
  // trail — written only by POST /api/digest/reply, read by the digest-todos
  // check and (ignore rules) the email-followups check. See db/schema.ts.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS digest_todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      snooze_until TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'reply',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS digest_ignore_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'email_sender',
      pattern TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS digest_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      digest_date TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      actions_applied TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  // The Daily Digest's STANDING INSTRUCTIONS — the owner's durable preferences
  // for how the morning brief is written, injected into the summary prompt on
  // every run (see src/lib/digest/instructions.ts + claude.ts). Distinct from
  // digest_todos (a one-time reminder); this is memory for Claude, not a note.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS digest_instructions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);

  // Unsynced Tracking Sheets coding, per user and per scope — the cross-device
  // BACKUP for a staged draft (localStorage is the primary; see
  // src/lib/codingDraft.ts and the table's note in db/schema.ts). Deleted on
  // Sync and on Revert, and swept once a row passes DRAFT_TTL_DAYS.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS coding_drafts (
      email TEXT NOT NULL,
      key TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (email, key)
    )
  `);
  // Reads are always "this user's drafts", newest first.
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS coding_drafts_email_idx ON coding_drafts (email, updated_at DESC)`,
  );

  // The open (started, not yet ended) mileage trip, one row per driver — the
  // cross-device backup for the copy the phone holds in localStorage. Deleted on
  // End and on Cancel; see src/lib/mileageTrip.ts.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS mileage_open_trips (
      email TEXT PRIMARY KEY,
      payload TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);
  // One row per finished-trip save, keyed by the phone's client key, so a save
  // the phone retries after leaving the page is written to the sheet once. See
  // src/lib/mileageSaves.ts.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS mileage_saves (
      client_key TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'saving',
      result TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )
  `);

  // THE FINANCIAL JOURNAL — every write the app makes to a money record, kept
  // forever. Append-only: nothing in src/lib/financialJournal.ts updates or
  // deletes a row, and no sweep trims this table. See db/schema.ts for why.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS billing_month_setting (
      id TEXT PRIMARY KEY,
      ym TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS company_details (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS company_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'application/pdf',
      size INTEGER NOT NULL DEFAULT 0,
      bytes BLOB NOT NULL,
      uploaded_at TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      plate TEXT NOT NULL DEFAULT '',
      vin TEXT NOT NULL DEFAULT '',
      insurance_carrier TEXT NOT NULL DEFAULT '',
      insurance_policy TEXT NOT NULL DEFAULT '',
      insurance_expiry TEXT NOT NULL DEFAULT '',
      registration_due TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      photo BLOB,
      photo_mime TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Registration renewal date, for a table created before the field existed.
  try {
    await getClient().execute("ALTER TABLE vehicles ADD COLUMN registration_due TEXT NOT NULL DEFAULT ''");
  } catch {
    /* column already exists */
  }
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS vehicle_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT 'application/pdf',
      size INTEGER NOT NULL DEFAULT 0,
      bytes BLOB NOT NULL,
      uploaded_at TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`CREATE INDEX IF NOT EXISTS vehicle_files_vehicle ON vehicle_files (vehicle_id)`);
  // First aid / CPR cards (src/lib/safetyCards.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS safety_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL DEFAULT '',
      employee_name TEXT NOT NULL,
      card_type TEXT NOT NULL,
      expires TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      scan BLOB,
      scan_mime TEXT NOT NULL DEFAULT '',
      scan_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Incident reports and their photos (src/lib/incidents.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_at TEXT NOT NULL,
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      person_employee_id TEXT NOT NULL DEFAULT '',
      person_name TEXT NOT NULL DEFAULT '',
      person_title TEXT NOT NULL DEFAULT '',
      is_employee INTEGER NOT NULL DEFAULT 0,
      what_happened TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      injury INTEGER NOT NULL DEFAULT 0,
      body_part TEXT NOT NULL DEFAULT '',
      injury_kind TEXT NOT NULL DEFAULT '',
      treatment TEXT NOT NULL DEFAULT 'none',
      days_away INTEGER NOT NULL DEFAULT 0,
      days_light INTEGER NOT NULL DEFAULT 0,
      lost_consciousness INTEGER NOT NULL DEFAULT 0,
      died INTEGER NOT NULL DEFAULT 0,
      witnesses TEXT NOT NULL DEFAULT '',
      recordable TEXT NOT NULL DEFAULT '',
      reported_by TEXT NOT NULL DEFAULT '',
      reported_by_name TEXT NOT NULL DEFAULT '',
      reported_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS incident_photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id INTEGER NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      bytes BLOB NOT NULL,
      uploaded_at TEXT NOT NULL,
      uploaded_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`CREATE INDEX IF NOT EXISTS incident_photos_incident ON incident_photos (incident_id)`);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS financial_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      entity TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      doc_id TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      field TEXT NOT NULL DEFAULT '',
      before TEXT NOT NULL DEFAULT '',
      after TEXT NOT NULL DEFAULT '',
      before_source TEXT NOT NULL DEFAULT 'none',
      amount REAL,
      route TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL DEFAULT 'ok',
      error TEXT NOT NULL DEFAULT '',
      meta TEXT NOT NULL DEFAULT '{}'
    )
  `);
  // Page guides — the per-element help an admin writes in the help overlay.
  // One JSON row per page; an absent row means that page has no guide yet.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS page_guides (
      path TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Spec selection lists — one row per import of an architect's finish schedule.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS spec_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      value TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      imported_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // The PDF behind each spec list import (see schema.ts specFiles).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS spec_files (
      list_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      bytes BLOB NOT NULL
    )
  `);
  // A job's Drive files, read for AscentBot (see schema.ts specDocs).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS spec_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      drive_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      folder TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      modified TEXT NOT NULL DEFAULT '',
      pages INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      imported_at TEXT NOT NULL,
      imported_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // A job's linked Drive files and folders, shared by /specs and /house-manual (see schema.ts jobSources).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_sources (
      job_id TEXT NOT NULL,
      drive_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      is_folder INTEGER NOT NULL DEFAULT 0,
      read_at TEXT NOT NULL DEFAULT '',
      added_at TEXT NOT NULL,
      added_by TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (job_id, drive_id)
    )
  `);
  // A job's homeowner's manual (see schema.ts houseManuals).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS house_manuals (
      job_id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  for (const alter of [
    "ALTER TABLE house_manuals ADD COLUMN published_html TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE house_manuals ADD COLUMN published_at TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE house_manuals ADD COLUMN published_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE house_manuals ADD COLUMN public_token TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  await getClient().execute(
    "CREATE INDEX IF NOT EXISTS house_manuals_public_token ON house_manuals (public_token)",
  );
  // A job's Punch List (see schema.ts punchLists).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS punch_lists (
      job_id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Imported punch lists (see schema.ts punchSheets).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS punch_sheets (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      spreadsheet_id TEXT NOT NULL,
      gid TEXT NOT NULL DEFAULT '',
      sheet_title TEXT NOT NULL DEFAULT '',
      sheet_url TEXT NOT NULL DEFAULT '',
      value TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  // Notes, kept forever, and their append-only edit history (see schema.ts jobNotes).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL DEFAULT '',
      job_label TEXT NOT NULL DEFAULT '',
      note_date TEXT NOT NULL,
      billing_ym TEXT NOT NULL,
      body TEXT NOT NULL,
      involves TEXT NOT NULL DEFAULT '[]',
      author_email TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      edit_count INTEGER NOT NULL DEFAULT 0
    )
  `);
  try {
    await getClient().execute("ALTER TABLE job_notes ADD COLUMN bills TEXT NOT NULL DEFAULT '[]'");
  } catch {
    /* column already exists */
  }
  await getClient().execute(
    "CREATE INDEX IF NOT EXISTS job_notes_job ON job_notes (job_id, note_date)",
  );
  await getClient().execute(
    "CREATE INDEX IF NOT EXISTS job_notes_ym ON job_notes (billing_ym, note_date)",
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_note_edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      note_id INTEGER NOT NULL,
      edited_at TEXT NOT NULL,
      edited_by_email TEXT NOT NULL DEFAULT '',
      edited_by_name TEXT NOT NULL DEFAULT '',
      before TEXT NOT NULL,
      after TEXT NOT NULL
    )
  `);
  await getClient().execute(
    "CREATE INDEX IF NOT EXISTS job_note_edits_note ON job_note_edits (note_id, id)",
  );
  // Job deposits entered by hand (see schema.ts depositLinks).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS deposit_links (
      job_id TEXT PRIMARY KEY,
      payment_ids TEXT NOT NULL DEFAULT '[]',
      opening_amount REAL,
      opening_as_of TEXT,
      draw_rule TEXT NOT NULL DEFAULT '',
      draw_amount REAL,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  for (const alter of [
    "ALTER TABLE deposit_links ADD COLUMN deposit_amount REAL",
    "ALTER TABLE deposit_links ADD COLUMN previously_applied REAL NOT NULL DEFAULT 0",
    "ALTER TABLE deposit_links ADD COLUMN deposit_payment_ids TEXT NOT NULL DEFAULT '[]'",
    "ALTER TABLE deposit_links ADD COLUMN draws_imported INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      await getClient().execute(alter);
    } catch {
      /* column already exists */
    }
  }
  // A job deposit's draws (see schema.ts depositDraws).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS deposit_draws (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      amount REAL NOT NULL,
      date TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      line_id TEXT,
      created_at TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute("CREATE INDEX IF NOT EXISTS deposit_draws_job ON deposit_draws (job_id)");
  // Every Claude call the app makes, priced when recorded (see lib/aiUsage.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS ai_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      feature TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      ref TEXT NOT NULL DEFAULT '',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL
    )
  `);
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS ai_usage_at_idx ON ai_usage (at DESC)`,
  );
  await getClient().execute(
    `CREATE INDEX IF NOT EXISTS ai_usage_feature_ref_idx ON ai_usage (feature, ref)`,
  );
  // The last run of each month-closing action (see schema.ts monthActionRuns).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS month_action_runs (
      action TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT '',
      ym TEXT NOT NULL,
      at TEXT NOT NULL,
      by TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (action, scope, ym)
    )
  `);
  // New-hire paperwork (see schema.ts onboardingForms).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS onboarding_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      bytes BLOB NOT NULL,
      fields TEXT NOT NULL DEFAULT '[]',
      pages INTEGER NOT NULL DEFAULT 0,
      sort INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS onboarding_intakes (
      email TEXT PRIMARY KEY,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      position TEXT NOT NULL DEFAULT '',
      hire_date TEXT NOT NULL DEFAULT '',
      employee_id TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT '{}',
      profile_at TEXT,
      invited_at TEXT NOT NULL,
      invited_by TEXT NOT NULL DEFAULT '',
      sent_at TEXT,
      sent_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS onboarding_submissions (
      email TEXT NOT NULL,
      form_id INTEGER NOT NULL,
      form_name TEXT NOT NULL DEFAULT '',
      bytes BLOB NOT NULL,
      signed_name TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (email, form_id)
    )
  `);
  // AscentBot's memory (see schema.ts chatSpaceJobs / chatTurns).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS chat_space_jobs (
      space TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL DEFAULT '',
      linked_by TEXT NOT NULL DEFAULT '',
      linked_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS chat_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      space TEXT NOT NULL,
      thread TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS file_texts (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      pages INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      read_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bill_handwriting (
      doc_id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL DEFAULT '',
      handwritten INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS chat_space_sync (
      space TEXT PRIMARY KEY,
      synced_to TEXT NOT NULL
    )
  `);
  // The Signal chats AscentBot may read (see schema.ts signalChats).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS signal_chats (
      chat TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT '',
      messages INTEGER NOT NULL DEFAULT 0,
      last_at TEXT NOT NULL DEFAULT '',
      rule TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      sent_to INTEGER NOT NULL DEFAULT 0,
      set_by TEXT NOT NULL DEFAULT '',
      set_at TEXT NOT NULL DEFAULT '',
      seen_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS chat_users (
      user TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      seen_at TEXT NOT NULL
    )
  `);
  // AscentBot's roles and askers (see schema.ts botRoles / botUsers). Seeded
  // ONLY when bot_users is first created, so a person or role the admin
  // removes later never comes back on its own.
  const hadBotUsers = await getClient().execute(
    `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_users'`,
  );
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bot_roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      areas TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bot_users (
      email TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      role_id TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      added_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  if (!hadBotUsers.rows.length) {
    const now = new Date().toISOString();
    await getClient().batch(
      [
        ...BOT_SEED_ROLES.map((r) => ({
          sql: `INSERT OR IGNORE INTO bot_roles (id, name, areas, created_at) VALUES (?, ?, ?, ?)`,
          args: [r.id, r.name, JSON.stringify(r.areas), now],
        })),
        ...BOT_SEED_USERS.map((email) => ({
          sql: `INSERT OR IGNORE INTO bot_users (email, name, role_id, active, added_by, created_at, updated_at)
                VALUES (?, '', 'full', 1, 'pilot', ?, ?)`,
          args: [email, now, now],
        })),
      ],
      "write",
    );
  }
  // Each vendor's last COI request and "COI needed" choice (lib/vendorCoi.ts).
  // INSERT OR IGNORE: the Oct 23, 2026 request seeds a vendor only once, and
  // never overwrites a newer date the office recorded.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS vendor_coi (
      account_id TEXT PRIMARY KEY,
      last_requested_on TEXT NOT NULL DEFAULT '',
      coi_needed INTEGER,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  try {
    await getClient().execute("ALTER TABLE vendor_coi ADD COLUMN lien_waivers INTEGER");
  } catch {
    /* column already exists */
  }
  // Lien waivers received per bill, and the four blank forms (lib/lienWaivers.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lien_waivers (
      bill_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      received_on TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL DEFAULT '',
      size INTEGER NOT NULL DEFAULT 0,
      bytes BLOB,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (bill_id, kind)
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS lien_waiver_forms (
      key TEXT PRIMARY KEY,
      url TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  // A job's Closeout checklist and its company-wide links (lib/jobCloseout.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_closeouts (
      job_id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS job_closeout_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  await getClient().batch(
    COI_REQUEST_SEED.accountIds.map((id) => ({
      sql: `INSERT OR IGNORE INTO vendor_coi (account_id, last_requested_on, updated_by, updated_at)
            VALUES (?, ?, 'seed', ?)`,
      args: [id, COI_REQUEST_SEED.on, new Date().toISOString()],
    })),
    "write",
  );
  // The tool schedule (schema.ts "tool_kinds" and below; lib/toolSchedule.ts).
  for (const ddl of [
    `CREATE TABLE IF NOT EXISTS tool_kinds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_kind_codes (
      kind_id INTEGER NOT NULL,
      cost_code_id TEXT NOT NULL,
      PRIMARY KEY (kind_id, cost_code_id)
    )`,
    `CREATE TABLE IF NOT EXISTS tool_kind_members (
      tool_id TEXT PRIMARY KEY,
      kind_id INTEGER NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS task_code_rules (
      match TEXT NOT NULL,
      match_key TEXT NOT NULL,
      cost_code_id TEXT,
      label TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (match, match_key)
    )`,
    `CREATE TABLE IF NOT EXISTS task_tool_rules (
      match TEXT NOT NULL,
      match_key TEXT NOT NULL,
      kind_id INTEGER NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (match, match_key, kind_id)
    )`,
    `CREATE TABLE IF NOT EXISTS task_tool_needs (
      match TEXT NOT NULL,
      match_key TEXT NOT NULL,
      target TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (match, match_key, target)
    )`,
    `CREATE TABLE IF NOT EXISTS tool_holds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind_id INTEGER NOT NULL,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_job_excludes (
      job_id TEXT PRIMARY KEY,
      job_name TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_trailer_items (
      tool_id TEXT PRIMARY KEY,
      trailer_id TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    // Stage 7 (docs/plans/STAGE7_TOOLS_MILEAGE.md): the Tools and Mileage tabs,
    // copied here behind COMPANION_TOOLS_DB_WRITES / COMPANION_MILEAGE_DB_WRITES.
    `CREATE TABLE IF NOT EXISTS tools (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT '',
      condition TEXT NOT NULL DEFAULT '',
      tool_group TEXT NOT NULL DEFAULT '',
      serial TEXT NOT NULL DEFAULT '',
      accessories TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      lastscan TEXT NOT NULL DEFAULT '',
      last_scan_email TEXT NOT NULL DEFAULT '',
      photo_link TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )`,
    // Batch add (lib/toolBatch.ts): phone captures waiting for Claude Code.
    `CREATE TABLE IF NOT EXISTS tool_batch_items (
      id TEXT PRIMARY KEY,
      tool_id TEXT NOT NULL,
      id_source TEXT NOT NULL DEFAULT 'qr',
      status TEXT NOT NULL DEFAULT 'capturing',
      result TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_batch_photos (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      role TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'image/jpeg',
      bytes BLOB NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tool_batch_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      by TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS mileage_trips (
      trip_id TEXT NOT NULL,
      client_key TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL DEFAULT '',
      driver TEXT NOT NULL DEFAULT '',
      logged_by TEXT NOT NULL DEFAULT '',
      miles REAL NOT NULL DEFAULT 0,
      row TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (trip_id, client_key)
    )`,
    `CREATE TABLE IF NOT EXISTS requisitions (
      req_id TEXT PRIMARY KEY,
      date TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL DEFAULT '',
      requester_email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      row TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT ''
    )`,
  ]) {
    await getClient().execute(ddl);
  }
  // Batch add, 2026-11-11: update mode, the GPS job site, and the run that holds a tool.
  for (const col of [
    "mode TEXT NOT NULL DEFAULT 'add'",
    "location TEXT NOT NULL DEFAULT ''",
    "run_id TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(`ALTER TABLE tool_batch_items ADD COLUMN ${col}`);
    } catch {
      /* column already exists */
    }
  }
  // A booking names a specific Tools-list tool ("tool:<id>") or a tool type
  // ("type:<key>"); "" on rows made before 2026-11-10 means "use kind_id".
  try {
    await getClient().execute("ALTER TABLE tool_holds ADD COLUMN target TEXT NOT NULL DEFAULT ''");
  } catch {
    /* column already exists */
  }
  // The journal is read newest-first, and filtered by the record, the job, the
  // person, or the one action a row belonged to.
  for (const idx of [
    `CREATE INDEX IF NOT EXISTS financial_events_at_idx ON financial_events (at DESC)`,
    `CREATE INDEX IF NOT EXISTS financial_events_doc_idx ON financial_events (doc_id, at DESC)`,
    `CREATE INDEX IF NOT EXISTS financial_events_job_idx ON financial_events (job_id, at DESC)`,
    `CREATE INDEX IF NOT EXISTS financial_events_actor_idx ON financial_events (actor, at DESC)`,
    `CREATE INDEX IF NOT EXISTS financial_events_request_idx ON financial_events (request_id)`,
    `CREATE INDEX IF NOT EXISTS spec_lists_job_idx ON spec_lists (job_id, id DESC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS spec_docs_job_drive_idx ON spec_docs (job_id, drive_id)`,
    `CREATE INDEX IF NOT EXISTS chat_turns_space_idx ON chat_turns (space, at DESC)`,
    `CREATE INDEX IF NOT EXISTS chat_turns_job_idx ON chat_turns (job_id, at DESC)`,
    `CREATE INDEX IF NOT EXISTS tool_batch_items_status_idx ON tool_batch_items (status, updated_at)`,
    `CREATE INDEX IF NOT EXISTS tool_batch_photos_item_idx ON tool_batch_photos (item_id)`,
  ]) {
    await getClient().execute(idx);
  }
  // The inbox: one row per warning from every source (lib/findings).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS findings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT '',
      key TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      severity TEXT NOT NULL DEFAULT 'warning',
      title TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      fix_action TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      resolved_at TEXT NOT NULL DEFAULT '',
      snoozed_until TEXT NOT NULL DEFAULT '',
      dismissed_by TEXT NOT NULL DEFAULT '',
      dismissed_at TEXT NOT NULL DEFAULT '',
      dismiss_reason TEXT NOT NULL DEFAULT ''
    )
  `);
  await getClient().execute(
    `CREATE UNIQUE INDEX IF NOT EXISTS findings_source_scope_key_idx ON findings (source, scope, key)`,
  );
  await getClient().execute(`CREATE INDEX IF NOT EXISTS findings_open_idx ON findings (resolved_at, source)`);
  // Later is per person (owner, 2026-12-09): one row per finding per reader.
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS finding_snoozes (
      finding_id INTEGER NOT NULL,
      email TEXT NOT NULL,
      until TEXT NOT NULL,
      PRIMARY KEY (finding_id, email)
    )
  `);
  // Seed from the invoice review's memory: open findings, last two months.
  // OR IGNORE makes a re-run a no-op.
  await getClient().execute(`
    INSERT OR IGNORE INTO findings
      (source, scope, key, kind, subject, severity, title, first_seen_at, last_seen_at)
    SELECT 'invoice-review', ym, key, kind, job_id, severity, title, first_seen_at, last_seen_at
    FROM invoice_review_finding_state
    WHERE resolved_at = '' AND ym >= strftime('%Y-%m', 'now', '-2 months')
  `);
  // Retire an old table into `findings`: copy its rows, then drop it. The copy
  // runs only while the table exists, so a database that already dropped it, or
  // never had it, skips straight to the no-op drop. A failed copy throws before
  // the drop, and OR IGNORE in each copy makes a re-run after a crash harmless.
  const copyThenDrop = async (table: string, copySql: string) => {
    const found = await getClient().execute({
      sql: `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`,
      args: [table],
    });
    if (found.rows.length > 0) await getClient().execute(copySql);
    await getClient().execute(`DROP TABLE IF EXISTS ${table}`);
  };
  // The digest's dismissals live in the findings store (OVERHAUL_PLAN Phase 5,
  // step 3). A resolved row keeps the dismissal: the next digest run reopens the
  // item still dismissed.
  await copyThenDrop(
    "digest_dismissals",
    `INSERT OR IGNORE INTO findings
      (source, scope, key, kind, severity, title, first_seen_at, last_seen_at, resolved_at, dismissed_by, dismissed_at)
    SELECT 'digest', check_id, key, check_id, 'info', title, dismissed_at, dismissed_at, dismissed_at, dismissed_by, dismissed_at
    FROM digest_dismissals
    WHERE active = 1 AND dismissed_by <> ''`,
  );
  // One row per "Split bill": which bill the new one came from, and the
  // original's total and line count at that moment (src/lib/splitCheck.ts).
  await getClient().execute(`
    CREATE TABLE IF NOT EXISTS bill_splits (
      new_doc_id TEXT PRIMARY KEY,
      original_doc_id TEXT NOT NULL,
      original_total REAL NOT NULL,
      original_line_count INTEGER NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )
  `);
  // Notice read marks live in the findings store (OVERHAUL_PLAN Phase 5): a
  // resolved, dismissed row per (reader, notice), so nobody sees a notice they
  // already cleared. Owner approved the drop 2026-11-15.
  await copyThenDrop(
    "notice_reads",
    `INSERT OR IGNORE INTO findings
      (source, scope, key, kind, severity, title, first_seen_at, last_seen_at, resolved_at, dismissed_by, dismissed_at)
    SELECT 'notices', lower(r.email), CAST(r.notice_id AS TEXT), 'notice', 'info', COALESCE(n.title, ''),
           r.read_at, r.read_at, r.read_at, lower(r.email), r.read_at
    FROM notice_reads r LEFT JOIN notices n ON n.id = r.notice_id`,
  );
  // Lead research: one row per run, the files it downloaded, and their bytes
  // in chunks until review (src/lib/leadResearch.ts).
  for (const ddl of [
    `CREATE TABLE IF NOT EXISTS lead_research (
      id TEXT PRIMARY KEY,
      lead_key TEXT NOT NULL,
      lead_name TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'requested',
      request_note TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL DEFAULT '',
      requested_at TEXT NOT NULL,
      runner TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      match TEXT NOT NULL DEFAULT '',
      dossier TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS lead_research_lead_idx ON lead_research (lead_key, requested_at)`,
    `CREATE INDEX IF NOT EXISTS lead_research_status_idx ON lead_research (status, requested_at)`,
    `CREATE TABLE IF NOT EXISTS lead_research_files (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'document',
      mime TEXT NOT NULL DEFAULT 'application/octet-stream',
      size INTEGER NOT NULL DEFAULT 0,
      chunks INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'staged',
      jt_file_id TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS lead_research_files_run_idx ON lead_research_files (run_id)`,
    `CREATE TABLE IF NOT EXISTS agent_script_settings (
      script_id TEXT PRIMARY KEY,
      model TEXT NOT NULL DEFAULT '',
      paused INTEGER NOT NULL DEFAULT 0,
      extra_prompt TEXT NOT NULL DEFAULT '',
      max_turns INTEGER NOT NULL DEFAULT 0,
      run_requested_at TEXT NOT NULL DEFAULT '',
      run_requested_by TEXT NOT NULL DEFAULT '',
      run_arg TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      script_id TEXT NOT NULL,
      machine TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL DEFAULT '',
      last_event_at TEXT NOT NULL DEFAULT '',
      last_step TEXT NOT NULL DEFAULT '',
      steps INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      result TEXT NOT NULL DEFAULT '',
      stop_requested_at TEXT NOT NULL DEFAULT '',
      stop_requested_by TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE INDEX IF NOT EXISTS agent_runs_script_idx ON agent_runs (script_id, started_at)`,
    `CREATE INDEX IF NOT EXISTS agent_runs_ref_idx ON agent_runs (ref)`,
    `CREATE TABLE IF NOT EXISTS agent_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      at TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'step',
      text TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE INDEX IF NOT EXISTS agent_run_events_run_idx ON agent_run_events (run_id, id)`,
    `CREATE TABLE IF NOT EXISTS agent_machines (
      name TEXT PRIMARY KEY,
      last_seen_at TEXT NOT NULL,
      scripts TEXT NOT NULL DEFAULT '{}'
    )`,
    `CREATE TABLE IF NOT EXISTS lead_research_chunks (
      file_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (file_id, seq)
    )`,
    // A job's Preconstruction Checklist (src/lib/preconChecklist.ts), one row per job.
    `CREATE TABLE IF NOT EXISTS precon_checklists (
      job_id TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL DEFAULT ''
    )`,
    // Roadmap: each person's priority for each proposed feature (src/lib/roadmap.ts).
    `CREATE TABLE IF NOT EXISTS roadmap_votes (
      email TEXT NOT NULL,
      feature TEXT NOT NULL,
      score INTEGER NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (email, feature)
    )`,
    // Shop and office supplies (src/lib/supplies.ts).
    `CREATE TABLE IF NOT EXISTS supplies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      area TEXT NOT NULL,
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT '',
      on_hand REAL NOT NULL DEFAULT 0,
      reorder_at REAL NOT NULL DEFAULT 0,
      location TEXT NOT NULL DEFAULT '',
      requested_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE INDEX IF NOT EXISTS supplies_area ON supplies (area)`,
    // Bills marked for deletion, and the full copy of each deleted bill
    // (src/lib/billDeletions.ts). One open mark per bill.
    `CREATE TABLE IF NOT EXISTS bill_deletions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'marked',
      reason TEXT NOT NULL DEFAULT '',
      vendor TEXT NOT NULL DEFAULT '',
      job_id TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL DEFAULT '',
      number TEXT NOT NULL DEFAULT '',
      external_id TEXT NOT NULL DEFAULT '',
      issue_date TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      bill_type TEXT NOT NULL DEFAULT '',
      marked_by TEXT NOT NULL DEFAULT '',
      marked_at TEXT NOT NULL DEFAULT '',
      deleted_by TEXT NOT NULL DEFAULT '',
      deleted_at TEXT NOT NULL DEFAULT '',
      cancelled_by TEXT NOT NULL DEFAULT '',
      cancelled_at TEXT NOT NULL DEFAULT '',
      pdf_url TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      snapshot TEXT NOT NULL DEFAULT ''
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS bill_deletions_open ON bill_deletions (doc_id) WHERE status = 'marked'`,
    `CREATE INDEX IF NOT EXISTS bill_deletions_status ON bill_deletions (status)`,
  ]) {
    await getClient().execute(ddl);
  }
  // Which code each Mac runs, reported by scripts/mac-update/update.sh.
  for (const column of [
    "code_version TEXT NOT NULL DEFAULT ''",
    "code_note TEXT NOT NULL DEFAULT ''",
    "code_checked_at TEXT NOT NULL DEFAULT ''",
  ]) {
    try {
      await getClient().execute(`ALTER TABLE agent_machines ADD COLUMN ${column}`);
    } catch {
      /* column already exists */
    }
  }
}

export { schema };
