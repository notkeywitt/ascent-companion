/**
 * The Labor Rates Map as a CSV, for the page's "Download CSV" button: one row
 * per job + clock-in cost code, rate blank where none is set yet, so the office
 * can check every rate against the contract outside the app.
 */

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
