/**
 * Recent activity per job: hours logged and dollars spent over a short recent
 * window, and the blend of the two that warms the island heat map. Pure (no
 * JobTread calls) so it is tested alone; the read is
 * src/lib/jobtread/recentActivity.ts and the drawing is
 * src/components/IslandHeatMap.tsx.
 */
import type { HeatPoint } from "@/lib/heatMap";

/** The look-back, in days. A month of work reads as "lately" on a job site. */
export const RECENT_DAYS = 30;

/** One job's recent hours and dollars. */
export interface RecentJob {
  jobId: string;
  hours: number;
  spend: number;
}

/** What the read hands the page. `money` is false when the caller may not see dollars. */
export interface RecentActivity {
  /** First and last day counted, "YYYY-MM-DD". */
  since: string;
  until: string;
  days: number;
  money: boolean;
  jobs: RecentJob[];
}

/** "YYYY-MM-DD" for a date, in the company's calendar day. */
function dayString(d: Date, tz: string): string {
  return d.toLocaleDateString("en-CA", { timeZone: tz });
}

/** The first and last day of the window ending today (today counts). */
export function recentWindow(
  now: Date,
  days: number = RECENT_DAYS,
  tz: string = "America/Los_Angeles",
): { since: string; until: string } {
  const until = dayString(now, tz);
  const [y, m, d] = until.split("-").map(Number);
  const since = new Date(Date.UTC(y, m - 1, d - (days - 1))).toISOString().slice(0, 10);
  return { since, until };
}

/** Is a "YYYY-MM-DD…" date inside the window? A missing or broken date is out. */
export function inWindow(date: string | null | undefined, since: string, until: string): boolean {
  const day = String(date ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= since && day <= until;
}

export interface TimeRow {
  jobId?: string | null;
  /** Org-local "YYYY-MM-DD…". */
  day?: string | null;
  minutes?: number | null;
}
export interface BillRow {
  jobId?: string | null;
  /** The bill's issue date, "YYYY-MM-DD". */
  day?: string | null;
  cost?: number | null;
}

/**
 * Add up recent hours and dollars per job. Rows outside the window, with no
 * job, or with a broken date or number are left out; a credit (negative cost)
 * is left out too, so a refund never cools a job below zero.
 */
export function aggregateRecent(
  time: TimeRow[],
  bills: BillRow[],
  since: string,
  until: string,
): RecentJob[] {
  const by = new Map<string, RecentJob>();
  const slot = (id: string) => {
    let j = by.get(id);
    if (!j) by.set(id, (j = { jobId: id, hours: 0, spend: 0 }));
    return j;
  };
  for (const t of time) {
    const m = Number(t.minutes);
    if (!t.jobId || !inWindow(t.day, since, until) || !Number.isFinite(m) || m <= 0) continue;
    slot(t.jobId).hours += m / 60;
  }
  for (const b of bills) {
    const c = Number(b.cost);
    if (!b.jobId || !inWindow(b.day, since, until) || !Number.isFinite(c) || c <= 0) continue;
    slot(b.jobId).spend += c;
  }
  return [...by.values()].filter((j) => j.hours > 0 || j.spend > 0);
}

/** What the colour shows: both blended, just the hours, or just the dollars. */
export type RecentMode = "combined" | "time" | "spend";

/**
 * A heat weight per job. Hours and dollars are not the same size of number, so
 * each is scaled against the busiest job (0 to 1) first. Combined is the
 * average of the two: a job busy on both glows strongest, and one busy on
 * either still shows. With no dollars to see, Combined is just the hours.
 */
export function recentWeights(
  rows: RecentJob[],
  mode: RecentMode,
  money: boolean = true,
): Map<string, number> {
  const maxH = Math.max(0, ...rows.map((r) => r.hours));
  const maxS = money ? Math.max(0, ...rows.map((r) => r.spend)) : 0;
  const out = new Map<string, number>();
  for (const r of rows) {
    const h = maxH > 0 ? r.hours / maxH : 0;
    const s = maxS > 0 ? r.spend / maxS : 0;
    const w = mode === "time" ? h : mode === "spend" ? s : money ? (h + s) / 2 : h;
    if (w > 0) out.set(r.jobId, w);
  }
  return out;
}

export interface HeatSetData {
  key: RecentMode;
  label: string;
  points: HeatPoint[];
}

/**
 * The map's choices for the jobs it knows: Combined, Time and (when the caller
 * may see money) Spend. Each point also carries the job's recent hours and
 * dollars so a square can say them. A job with no coordinates stays in, so the
 * map can say how many it could not place.
 */
export function recentHeatSets(
  jobs: { id: string; name: string; lat?: number | null; lng?: number | null }[],
  recent: RecentActivity,
): HeatSetData[] {
  const byId = new Map(recent.jobs.map((r) => [r.jobId, r]));
  const modes: [RecentMode, string][] = recent.money
    ? [["combined", "Combined"], ["time", "Time"], ["spend", "Spend"]]
    : [["time", "Time"]];
  return modes.map(([key, label]) => {
    const w = recentWeights(recent.jobs, key, recent.money);
    return {
      key,
      label,
      points: jobs
        .filter((j) => w.has(j.id))
        .map((j) => ({
          id: j.id,
          name: j.name,
          lat: j.lat,
          lng: j.lng,
          weight: w.get(j.id)!,
          hours: byId.get(j.id)?.hours ?? 0,
          spend: recent.money ? (byId.get(j.id)?.spend ?? 0) : 0,
        })),
    };
  });
}

/** "42 h · $3,100": a short read-out of recent hours and (if allowed) dollars. */
export function recentText(hours: number, spend: number, money: boolean): string {
  const h = `${Math.round(hours * 10) / 10} h`;
  if (!money) return h;
  return `${h} · $${Math.round(spend).toLocaleString("en-US")}`;
}

/**
 * A 0-to-1 heat score per job for the Jobs page map. Each of hours and dollars
 * is scaled against the busiest job with a square root, so one very big job
 * cannot flatten the smaller active ones to nothing. Combined is half hours
 * and half dollars (just the hours when dollars are hidden).
 */
export function heatScores(
  rows: RecentJob[],
  mode: RecentMode,
  money: boolean = true,
): Map<string, number> {
  const maxH = Math.max(0, ...rows.map((r) => r.hours));
  const maxS = money ? Math.max(0, ...rows.map((r) => r.spend)) : 0;
  const out = new Map<string, number>();
  for (const r of rows) {
    const h = maxH > 0 ? Math.sqrt(r.hours / maxH) : 0;
    const s = maxS > 0 ? Math.sqrt(r.spend / maxS) : 0;
    const w = mode === "time" ? h : mode === "spend" ? s : money ? 0.5 * h + 0.5 * s : h;
    if (w > 0) out.set(r.jobId, w);
  }
  return out;
}

/** The one stand-in for Ascent's own jobs (Office, Shop, Electrical) on the heat map. */
export const SHOP_OFFICE_ID = "shop-office";
export const SHOP_OFFICE_NAME = "Shop / Office";
/** Where it sits when none of those jobs carries an address: the shop. */
export const SHOP_OFFICE_AT = { lat: 48.4938623, lng: -122.8980627 };

/**
 * Fold the hours and bills of Ascent's own jobs into one "Shop / Office" entry,
 * so the heat map, the totals and the ranked list count them once. Other jobs
 * pass through unchanged.
 */
export function mergeInternalActivity(rows: RecentJob[], internalIds: ReadonlySet<string>): RecentJob[] {
  const rest = rows.filter((r) => !internalIds.has(r.jobId));
  const mine = rows.filter((r) => internalIds.has(r.jobId));
  if (!mine.length) return rest;
  const hours = mine.reduce((n, r) => n + r.hours, 0);
  const spend = mine.reduce((n, r) => n + r.spend, 0);
  return hours > 0 || spend > 0 ? [...rest, { jobId: SHOP_OFFICE_ID, hours, spend }] : rest;
}
