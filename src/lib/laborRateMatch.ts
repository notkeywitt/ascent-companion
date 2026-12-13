/**
 * The job labor-rate map's rules (pure, so the browser runs them too).
 * Each job pays each cost code at one pay type. A time entry that carries a
 * different type is a mismatch; a job + code pair with no map row is
 * unmapped, and its types in use are offered as map rows.
 */
import { money } from "@/lib/money";
import { defaultPayType, type PayTypeRule } from "@/lib/payTypeMatch";

export interface JobCodeRate {
  jobId: string;
  jobName: string;
  costCode: string;
  payType: string;
}

export interface RateEntry {
  id: string;
  date: string;
  employee: string;
  userId: string;
  jobId: string;
  jobName: string;
  code: string;
  type: string;
  hours: number;
}

export interface RateMismatch {
  entry: RateEntry;
  /** The pay type the map says this job + code is paid at. */
  expected: string;
}

export interface UnmappedPair {
  jobId: string;
  jobName: string;
  costCode: string;
  /** The pay types in use on the pair, most used first. */
  types: { payType: string; count: number }[];
}

/** One Labor Rates Map row: what a job pays a cost code per hour. */
export interface CodeRate {
  jobId: string;
  costCode: string;
  hourlyRate: number;
}

export interface RateChange {
  /** The map's rate for the entry's job + code. */
  rate: number;
  /** The pay type to assign: one the employee holds at that rate, or one the app adds. null = none (see `why`). */
  type: string | null;
  /** True when `type` is new: the app adds it to the employee in JobTread before assigning it. */
  add: boolean;
  /** Why there is no pay type to assign. */
  why?: string;
  /** True when the pay type comes from the employee's own rule for this job + code, not the map. */
  rule?: true;
  /** A wrong cost code: the pay type names a role ("… - Principal") and this is that role's code. */
  moveTo?: { number: string; name: string };
}

/** The role a pay type names after its last " - ": "Berger - Principal" → "principal". "" = none. */
const roleOf = (type: string) => {
  const i = type.lastIndexOf(" - ");
  return i < 0 ? "" : type.slice(i + 3).trim().toLowerCase();
};

/** A cost code name fits a role by its name ("Principal") or its initials ("Project Management" = PM). */
const fitsRole = (role: string, codeName: string) => {
  const n = codeName.replace(/^[\d\s.-]+/, "").trim().toLowerCase();
  return !!n && (n === role || n.split(/\s+/).map((w) => w[0]).join("") === role);
};

/**
 * The cost code the pay type's role belongs on, when the entry sits on another
 * one: Casey's "Moon Spring Pole Barn - Principal" time on 01 31 10 Project
 * Management belongs on 01 31 00 Principal. `codes` is every cost code the
 * period's time uses (numbers are org-wide). null = no role, or it fits.
 */
export function wrongCode(
  e: { type?: string; code: string; codeName?: string },
  codes: { number: string; name: string }[],
): { number: string; name: string } | null {
  const role = roleOf(e.type ?? "");
  if (!role || !e.code || fitsRole(role, e.codeName ?? "")) return null;
  const to = codes.find((c) => fitsRole(role, c.name));
  return to && to.number !== e.code ? to : null;
}

/** JobTread's limit on pay types per employee. */
export const MAX_PAY_TYPES = 20;

const sameRate = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 0.005;

/**
 * A leave pay type (Paid Time Off, Sick Pay, …). The map is about hours worked,
 * so it never picks one of these, and never re-rates an entry filed on one.
 */
export const isLeaveType = (name: string) => /\b(time off|pto|sick|vacation|holiday)\b/i.test(name);

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** The job a pay type names, before its first " - ": "Moon Spring Pole Barn - General Labor" → "Moon Spring Pole Barn". "" = none. */
const jobPart = (type: string) => {
  const i = type.indexOf(" - ");
  return i < 0 ? "" : type.slice(0, i).trim();
};

/**
 * Whose job a pay type is: "this" when every word of its job part is in the
 * job's "Customer — Job" name ("Gormley Studio - PM" on "Genna Gormley —
 * Studio"), "none" when it names no job (Regular Pay, Lead), else "other".
 * No job name = every pay type counts as "none".
 */
export function payTypeJob(type: string, jobName = ""): "this" | "other" | "none" {
  const part = words(jobPart(type));
  if (!part.length || !jobName) return "none";
  const job = new Set(words(jobName));
  return part.every((w) => job.has(w)) ? "this" : "other";
}

/**
 * The name of the pay type the app adds for a job + cost code, in the office's
 * "Job - Cost code" style: "Moon Spring Pole Barn - General Labor". The job
 * part is the longest one already used for this job in `inUse` (every
 * employee's pay types), else the job's own name.
 */
export function jobPayTypeName(jobName: string, code: string, codeName: string | undefined, inUse: string[]): string {
  let part = "";
  for (const t of inUse) {
    const p = jobPart(t);
    if (p.length > part.length && payTypeJob(t, jobName) === "this") part = p;
  }
  if (!part) part = jobName.replace(/\s+—\s+/g, " ").replace(/\s+LLC\b/gi, "").trim();
  const role = (codeName ?? "").replace(/^[\d\s.-]+/, "").trim() || code;
  return part ? `${part} - ${role}` : role;
}

/**
 * The employee's pay type at a dollar rate, for one job: one named for that
 * job (and the cost code's role, when `codeName` is given) first, then their
 * default (Regular Pay), then any that names no job. Never one named for
 * another job. null = they hold none.
 */
export function typeAtRate(
  types: { name: string; hourlyRate?: number }[],
  rate: number,
  jobName = "",
  codeName = "",
): string | null {
  const at = types.filter(
    (t) => sameRate(t.hourlyRate, rate) && !isLeaveType(t.name) && payTypeJob(t.name, jobName) !== "other",
  );
  if (!at.length) return null;
  const def = defaultPayType(types.map((t) => t.name));
  const mine = at.filter((t) => payTypeJob(t.name, jobName) === "this");
  return (
    mine.find((t) => fitsRole(roleOf(t.name), codeName)) ??
    mine[0] ??
    at.find((t) => t.name === def) ??
    at[0]
  ).name;
}

/**
 * The entries the Labor Rates Map would re-rate, by entry id. An entry's rate
 * is its pay type's, so the fix is the employee's pay type at the map's rate,
 * never one named for another job (`typeAtRate`).
 * The employee's own rule for the exact job + code (the office's pay-type
 * rules) comes first, the same order the time clock uses: an entry already on
 * that pay type is left alone, one on another moves to it.
 * When they hold none, the fix adds one named for the job and cost code
 * ("Moon Spring Pole Barn - General Labor", `jobPayTypeName`),
 * unless that name is already theirs at another rate, their pay types can't be
 * read, or they are at JobTread's limit of 20. Leave entries are left alone.
 */
export function rateChanges(
  entries: {
    id: string;
    userId: string;
    jobId: string;
    jobName?: string;
    code: string;
    codeName?: string;
    hourlyRate: number;
    type?: string;
  }[],
  map: CodeRate[],
  members: { userId: string; types: { name: string; hourlyRate: number }[]; ratesReadable?: boolean }[],
  rules: Pick<PayTypeRule, "jtUserId" | "jobId" | "costCode" | "payType">[] = [],
  codes: { number: string; name: string }[] = [],
): Map<string, RateChange> {
  const by = new Map(map.map((r) => [`${r.jobId}|${r.costCode}`, r.hourlyRate]));
  const adding = new Map<string, Set<string>>(); // userId → names this check adds
  const out = new Map<string, RateChange>();
  const inUse = members.flatMap((m) => m.types.map((t) => t.name));
  for (const e of entries) {
    if (isLeaveType(e.type ?? "")) continue;
    const own = e.code && rules.find((r) => r.jtUserId === e.userId && r.jobId === e.jobId && r.costCode === e.code);
    // A wrong cost code comes first: the rate is judged against the code. The
    // employee's rule for this code and pay type says the pair is right.
    const moveTo = !(own && own.payType === e.type) && wrongCode(e, codes);
    if (moveTo) {
      out.set(e.id, { rate: e.hourlyRate, type: null, add: false, moveTo });
      continue;
    }
    if (own) {
      if (own.payType === e.type) continue;
      const held = members.find((x) => x.userId === e.userId)?.types.find((t) => t.name === own.payType);
      out.set(
        e.id,
        held
          ? { rate: held.hourlyRate, type: own.payType, add: false, rule: true }
          : { rate: NaN, type: null, add: false, rule: true, why: `their rule names ${own.payType}, which they don't hold` },
      );
      continue;
    }
    const rate = by.get(`${e.jobId}|${e.code}`);
    if (rate === undefined || sameRate(e.hourlyRate, rate)) continue;
    const m = members.find((x) => x.userId === e.userId);
    // A pay type whose role belongs on another cost code would only be flagged next time.
    const fit = m?.types.filter((t) => !wrongCode({ type: t.name, code: e.code, codeName: e.codeName }, codes)) ?? [];
    const held = m ? typeAtRate(fit, rate, e.jobName, e.codeName) : null;
    if (held) {
      out.set(e.id, { rate, type: held, add: false });
      continue;
    }
    if (!m || m.ratesReadable === false) {
      out.set(e.id, { rate, type: null, add: false, why: "this employee's pay types can't be read" });
      continue;
    }
    const name = jobPayTypeName(e.jobName ?? "", e.code, e.codeName, inUse);
    const taken = m.types.find((t) => t.name.trim().toLowerCase() === name.toLowerCase());
    if (taken) {
      out.set(e.id, {
        rate,
        type: null,
        add: false,
        why: `already has ${taken.name} at ${money(taken.hourlyRate)}/h, fix it on Pay Rates`,
      });
      continue;
    }
    const mine = adding.get(m.userId) ?? new Set<string>();
    if (!mine.has(name) && m.types.length + mine.size >= MAX_PAY_TYPES) {
      out.set(e.id, { rate, type: null, add: false, why: `already has ${MAX_PAY_TYPES} pay types, JobTread's limit` });
      continue;
    }
    mine.add(name);
    adding.set(m.userId, mine);
    out.set(e.id, { rate, type: name, add: true });
  }
  return out;
}

/**
 * The Labor Rates Map as one employee's pay-type rules, for the time clock:
 * each job + code whose map rate they hold a pay type at (never one named for
 * another job; `jobNames` is job id → "Customer — Job"). The caller lists
 * these AFTER the office's own rules, so `matchPayType` picks, most specific
 * first: the person's rule for that code, then the map, then the person's
 * rule for the whole job, then Regular Pay.
 */
export function mapRules(
  map: CodeRate[],
  jtUserId: string,
  types: { name: string; hourlyRate?: number }[],
  jobNames: Map<string, string> = new Map(),
): PayTypeRule[] {
  const out: PayTypeRule[] = [];
  for (const r of map) {
    const payType = typeAtRate(types, r.hourlyRate, jobNames.get(r.jobId));
    if (payType) out.push({ id: 0, jtUserId, jobId: r.jobId, jobName: "", costCode: r.costCode, payType });
  }
  return out;
}

const key = (jobId: string, code: string) => `${jobId}|${code}`;

export function findMismatches(entries: RateEntry[], map: JobCodeRate[]): RateMismatch[] {
  const by = new Map(map.map((r) => [key(r.jobId, r.costCode), r.payType]));
  const out: RateMismatch[] = [];
  for (const entry of entries) {
    const expected = by.get(key(entry.jobId, entry.code));
    if (expected && entry.type !== expected) out.push({ entry, expected });
  }
  return out;
}

export function unmappedPairs(entries: RateEntry[], map: JobCodeRate[]): UnmappedPair[] {
  const mapped = new Set(map.map((r) => key(r.jobId, r.costCode)));
  const pairs = new Map<string, UnmappedPair & { n: Map<string, number> }>();
  for (const e of entries) {
    if (!e.jobId || !e.code || !e.type || mapped.has(key(e.jobId, e.code))) continue;
    const p = pairs.get(key(e.jobId, e.code)) ?? {
      jobId: e.jobId,
      jobName: e.jobName,
      costCode: e.code,
      types: [],
      n: new Map<string, number>(),
    };
    p.n.set(e.type, (p.n.get(e.type) ?? 0) + 1);
    pairs.set(key(e.jobId, e.code), p);
  }
  return [...pairs.values()]
    .map(({ n, ...p }) => ({
      ...p,
      types: [...n.entries()].map(([payType, count]) => ({ payType, count })).sort((a, b) => b.count - a.count),
    }))
    .sort(
      (a, b) =>
        a.jobName.localeCompare(b.jobName) || a.costCode.localeCompare(b.costCode, undefined, { numeric: true }),
    );
}
