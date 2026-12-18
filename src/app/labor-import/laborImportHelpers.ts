// ---- Editable config -------------------------------------------------------

// Job names matching this are internal overhead (not a client job) and are
// UNCHECKED by default — "client jobs only".
export const INTERNAL_JOB = /^ascent$/i;

// Hours-only rows (no clock in/out) get a synthetic workday starting here.
const DEFAULT_START_HOUR = 8;

// NOTE: there is deliberately no default `Type`. A time entry's type is a PAY
// TYPE, each member has their own set, and they're job-scoped (different rates on
// different jobs) — e.g. "Regular Pay" isn't even available to Ty O'Steen. So it
// is chosen per (worker × job × cost code), never assumed: one electrician on one
// job is paid one rate for field work and another for PM or office time.

// The output header row, named to match JobTread's importer fields exactly.
// `User ID` is the one to map in JobTread — it's unambiguous. `User Name` is
// emitted too, carrying JT's REAL display name (read from the org roster, never
// synthesised), so mapping that column works as well.
export const JT_HEADERS = [
  "User ID",
  "User Name",
  "Start",
  "End",
  "Job ID",
  "Cost Item ID",
  "Notes",
  "Type",
  "Approved",
] as const;

export const JOB_ID_STORE = "laborImport.jobIdMap.v1";
export const WORKER_ID_STORE = "laborImport.workerIdMap.v1";
// v2: keyed per cost code too. v1 picks (per worker × job) are not carried over —
// reusing one would put a single rate on every code, the error v2 exists to stop.
export const TYPE_STORE = "laborImport.typeMap.v2";

// A pay type is picked per worker, job AND cost code, so key the choice on all three.
export const typeKey = (worker: string, jobRaw: string, code: string) =>
  `${worker}|||${jobRaw}|||${code}`;
export const PROJECTS_MAP_STORE = "laborImport.projectsMap.v2"; // v2: ProjectLink (multi-id), not a bare id

// A JobTread job from the read-only /api/jobs endpoint (for the picker).
export interface JobRef {
  id: string;
  name: string;
  number?: string;
  customer?: string;
}

// A JobTread user from the read-only /api/jt-users endpoint.
export interface PayType {
  name: string;
  hourlyRate?: number;
}
export interface UserRef {
  id: string;
  name: string;
  isInternal: boolean;
  types?: PayType[]; // that member's own pay types; absent if the grant can't read them
}

// ---- CSV parsing -----------------------------------------------------------

/** RFC-4180-ish parser: handles quoted fields, doubled quotes, embedded
 * commas/newlines, and CRLF. Returns rows of raw string cells. */
export function parseCsv(text: string): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // strip BOM
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += c;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const norm = (s: string) => (s ?? "").trim().toLowerCase();

// Loose join key: lowercase, keep only alphanumerics. Lets a labor value line up
// with a Projects `jobcode_1` regardless of spacing/punctuation differences.
export const keyOf = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** QB Time exports sometimes carry a blank/title line before the header. Find
 * the row that actually holds the column names. */
function findHeaderRow(rows: string[][]): number {
  for (let i = 0; i < rows.length; i++) {
    const set = new Set(rows[i].map(norm));
    if (set.has("username") || (set.has("jobcode_1") && set.has("hours"))) return i;
  }
  return 0;
}

// ---- Time helpers ----------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, "0");

/** `2026-06-16` + start hour → `2026-06-16 8:00:00`. */
function synthStart(date: string): string {
  return `${date} ${DEFAULT_START_HOUR}:00:00`;
}

/** `2026-06-16` + 3.45 decimal hours from the start hour → `2026-06-16 11:27:00`. */
function synthEnd(date: string, hours: number): string {
  const total = DEFAULT_START_HOUR * 60 + Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${date} ${h}:${pad2(m)}:00`;
}

/**
 * Normalise a QB local timestamp to ISO 8601 for JobTread's importer:
 * `2026-06-01 8:00:00` → `2026-06-01T08:00:00`. A space separator / single-digit
 * hour isn't ISO, and JT's importer rejects it (falling back to "now").
 *
 * NO timezone offset on purpose — the IMPORTER reads a zoneless stamp as
 * ORG-local and converts it itself (confirmed: rows emitted at 08:00 are stored
 * as 15:00Z, i.e. 8 AM Pacific). Keep it that way.
 *
 * Note this is the opposite of JobTread's API, which reads a zoneless stamp as
 * UTC — see the probe table above orgLocalToJtIso in @/lib/jobtread. The two
 * paths genuinely disagree; don't "unify" them.
 */
function toIso(local: string): string {
  const t = (local ?? "").trim();
  if (!t) return "";
  const [d, time = ""] = t.split(/[ T]+/);
  const [hh = "0", mm = "0", ss = "0"] = time.split(":");
  return `${d}T${pad2(+hh)}:${pad2(+mm)}:${pad2(+ss)}`;
}

// ---- Row model -------------------------------------------------------------

export interface Entry {
  idx: number;
  worker: string; // full "First Last" — the filter key + the key of the worker→JT-user map
  fname: string; // QB first name (only used to auto-match against JT display names)
  job1: string; // jobcode_1 = the CUSTOMER
  job2: string; // jobcode_2 = the specific JOB (blank when that customer has only one)
  jobRaw: string; // "Customer — Job" (or just Customer) — the filter key + Job ID map key
  serviceItem: string;
  start: string;
  end: string;
  notes: string;
  approved: string; // "Yes" / "No"
  hours: number;
  invalidReason: string; // "" when the row can be emitted (given a Job ID)
}

export function buildEntries(rows: string[][]): Entry[] {
  const h = findHeaderRow(rows);
  const header = rows[h].map(norm);
  const col = (name: string) => header.indexOf(name);
  const c = {
    username: col("username"),
    fname: col("fname"),
    lname: col("lname"),
    date: col("local_date"),
    start: col("local_start_time"),
    end: col("local_end_time"),
    hours: col("hours"),
    job1: col("jobcode_1"),
    job2: col("jobcode_2"),
    service: col("service item"),
    notes: col("notes"),
    approved: col("approved_status"),
  };
  const get = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "");

  const out: Entry[] = [];
  for (let r = h + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((v) => (v ?? "").trim() === "")) continue; // blank line

    const fname = get(row, c.fname);
    const lname = get(row, c.lname);
    const username = get(row, c.username);
    const worker = `${fname} ${lname}`.trim() || username;

    // jobcode_1 is the CUSTOMER; jobcode_2 is the specific JOB (blank when the
    // customer has only one). jobcode_3 is an activity, not a job — ignored.
    const job1 = get(row, c.job1);
    const job2 = get(row, c.job2);
    const jobRaw = job2 ? `${job1} — ${job2}` : job1;
    const serviceItem = get(row, c.service);
    const date = get(row, c.date);
    const hours = parseFloat(get(row, c.hours)) || 0;
    let start = get(row, c.start);
    let end = get(row, c.end);
    if (!start && !end && date && hours > 0) {
      start = synthStart(date);
      end = synthEnd(date, hours);
    }
    start = toIso(start);
    end = toIso(end);
    const approved = /^approved$/i.test(get(row, c.approved)) ? "Yes" : "No";

    let invalidReason = "";
    if (!serviceItem) invalidReason = "no service item / cost code";
    else if (!start || !end) invalidReason = "no start/end time and no hours";

    out.push({
      idx: r,
      worker,
      fname,
      job1,
      job2,
      jobRaw,
      serviceItem,
      start,
      end,
      notes: get(row, c.notes),
      approved,
      hours,
      invalidReason,
    });
  }
  return out;
}

// ---- CSV building ----------------------------------------------------------

/**
 * Every JobTread job a single `jobcode_1` points at. The Projects tab is
 * CUSTOMER-level, so one customer can have several rows (one per JT job) — e.g.
 * Moon Spring Farm LLC → Pole Barn + Main House. Collecting them all (instead of
 * last-one-wins) is what lets us refuse to auto-fill an ambiguous customer.
 */
export interface ProjectLink {
  ids: string[]; // distinct JobTread Job IDs
  labels: string[]; // their Project names, parallel to ids
}

// Parse the exported Project Database "Projects" tab → { jobcode_1: ProjectLink }.
export function parseProjectsMap(text: string): Record<string, ProjectLink> {
  const rows = parseCsv(text);
  let h = -1;
  for (let i = 0; i < rows.length; i++) {
    const set = new Set(rows[i].map(norm));
    if (set.has("jobcode_1") && set.has("jobtread job id")) {
      h = i;
      break;
    }
  }
  if (h < 0) throw new Error("Couldn't find both 'jobcode_1' and 'JobTread Job ID' columns.");
  const header = rows[h].map(norm);
  const jc = header.indexOf("jobcode_1");
  const jt = header.indexOf("jobtread job id");
  const pj = header.indexOf("project");

  const map: Record<string, ProjectLink> = {};
  for (let r = h + 1; r < rows.length; r++) {
    const key = keyOf(rows[r][jc] ?? "");
    const id = (rows[r][jt] ?? "").trim();
    if (!key || !id) continue;
    const label = pj >= 0 ? (rows[r][pj] ?? "").trim() : "";
    const link = (map[key] ??= { ids: [], labels: [] });
    if (!link.ids.includes(id)) {
      link.ids.push(id);
      link.labels.push(label || id);
    }
  }
  return map;
}

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * A job's cost-code → costItemId map, resolved for one CSI. Mirrors the Apps
 * Script resolver: exact code first, then a CSI pattern embedded in a longer
 * label like "01 31 20 Project Management".
 */
export function matchCostItem(byCode: Record<string, string>, rawCsi: string): string {
  const raw = (rawCsi ?? "").trim();
  if (!raw) return "";
  if (byCode[raw]) return byCode[raw];
  const m = raw.match(/\d{2}\s+\d{2}\s+\d{2}(?:\.\d+)?/);
  if (m) {
    const n = m[0].replace(/\s+/g, " ").trim();
    if (byCode[n]) return byCode[n];
  }
  return "";
}

export function buildCsv(
  entries: Entry[],
  resolve: (e: Entry) => {
    userId: string;
    userName: string;
    jobId: string;
    costItemId: string;
    type: string;
  },
): string {
  const lines = [JT_HEADERS.join(",")];
  for (const e of entries) {
    const { userId, userName, jobId, costItemId, type } = resolve(e);
    const cells = [
      userId,
      userName,
      e.start,
      e.end,
      jobId,
      costItemId,
      e.notes,
      type,
      e.approved,
    ];
    lines.push(cells.map((x) => csvField(x ?? "")).join(","));
  }
  return lines.join("\r\n");
}

export function download(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
