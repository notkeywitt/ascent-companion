/**
 * Incident reports and the yearly injury log — the pure half (no DB), safe in
 * a client component. The store is src/lib/incidents.ts; the report form is
 * /incident-report, the log /injury-log (with the printable OSHA 300 log and
 * 300A summary under it).
 *
 * RECORDABLE (OSHA 29 CFR 1904.7, which Washington's WAC 296-27 follows): an
 * EMPLOYEE's work injury is recordable when it brings treatment beyond first
 * aid, days away from work, light duty (restricted work or a job transfer),
 * loss of consciousness, or death. A visitor's or a sub's injury goes on
 * their own employer's log, not Ascent's. The office can overrule the rule on
 * any report (`recordable` "yes" / "no").
 */

export const TREATMENTS = [
  { key: "none", label: "None" },
  { key: "first-aid", label: "First aid only" },
  { key: "doctor", label: "Doctor or clinic" },
  { key: "hospital", label: "Hospital" },
] as const;
export type Treatment = (typeof TREATMENTS)[number]["key"];

/** The kinds of injury on the form, each with its column M type on the 300 log. */
export const INJURY_KINDS = [
  { key: "cut", label: "Cut", type: "injury" },
  { key: "bruise", label: "Bruise", type: "injury" },
  { key: "strain", label: "Sprain or strain", type: "injury" },
  { key: "fracture", label: "Broken bone", type: "injury" },
  { key: "burn", label: "Burn", type: "injury" },
  { key: "eye", label: "Eye injury", type: "injury" },
  { key: "puncture", label: "Puncture", type: "injury" },
  { key: "skin", label: "Skin rash", type: "skin" },
  { key: "breathing", label: "Breathing problem", type: "respiratory" },
  { key: "poisoning", label: "Poisoning", type: "poisoning" },
  { key: "hearing", label: "Hearing loss", type: "hearing" },
  { key: "other", label: "Other", type: "injury" },
] as const;
export type InjuryKind = (typeof INJURY_KINDS)[number]["key"];

/** Column M of the 300 log, in its order. */
export const INJURY_TYPES = [
  { key: "injury", label: "Injury" },
  { key: "skin", label: "Skin disorder" },
  { key: "respiratory", label: "Respiratory condition" },
  { key: "poisoning", label: "Poisoning" },
  { key: "hearing", label: "Hearing loss" },
  { key: "illness", label: "All other illnesses" },
] as const;
export type InjuryType = (typeof INJURY_TYPES)[number]["key"];

export type Classification = "death" | "away" | "restricted" | "other";
export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  death: "Death",
  away: "Days away from work",
  restricted: "Job transfer or restriction",
  other: "Other recordable case",
};

/** OSHA caps each case's day counts at 180. */
export const DAY_CAP = 180;

/** What the report form sends. */
export interface IncidentInput {
  /** "YYYY-MM-DDTHH:MM", company time. */
  occurredAt: string;
  jobId: string;
  jobName: string;
  personEmployeeId: string;
  personName: string;
  personTitle: string;
  isEmployee: boolean;
  whatHappened: string;
  location: string;
  injury: boolean;
  bodyPart: string;
  injuryKind: InjuryKind | "";
  treatment: Treatment;
  daysAway: number;
  daysLight: number;
  lostConsciousness: boolean;
  witnesses: string;
}

export interface Incident extends IncidentInput {
  id: number;
  died: boolean;
  /** The office's ruling: "" follows the rule, "yes" / "no" overrule it. */
  recordable: "" | "yes" | "no";
  reportedBy: string;
  reportedByName: string;
  reportedAt: string;
  updatedAt: string;
  updatedBy: string;
  photoIds: number[];
}

/** The fields the office edits in the log after the report. */
export interface OfficeEdit {
  personTitle: string;
  treatment: Treatment;
  daysAway: number;
  daysLight: number;
  lostConsciousness: boolean;
  died: boolean;
  recordable: "" | "yes" | "no";
}

export const treatmentLabel = (t: string) => TREATMENTS.find((x) => x.key === t)?.label ?? t;
export const injuryKindLabel = (k: string) => INJURY_KINDS.find((x) => x.key === k)?.label ?? k;
export const injuryTypeOf = (k: string): InjuryType => INJURY_KINDS.find((x) => x.key === k)?.type ?? "injury";

/** What the rule says, before any ruling by the office. */
export function recordableByRule(i: Pick<Incident, "isEmployee" | "injury" | "treatment" | "daysAway" | "daysLight" | "lostConsciousness" | "died">): boolean {
  if (!i.isEmployee || !i.injury) return false;
  return (
    i.treatment === "doctor" ||
    i.treatment === "hospital" ||
    i.daysAway > 0 ||
    i.daysLight > 0 ||
    i.lostConsciousness ||
    i.died
  );
}

export function isRecordable(i: Incident): boolean {
  return i.recordable === "yes" ? true : i.recordable === "no" ? false : recordableByRule(i);
}

/** The most serious outcome, the one box ticked in columns G–J. */
export function classify(i: Pick<Incident, "died" | "daysAway" | "daysLight">): Classification {
  if (i.died) return "death";
  if (i.daysAway > 0) return "away";
  if (i.daysLight > 0) return "restricted";
  return "other";
}

/** "2026-03-04T14:30" → "Mar 4, 2026". */
export function dateLabel(at: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(at);
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "2026-03-04T14:30" → "Mar 4, 2026, 2:30 PM". */
export function dateTimeLabel(at: string): string {
  const m = /T(\d{2}):(\d{2})/.exec(at);
  if (!m) return dateLabel(at);
  const h = +m[1];
  return `${dateLabel(at)}, ${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

export const yearOf = (at: string) => Number(at.slice(0, 4));

/** One line of the 300 log. */
export interface LogRow {
  caseNo: number;
  incident: Incident;
  name: string;
  title: string;
  date: string;
  where: string;
  description: string;
  classification: Classification;
  daysAway: number;
  daysRestricted: number;
  type: InjuryType;
}

/** The year's recordable cases, oldest first, numbered from 1. */
export function logRows(incidents: Incident[], year: number): LogRow[] {
  return incidents
    .filter((i) => yearOf(i.occurredAt) === year && isRecordable(i))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id - b.id)
    .map((i, n) => ({
      caseNo: n + 1,
      incident: i,
      name: i.personName,
      title: i.personTitle,
      date: dateLabel(i.occurredAt),
      where: [i.jobName, i.location].filter(Boolean).join(", "),
      description: [[injuryKindLabel(i.injuryKind), i.bodyPart].filter(Boolean).join(", "), i.whatHappened]
        .filter(Boolean)
        .join(": "),
      classification: classify(i),
      daysAway: Math.min(DAY_CAP, i.daysAway),
      daysRestricted: Math.min(DAY_CAP, i.daysLight),
      type: injuryTypeOf(i.injuryKind),
    }));
}

/** The 300A totals. */
export interface Summary {
  cases: Record<Classification, number>;
  daysAway: number;
  daysRestricted: number;
  types: Record<InjuryType, number>;
}

export function summarize(rows: LogRow[]): Summary {
  const s: Summary = {
    cases: { death: 0, away: 0, restricted: 0, other: 0 },
    daysAway: 0,
    daysRestricted: 0,
    types: { injury: 0, skin: 0, respiratory: 0, poisoning: 0, hearing: 0, illness: 0 },
  };
  for (const r of rows) {
    s.cases[r.classification]++;
    s.daysAway += r.daysAway;
    s.daysRestricted += r.daysRestricted;
    s.types[r.type]++;
  }
  return s;
}

/**
 * The reminder from Feb 1 to Feb 7 (src/lib/reminders.ts, a dated thing):
 * post last year's 300A, which stays up from Feb 1 to Apr 30. `today` is
 * "YYYY-MM-DD", company time. Null outside the window.
 */
export function postingReminder(today: string) {
  const [y, m, d] = today.split("-").map(Number);
  if (m !== 2 || d > 7) return null;
  return {
    key: `injury-summary:${y - 1}`,
    title: "Post last year's injury summary (300A)",
    body: "It stays up until Apr 30.",
    href: `/injury-log/summary?year=${y - 1}`,
    action: "Print the summary",
  };
}

const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const days = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 0;
};

/** A report from the browser, cleaned. Returns the first problem as `error`. */
export function cleanReport(input: unknown): { report?: IncidentInput; error?: string } {
  if (!input || typeof input !== "object") return { error: "Send the report as an object." };
  const src = input as Record<string, unknown>;
  const occurredAt = s(src.occurredAt, 16);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(occurredAt) || Number.isNaN(Date.parse(occurredAt)))
    return { error: "Enter the date and time." };
  const whatHappened = s(src.whatHappened, 4000);
  if (!whatHappened) return { error: "Say what happened." };
  const injury = src.injury === true;
  const personName = s(src.personName, 120);
  if (injury && !personName) return { error: "Name the person who was hurt." };
  const treatment = (TREATMENTS.some((t) => t.key === src.treatment) ? src.treatment : "none") as Treatment;
  const injuryKind = (INJURY_KINDS.some((k) => k.key === src.injuryKind) ? src.injuryKind : "") as InjuryKind | "";
  return {
    report: {
      occurredAt,
      jobId: s(src.jobId, 40),
      jobName: s(src.jobName, 200),
      personEmployeeId: s(src.personEmployeeId, 40),
      personName,
      personTitle: s(src.personTitle, 120),
      isEmployee: src.isEmployee === true && !!personName,
      whatHappened,
      location: s(src.location, 200),
      injury,
      bodyPart: injury ? s(src.bodyPart, 120) : "",
      injuryKind: injury ? injuryKind : "",
      treatment: injury ? treatment : "none",
      daysAway: injury ? days(src.daysAway) : 0,
      daysLight: injury ? days(src.daysLight) : 0,
      lostConsciousness: injury && src.lostConsciousness === true,
      witnesses: s(src.witnesses, 500),
    },
  };
}

/** The office's edit, cleaned. */
export function cleanOfficeEdit(input: unknown): OfficeEdit | null {
  if (!input || typeof input !== "object") return null;
  const src = input as Record<string, unknown>;
  return {
    personTitle: s(src.personTitle, 120),
    treatment: (TREATMENTS.some((t) => t.key === src.treatment) ? src.treatment : "none") as Treatment,
    daysAway: days(src.daysAway),
    daysLight: days(src.daysLight),
    lostConsciousness: src.lostConsciousness === true,
    died: src.died === true,
    recordable: src.recordable === "yes" || src.recordable === "no" ? src.recordable : "",
  };
}
