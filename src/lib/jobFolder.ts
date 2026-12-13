/**
 * A new job's Drive folder: "<YYYY>-<NN> <Client>", e.g. "2026-04 Berger" — the
 * year, the job's number that year (two digits), then the client's short name
 * (owner, 2026-12-13). Apps Script (`createJobFolder`, appscript JobFolders.js)
 * makes it in "6) Projects/Jobs" from the job template, folders only.
 *
 * Pure: the route (src/app/api/jobs-hub/job-folder) and the button
 * (src/components/JobFolderButton.tsx) share these rules. Pinned by
 * jobFolder.test.ts.
 */

/** "6) Projects/Jobs" in office@'s Drive. Apps Script holds the same ID. */
export const JOBS_FOLDER_ID = "1hdS0jlhwB7U_53bBSC-rShNGvA-8NOOU";

const NAME = /^(\d{4})-(\d{2}) (\S.*)$/;

/** The parts of a job folder's name, or null when it is not one. */
export function parseJobFolderName(name: string): { year: number; seq: number; client: string } | null {
  const m = name.trim().replace(/\s+/g, " ").match(NAME);
  if (!m) return null;
  const year = Number(m[1]);
  const seq = Number(m[2]);
  if (year < 2000 || year > 2100 || seq < 1) return null;
  return { year, seq, client: m[3] };
}

const COMPANY = /\b(llc|inc|co|corp|ltd|company|trust|partners)\.?$/i;

/**
 * The client's short name: a person's last name ("Kevin Berger" → "Berger",
 * "Bill and Denise Dougall-Jackins" → "Dougall-Jackins"), or a company's name
 * without its suffix ("Moon Spring Farm LLC" → "Moon Spring Farm").
 */
export function clientShortName(customer: string): string {
  const t = customer.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/,$/, "");
  if (!t) return "";
  if (COMPANY.test(t)) return t.replace(COMPANY, "").replace(/[\s,]+$/, "").trim() || t;
  const w = t.split(" ");
  return w[w.length - 1];
}

/** The next number for `year`: one past the highest "<year>-NN" folder, else 1. */
export function nextJobSeq(names: string[], year: number): number {
  let max = 0;
  for (const n of names) {
    const p = parseJobFolderName(n);
    if (p && p.year === year) max = Math.max(max, p.seq);
  }
  return Math.min(max + 1, 99);
}

/** "2026-04 Berger". */
export function jobFolderName(year: number, seq: number, client: string): string {
  return `${year}-${String(seq).padStart(2, "0")} ${client}`;
}

/** The job folder among a job's linked Drive folders: the first named like one. */
export function pickJobFolder<T extends { name: string; isFolder: boolean }>(sources: T[]): T | null {
  return sources.find((s) => s.isFolder && parseJobFolderName(s.name)) ?? null;
}
