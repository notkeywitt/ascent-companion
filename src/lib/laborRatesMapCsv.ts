/**
 * The Labor Rates Map as a CSV, for the page's "Download CSV" button: one row
 * per job + clock-in cost code, rate blank where none is set yet, so the office
 * can check every rate against the contract outside the app. The same file,
 * edited, uploads back (`planMapUpload`).
 */
import { parseCsv } from "./leaveImport";

export interface MapCsvJob {
  id: string;
  name: string;
  phase: string | null;
}
export interface MapCsvCode {
  number: string;
  name: string;
}
export interface MapCsvRate {
  jobId: string;
  costCode: string;
  hourlyRate: number;
}

export const MAP_CSV_HEADER = [
  "Phase",
  "Job",
  "Job ID",
  "Cost code",
  "Cost code name",
  "Rate per hour",
];

/** Quote a field only when it carries a comma, quote or newline (RFC-4180). */
const field = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Every code a job's budget lists (rate or blank), plus any saved rate whose
 * code is no longer in the budget or whose job is not on the list. Sorted by
 * phase, job, then code.
 */
export function laborRatesMapCsv(
  jobs: MapCsvJob[],
  codesByJob: Record<string, MapCsvCode[]>,
  rates: MapCsvRate[],
): string {
  const rateOf = new Map(rates.map((r) => [`${r.jobId}|${r.costCode}`, r.hourlyRate]));
  const jobOf = new Map(jobs.map((j) => [j.id, j]));
  const rows: {
    phase: string;
    job: string;
    jobId: string;
    code: string;
    codeName: string;
    rate: number | undefined;
  }[] = [];
  const seen = new Set<string>();

  for (const j of jobs) {
    for (const c of codesByJob[j.id] ?? []) {
      const key = `${j.id}|${c.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        phase: j.phase || "No phase",
        job: j.name,
        jobId: j.id,
        code: c.number,
        codeName: c.name,
        rate: rateOf.get(key),
      });
    }
  }
  for (const r of rates) {
    const key = `${r.jobId}|${r.costCode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const j = jobOf.get(r.jobId);
    rows.push({
      phase: j?.phase || "No phase",
      job: j?.name ?? "(job not on the list)",
      jobId: r.jobId,
      code: r.costCode,
      codeName: "",
      rate: r.hourlyRate,
    });
  }

  const last = (s: string, none: string) => (s === none ? 1 : 0);
  rows.sort(
    (a, b) =>
      last(a.phase, "No phase") - last(b.phase, "No phase") ||
      a.phase.localeCompare(b.phase) ||
      a.job.localeCompare(b.job) ||
      a.jobId.localeCompare(b.jobId) ||
      a.code.localeCompare(b.code, undefined, { numeric: true }),
  );

  const lines = [
    MAP_CSV_HEADER,
    ...rows.map((r) => [
      r.phase,
      r.job,
      r.jobId,
      r.code,
      r.codeName,
      r.rate === undefined ? "" : String(r.rate),
    ]),
  ];
  return lines.map((cells) => cells.map(field).join(",")).join("\r\n") + "\r\n";
}

export interface MapUploadChange {
  jobId: string;
  costCode: string;
  /** null clears the rate. */
  hourlyRate: number | null;
}

/**
 * An uploaded map CSV (the download's columns; only Job ID, Cost code and Rate
 * per hour are read) → the rates that change. A blank rate clears that code.
 * Rows the file leaves out are not touched; a row already at its rate is not a change.
 */
export function planMapUpload(
  text: string,
  current: Record<string, number>,
): { changes: MapUploadChange[]; skipped: string[] } {
  const [header, ...rows] = parseCsv(text);
  const col = (name: string) => (header ?? []).findIndex((h) => h.trim().toLowerCase() === name.toLowerCase());
  const [iJob, iCode, iRate] = [col("Job ID"), col("Cost code"), col("Rate per hour")];
  if (iJob < 0 || iCode < 0 || iRate < 0) throw new Error("The file needs the columns Job ID, Cost code and Rate per hour.");
  const changes: MapUploadChange[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  rows.forEach((r, i) => {
    const jobId = (r[iJob] ?? "").trim();
    const costCode = (r[iCode] ?? "").trim();
    if (!jobId || !costCode) return;
    const raw = (r[iRate] ?? "").replace(/[$,\s]/g, "");
    const rate = raw === "" ? null : Number(raw);
    if (rate !== null && !(rate >= 0)) return void skipped.push(`Row ${i + 2}: "${r[iRate]}" is not a rate.`);
    const key = `${jobId}|${costCode}`;
    if (seen.has(key)) return void skipped.push(`Row ${i + 2}: ${costCode} is listed twice for this job; the first row is used.`);
    seen.add(key);
    if ((current[key] ?? null) !== rate) changes.push({ jobId, costCode, hourlyRate: rate });
  });
  return { changes, skipped };
}
