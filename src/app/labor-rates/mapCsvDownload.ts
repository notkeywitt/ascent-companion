/**
 * Download the Labor Rates Map as a CSV — the Labor Rates Map page's button,
 * and the Labor page's Tools card (which has none of the map loaded, so
 * `downloadLaborRatesMap` reads it first). Rows are built by lib/laborRatesMapCsv.
 */
import { laborRatesMapCsv, type MapCsvCode, type MapCsvJob, type MapCsvRate } from "@/lib/laborRatesMapCsv";

/** Save a CSV through the browser's download (a phone saves it to Files / Downloads). */
function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Build and download the CSV from data already on screen. */
export function saveLaborRatesMapCsv(jobs: MapCsvJob[], codesByJob: Record<string, MapCsvCode[]>, rates: MapCsvRate[]) {
  downloadCsv(`labor-rates-map-${new Date().toLocaleDateString("en-CA")}.csv`, laborRatesMapCsv(jobs, codesByJob, rates));
}

/** Read the jobs, the map and each job's clock-in codes, then download. A job whose budget can't be read keeps its rates, without code names. */
export async function downloadLaborRatesMap(): Promise<void> {
  const [j, m] = await Promise.all([
    fetch("/api/jobs?withPhase=1").then((r) => r.json()),
    fetch("/api/labor-rates/map", { cache: "no-store" }).then((r) => r.json()),
  ]);
  if (j.error || m.error) throw new Error(j.error || m.error);
  const jobs = j.jobs as MapCsvJob[];
  const lists = await Promise.all(
    jobs.map((job) =>
      fetch(`/api/labor-rates/map?jobId=${encodeURIComponent(job.id)}`)
        .then((r) => r.json())
        .then((b) => (b.error ? [] : (b.codes as MapCsvCode[])))
        .catch(() => [] as MapCsvCode[]),
    ),
  );
  const codesByJob = Object.fromEntries(jobs.map((job, i) => [job.id, lists[i]]));
  saveLaborRatesMapCsv(jobs, codesByJob, m.rates as MapCsvRate[]);
}
