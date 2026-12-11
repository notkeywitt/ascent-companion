"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { FileDrop } from "@/components/FileDrop";
import { toast } from "@/components/Toast";
import { Banner, Button, Loading, Select, inputCls } from "@/components/ui";
import { planMapUpload, type MapUploadChange } from "@/lib/laborRatesMapCsv";
import { downloadLaborRatesMap } from "./mapCsvDownload";
import { SHEET_RATES } from "./sheetRates";

interface Job {
  id: string;
  name: string;
  customer?: string;
  phase: string | null;
}
interface Code {
  number: string;
  name: string;
  division: string;
}
type Rates = Record<string, number>; // "jobId|code" → $/h

const parseRate = (text: string) => {
  const clean = text.replace(/[^0-9.]/g, "");
  return clean === "" ? null : Number(clean);
};

function RateInput({ label, value, placeholder, onCommit }: { label: string; value: number | "" ; placeholder?: string; onCommit: (text: string) => void }) {
  return (
    <div className="relative w-24 shrink-0">
      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-neutral-400">$</span>
      <input
        key={String(value)}
        aria-label={label}
        defaultValue={value}
        placeholder={placeholder}
        inputMode="decimal"
        onBlur={(e) => onCommit(e.target.value)}
        className={inputCls + " pl-5 text-right"}
      />
    </div>
  );
}

/** One job: its clock-in cost codes (Labor, Allowance) grouped by division. A division sets every code's rate at once; expand it to edit single rows. */
function JobCard({
  job,
  rates,
  onSaved,
  fillTick,
  onFilled,
}: {
  job: Job;
  rates: Rates;
  onSaved: (codes: string[], rate: number | null) => void;
  fillTick: number;
  onFilled: (count: number) => void;
}) {
  const [codes, setCodes] = useState<Code[] | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set()); // groups start collapsed

  useEffect(() => {
    fetch(`/api/labor-rates/map?jobId=${encodeURIComponent(job.id)}`)
      .then((r) => r.json())
      .then((b) => (b.error ? setErr(b.error) : setCodes(b.codes as Code[])))
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load"));
  }, [job.id]);

  const divisions = useMemo(() => {
    const m = new Map<string, Code[]>();
    for (const c of codes ?? []) m.set(c.division, [...(m.get(c.division) ?? []), c]);
    return [...m].sort(([a], [b]) => (a === "No division" ? 1 : b === "No division" ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  }, [codes]);

  async function save(list: Code[], text: string) {
    const rate = parseRate(text);
    const changed = list.filter((c) => (rates[`${job.id}|${c.number}`] ?? null) !== rate);
    if (changed.length === 0) return false;
    const r = await fetch("/api/labor-rates/map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: job.id, costCodes: changed.map((c) => c.number), hourlyRate: rate }),
    });
    const b = await r.json();
    if (b.error) {
      toast(b.error, { tone: "error" });
      return false;
    }
    onSaved(changed.map((c) => c.number), rate);
    return true;
  }

  // "Fill blanks from tracking sheets": each blank code that the job's sheet
  // prices gets that rate. A rate already set is never touched.
  const filledTick = useRef(0);
  useEffect(() => {
    if (!fillTick || !codes || filledTick.current === fillTick) return;
    filledTick.current = fillTick;
    const sheet = SHEET_RATES[job.id]?.rates ?? {};
    const byRate = new Map<number, Code[]>();
    for (const c of codes) {
      const r = sheet[c.number];
      if (r === undefined || rates[`${job.id}|${c.number}`] !== undefined) continue;
      byRate.set(r, [...(byRate.get(r) ?? []), c]);
    }
    void (async () => {
      let n = 0;
      for (const [r, list] of byRate) {
        if (await save(list, String(r))) n += list.length;
      }
      onFilled(n);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillTick, codes]);

  const toggle = (d: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(d)) n.add(d);
      return n;
    });

  return (
    <>
      {err ? (
        <p className="px-3 py-2 text-xs text-danger">{err}</p>
      ) : !codes ? (
        <p className="px-3 py-2 text-xs text-neutral-500">Reading the budget…</p>
      ) : codes.length === 0 ? (
        <p className="px-3 py-2 text-xs text-neutral-500">No clock-in cost codes in the budget.</p>
      ) : (
        <div className="divide-y divide-line-soft">
          {divisions.map(([division, list]) => {
            const vals = list.map((c) => rates[`${job.id}|${c.number}`] ?? "");
            const same = vals.every((v) => v === vals[0]);
            const isOpen = open.has(division);
            return (
              <div key={division}>
                <div className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggle(division)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium"
                  >
                    <span className={"shrink-0 text-neutral-400 transition-transform " + (isOpen ? "rotate-90" : "")}>›</span>
                    <span className="min-w-0 flex-1 truncate">{division}</span>
                    <span className="shrink-0 text-xs font-normal text-neutral-500">{list.length}</span>
                  </button>
                  <RateInput
                    label={`${job.name} ${division} rate for all`}
                    value={same ? vals[0] : ""}
                    placeholder={same ? "" : "mixed"}
                    onCommit={(t) => void save(list, t)}
                  />
                </div>
                {isOpen && (
                  <ul className="divide-y divide-line-soft bg-neutral-50/60 dark:bg-white/[0.03]">
                    {list.map((c) => (
                      <li key={c.number} className="flex items-center gap-2 py-1.5 pl-8 pr-3 text-sm">
                        <span className="min-w-0 flex-1 truncate">
                          <span className="tabular-nums">{c.number}</span> <span className="text-neutral-500">{c.name}</span>
                        </span>
                        <RateInput
                          label={`${job.name} ${c.number} rate`}
                          value={rates[`${job.id}|${c.number}`] ?? ""}
                          onCommit={(t) => void save([c], t)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

const jobLabel = (j: Job) => (j.customer ? `${j.customer} - ${j.name}` : j.name);

/** The Labor Rates Map: one card, with a job picker grouped by Phase. Inside a job, codes group by division, collapsed. */
export function LaborRatesMap() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [rates, setRates] = useState<Rates>({});
  const [err, setErr] = useState("");
  const [jobId, setJobId] = useState("");
  const [fillTick, setFillTick] = useState(0);
  const [filled, setFilled] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);

  async function exportCsv() {
    setDownloading(true);
    try {
      await downloadLaborRatesMap();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Download failed", { tone: "error" });
    } finally {
      setDownloading(false);
    }
  }

  // Upload: the download's CSV, edited. Only the rows whose rate differs are saved.
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  async function uploadCsv(file: File) {
    setUploading(true);
    try {
      const { changes, skipped } = planMapUpload(await file.text(), rates);
      if (changes.length === 0) {
        toast(skipped.length ? `No rates changed. ${skipped.join(" ")}` : "No rates changed — the file matches the map.");
        return;
      }
      const jobsTouched = new Set(changes.map((c) => c.jobId)).size;
      const cleared = changes.filter((c) => c.hourlyRate === null).length;
      const ask =
        `Change ${changes.length} rate${changes.length === 1 ? "" : "s"} on ${jobsTouched} job${jobsTouched === 1 ? "" : "s"}` +
        (cleared ? ` (${cleared} cleared)` : "") +
        "?" +
        (skipped.length ? `\n\nSkipped:\n${skipped.join("\n")}` : "");
      if (!confirm(ask)) return;
      const groups = new Map<string, MapUploadChange[]>();
      for (const c of changes) {
        const k = `${c.jobId}|${c.hourlyRate}`;
        groups.set(k, [...(groups.get(k) ?? []), c]);
      }
      let saved = 0;
      for (const list of groups.values()) {
        const { jobId: id, hourlyRate } = list[0];
        const r = await fetch("/api/labor-rates/map", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: id, costCodes: list.map((c) => c.costCode), hourlyRate }),
        });
        const b = await r.json().catch(() => ({ error: "Save failed" }));
        if (b.error) throw new Error(`${b.error} (saved ${saved} of ${changes.length})`);
        saved += list.length;
        setRates((cur) => {
          const next = { ...cur };
          for (const c of list) {
            if (hourlyRate === null) delete next[`${id}|${c.costCode}`];
            else next[`${id}|${c.costCode}`] = hourlyRate;
          }
          return next;
        });
      }
      toast(`Saved ${saved} rate${saved === 1 ? "" : "s"} from the file.`, { tone: "success" });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Upload failed", { tone: "error" });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function pickJob(id: string) {
    setJobId(id);
    setFillTick(0); // a fill asked for on one job never runs on the next
    setFilled(null);
  }

  useEffect(() => {
    Promise.all([
      fetch("/api/jobs?withPhase=1").then((r) => r.json()),
      fetch("/api/labor-rates/map", { cache: "no-store" }).then((r) => r.json()),
    ])
      .then(([j, m]) => {
        if (j.error || m.error) return setErr(j.error || m.error);
        setJobs(j.jobs as Job[]);
        setRates(Object.fromEntries((m.rates as { jobId: string; costCode: string; hourlyRate: number }[]).map((r) => [`${r.jobId}|${r.costCode}`, r.hourlyRate])));
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load"));
  }, []);

  const phases = useMemo(() => {
    const m = new Map<string, Job[]>();
    for (const j of [...(jobs ?? [])].sort((a, b) => jobLabel(a).localeCompare(jobLabel(b)))) {
      const p = j.phase || "No phase";
      m.set(p, [...(m.get(p) ?? []), j]);
    }
    return [...m].sort(([a], [b]) => (a === "No phase" ? 1 : b === "No phase" ? -1 : a.localeCompare(b)));
  }, [jobs]);

  const job = jobs?.find((j) => j.id === jobId) ?? phases[0]?.[1][0];

  return (
    <section className="mb-8 w-full">
      <h2 className="mb-1 text-base font-bold">Labor Rates Map</h2>
      <p className="mb-3 text-xs text-neutral-500">
        What each job pays per hour for each cost code an employee can clock in under (Labor, Allowance). On clock-in, the
        time page picks the employee&apos;s pay type at this rate. Labor › Check pay rates fixes entries already logged,
        and adds a pay type named for the job and cost code (like &ldquo;Moon Spring Pole Barn - General Labor&rdquo;) to
        anyone who doesn&apos;t have one. Neither ever uses a pay type named for another job. To change
        many rates at once, download the CSV, edit the rates, and upload it: only rates that differ are saved, and a
        blank rate clears that cost code.
      </p>
      {jobs && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" disabled={downloading} onClick={() => void exportCsv()}>
            {downloading ? "Reading budgets…" : "Download CSV"}
          </Button>
          <FileDrop
            ref={fileRef}
            accept=".csv,text/csv"
            disabled={uploading}
            label={uploading ? "Saving…" : "Upload CSV"}
            hint="Drop an edited rates file here, or click to choose"
            className="min-h-0 py-1.5"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadCsv(f);
            }}
          />
          {job && SHEET_RATES[job.id] && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setFilled(0);
                setFillTick((t) => t + 1);
              }}
            >
              Fill blanks from this job&apos;s tracking sheet
            </Button>
          )}
          {filled !== null && (
            <span className="text-xs text-neutral-500">
              Filled {filled} rate{filled === 1 ? "" : "s"} from the sheet&apos;s Service Cost Reference tab. Set rates are not changed.
            </span>
          )}
        </div>
      )}
      {err && <Banner tone="error">{err}</Banner>}
      {!jobs && !err && <Loading label="Loading jobs…" />}
      {job && (
        <div className="max-w-2xl overflow-hidden rounded-card border border-line bg-white dark:bg-ink-raised">
          <div className="border-b border-line-soft bg-neutral-50 px-3 py-2 dark:border-neutral-800/70 dark:bg-white/5">
            <Select aria-label="Job" value={job.id} onChange={(e) => pickJob(e.target.value)} className="font-semibold">
              {phases.map(([phase, list]) => (
                <optgroup key={phase} label={phase}>
                  {list.map((j) => (
                    <option key={j.id} value={j.id}>
                      {jobLabel(j)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
          <JobCard
            key={job.id}
            job={job}
            rates={rates}
            fillTick={fillTick}
            onFilled={(n) => setFilled((f) => (f ?? 0) + n)}
            onSaved={(codes, rate) =>
              setRates((r) => {
                const next = { ...r };
                for (const code of codes) {
                  if (rate === null) delete next[`${job.id}|${code}`];
                  else next[`${job.id}|${code}`] = rate;
                }
                return next;
              })
            }
          />
        </div>
      )}
    </section>
  );
}
