"use client";

// Labor Import — turn the monthly QuickBooks Time labor report (a CSV export of
// the QBO/QB-Time sheet) into a CSV whose columns match JobTread's "Import Time
// Entries" mapper. Pure client-side: the file is parsed in the browser and never
// leaves it; no JobTread API calls. You filter which rows go in by Job and by
// Worker, map each job to its JT Job ID (JT refuses QB job *names* — they don't
// match 1:1 — so we emit the ID), then download the result and drop it into JT.

import { useEffect, useMemo, useState } from "react";

import { Banner, Button, PageHeader } from "@/components/ui";
import { LaborReportCard } from "@/components/LaborReportButton";

import {
  INTERNAL_JOB,
  JT_HEADERS,
  JOB_ID_STORE,
  WORKER_ID_STORE,
  TYPE_STORE,
  typeKey,
  PROJECTS_MAP_STORE,
  type JobRef,
  type PayType,
  type UserRef,
  parseCsv,
  keyOf,
  type Entry,
  buildEntries,
  type ProjectLink,
  parseProjectsMap,
  matchCostItem,
  buildCsv,
  download,
} from "./laborImportHelpers";
import { fmtHours, tally, JobIdControl, FilterCard, CheckRow, Wrap } from "./LaborImportParts";

// ---- Page ------------------------------------------------------------------

export function LaborImport({ embedded = false }: { embedded?: boolean } = {}) {
  const [fileName, setFileName] = useState("");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [parseError, setParseError] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const [selJobs, setSelJobs] = useState<Set<string>>(new Set());
  const [selWorkers, setSelWorkers] = useState<Set<string>>(new Set());
  const [jobIdMap, setJobIdMap] = useState<Record<string, string>>({});
  // Picks for customer-only rows: this session only (see setJobId).
  const [sessionPicks, setSessionPicks] = useState<Record<string, string>>({});

  // JobTread jobs for the picker (read-only). Falls back to manual entry if the
  // fetch fails (no grant, offline) or a job isn't in the open-jobs list.
  const [jtJobs, setJtJobs] = useState<JobRef[] | null>(null);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsError, setJobsError] = useState("");
  const [manualJobs, setManualJobs] = useState<Set<string>>(new Set());

  // JobTread users + the QB worker → JT user id map.
  const [jtUsers, setJtUsers] = useState<UserRef[] | null>(null);
  const [orgTypes, setOrgTypes] = useState<string[]>([]);
  const [usersError, setUsersError] = useState("");
  const [workerIdMap, setWorkerIdMap] = useState<Record<string, string>>({});
  // (worker|||job|||code) → pay-type name.
  const [typeMap, setTypeMap] = useState<Record<string, string>>({});

  // jobcode_1 → the JobTread job(s) it points at, from the exported Projects tab CSV.
  const [projectsMap, setProjectsMap] = useState<Record<string, ProjectLink>>({});
  const [projectsMeta, setProjectsMeta] = useState<{ name: string; count: number } | null>(null);
  const [projectsErr, setProjectsErr] = useState("");

  // JobTread cost items are PER-JOB: { jobId: { costCode: costItemId } }.
  // `budgets` = every budget leaf. `ttBudgets` = only the leaves whose cost type
  // is time-trackable. JobTread refuses a time entry on any other leaf ("Cannot
  // create time entry for cost item with a cost type that is not able to be time
  // tracked."), and a code like "26 20 00" often carries BOTH a Materials leaf
  // and a Labor leaf — so a time entry must resolve against ttBudgets, and
  // `budgets` is kept only to tell "code missing" from "code has no labor line".
  const [budgets, setBudgets] = useState<Record<string, Record<string, string>>>({});
  const [ttBudgets, setTtBudgets] = useState<Record<string, Record<string, string>>>({});
  const [budgetsLoading, setBudgetsLoading] = useState(false);
  const [budgetsErr, setBudgetsErr] = useState("");

  // Load remembered Job IDs + the remembered Projects map.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(JOB_ID_STORE);
      if (raw) setJobIdMap(JSON.parse(raw));
    } catch {}
    try {
      const raw = localStorage.getItem(PROJECTS_MAP_STORE);
      if (raw) {
        const saved = JSON.parse(raw);
        setProjectsMap(saved.map ?? {});
        setProjectsMeta(saved.meta ?? null);
      }
    } catch {}
    try {
      const raw = localStorage.getItem(WORKER_ID_STORE);
      if (raw) setWorkerIdMap(JSON.parse(raw));
    } catch {}
    try {
      const raw = localStorage.getItem(TYPE_STORE);
      if (raw) setTypeMap(JSON.parse(raw));
    } catch {}
  }, []);

  function setWorkerId(worker: string, id: string) {
    setWorkerIdMap((prev) => {
      const next = { ...prev, [worker]: id };
      try {
        localStorage.setItem(WORKER_ID_STORE, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  function setType(key: string, name: string) {
    setTypeMap((prev) => {
      const next = { ...prev, [key]: name };
      try {
        localStorage.setItem(TYPE_STORE, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  function setJobId(jobRaw: string, id: string) {
    // A row naming only a multi-job customer (no jobcode_2) can be a different
    // job next month. Remembering its pick filed every later month's hours on
    // that job without asking, so the pick lasts this session only.
    if (customerOnly(jobRaw)) {
      setSessionPicks((prev) => ({ ...prev, [jobRaw]: id }));
      return;
    }
    setJobIdMap((prev) => {
      const next = { ...prev, [jobRaw]: id };
      try {
        localStorage.setItem(JOB_ID_STORE, JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  // Fetch JobTread's open jobs once a file is loaded (for the picker dropdown).
  useEffect(() => {
    if (!entries || jtJobs || jobsLoading || jobsError) return;
    setJobsLoading(true);
    fetch("/api/jobs")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Failed to load jobs");
        return (j.jobs ?? []) as JobRef[];
      })
      .then(setJtJobs)
      .catch((e) => setJobsError(e instanceof Error ? e.message : "Could not load JobTread jobs"))
      .finally(() => setJobsLoading(false));
  }, [entries, jtJobs, jobsLoading, jobsError]);

  // Fetch the JobTread user roster once a file is loaded.
  useEffect(() => {
    if (!entries || jtUsers || usersError) return;
    fetch("/api/jt-users")
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Failed to load JobTread users");
        return j as { users: UserRef[]; orgTypes?: string[] };
      })
      .then((j) => {
        setJtUsers(j.users ?? []);
        setOrgTypes(j.orgTypes ?? []);
      })
      .catch((e) =>
        setUsersError(e instanceof Error ? e.message : "Could not load JobTread users"),
      );
  }, [entries, jtUsers, usersError]);

  // Auto-match a worker to a JT user ONLY on an exact name hit — the QB first
  // name ("Cedar") or full name. Anything looser would mis-key people like
  // Tyler O'Steen → "Ty O'Steen" or Thomas Hedley → "Tommy", so those are left
  // for a one-time pick instead of a guess.
  useEffect(() => {
    if (!jtUsers || !entries) return;
    setWorkerIdMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const e of entries) {
        if (!e.worker || (next[e.worker] ?? "").trim()) continue;
        const hit = jtUsers.find(
          (u) => keyOf(u.name) === keyOf(e.fname) || keyOf(u.name) === keyOf(e.worker),
        );
        if (hit) {
          next[e.worker] = hit.id;
          changed = true;
        }
      }
      if (changed) {
        try {
          localStorage.setItem(WORKER_ID_STORE, JSON.stringify(next));
        } catch {}
      }
      return changed ? next : prev;
    });
  }, [jtUsers, entries]);

  const userIdFor = (worker: string) => (workerIdMap[worker] ?? "").trim();
  const jtUserFor = (worker: string) => {
    const id = userIdFor(worker);
    return id ? (jtUsers?.find((u) => u.id === id) ?? null) : null;
  };
  const userNameFor = (worker: string) => jtUserFor(worker)?.name ?? "";

  /**
   * The pay types this worker may use. Their OWN set when the grant can read it
   * (each member has different types, at different rates); otherwise every type
   * on the org, since we can't tell which are theirs.
   */
  const typeOptionsFor = (worker: string): PayType[] => {
    const u = jtUserFor(worker);
    if (u?.types) return u.types;
    return orgTypes.map((name) => ({ name }));
  };

  /**
   * A row's `type`. Chosen per (worker × job × cost code) — types are job-scoped,
   * vary by person, and one job can pay field, PM and office time at different
   * rates, so nothing is assumed. Auto-filled only when the worker has exactly
   * one option (then there's nothing to choose).
   */
  const typeFor = (e: Pick<Entry, "worker" | "jobRaw" | "serviceItem">) => {
    const picked = (typeMap[typeKey(e.worker, e.jobRaw, e.serviceItem)] ?? "").trim();
    if (picked) return picked;
    const opts = typeOptionsFor(e.worker);
    return opts.length === 1 ? opts[0].name : "";
  };

  const setManual = (job: string, on: boolean) =>
    setManualJobs((prev) => {
      const next = new Set(prev);
      on ? next.add(job) : next.delete(job);
      return next;
    });

  async function loadFile(file: File) {
    setParseError("");
    try {
      const text = await file.text();
      const rows = parseCsv(text);
      const es = buildEntries(rows);
      if (es.length === 0) {
        setParseError("No data rows found. Is this the QuickBooks Time labor CSV?");
        return;
      }
      setFileName(file.name);
      setEntries(es);
      // Default filters: every worker; every job EXCEPT internal "Ascent" overhead
      // (tested on jobcode_1, since the key is now "Customer — Job").
      const internal = new Set(es.filter((e) => INTERNAL_JOB.test(e.job1)).map((e) => e.jobRaw));
      const jobs = new Set(es.map((e) => e.jobRaw).filter(Boolean));
      setSelJobs(new Set([...jobs].filter((j) => !internal.has(j))));
      setSelWorkers(new Set(es.map((e) => e.worker).filter(Boolean)));
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Could not read the file.");
    }
  }

  async function loadProjectsFile(file: File) {
    setProjectsErr("");
    try {
      const map = parseProjectsMap(await file.text());
      const meta = { name: file.name, count: Object.keys(map).length };
      setProjectsMap(map);
      setProjectsMeta(meta);
      try {
        localStorage.setItem(PROJECTS_MAP_STORE, JSON.stringify({ map, meta }));
      } catch {}
    } catch (e) {
      setProjectsErr(e instanceof Error ? e.message : "Couldn't read that mapping CSV.");
    }
  }

  // Composite job key → its parts (customer, job).
  const jobInfo = useMemo(() => {
    const m = new Map<string, { job1: string; job2: string }>();
    for (const e of entries ?? []) {
      if (!m.has(e.jobRaw)) m.set(e.jobRaw, { job1: e.job1, job2: e.job2 });
    }
    return m;
  }, [entries]);

  // Internal "Ascent" overhead jobs (unchecked by default).
  const internalJobs = useMemo(
    () => new Set((entries ?? []).filter((e) => INTERNAL_JOB.test(e.job1)).map((e) => e.jobRaw)),
    [entries],
  );

  // The Projects rows this job could point at: an exact "Customer — Job" hit if
  // the tab ever gets per-job jobcode_1 values, else the customer's row(s).
  // When QuickBooks names the job (jobcode_2), only the customer's rows for
  // THAT job count. One row for another job — a job not in the tab yet, or a
  // map cached before it existed — is not this job, so it never auto-fills.
  const projectsLink = (jobRaw: string): ProjectLink | undefined => {
    const direct = projectsMap[keyOf(jobRaw)];
    if (direct) return direct;
    const info = jobInfo.get(jobRaw);
    const link = info ? projectsMap[keyOf(info.job1)] : undefined;
    if (!link || !info?.job2) return link;
    const want = keyOf(info.job2);
    const keep = link.ids.map((_, i) => i).filter((i) => keyOf(link.labels[i]) === want);
    if (keep.length) return { ids: keep.map((i) => link.ids[i]), labels: keep.map((i) => link.labels[i]) };
    return link.ids.length > 1 ? link : undefined;
  };

  // A row with no jobcode_2 whose customer owns more than one job.
  const customerOnly = (jobRaw: string) =>
    !jobInfo.get(jobRaw)?.job2 && (projectsLink(jobRaw)?.ids.length ?? 0) > 1;
  // A row's own pick: remembered on the device, except a customer-only row's.
  const pickFor = (jobRaw: string) =>
    ((customerOnly(jobRaw) ? sessionPicks[jobRaw] : jobIdMap[jobRaw]) ?? "").trim();

  /**
   * Auto-fill ONLY when the link is unambiguous — exactly one JobTread job.
   *
   * The Projects tab is customer-level, so a customer with several JT jobs (Moon
   * Spring Farm → Pole Barn + Main House; Velorum → 3 jobs) resolves to multiple
   * ids. Picking one would silently put the hours on the wrong job's budget, so
   * we resolve to nothing and make you choose once instead.
   */
  const projectsId = (jobRaw: string) => {
    const link = projectsLink(jobRaw);
    return link && link.ids.length === 1 ? link.ids[0] : "";
  };

  // Non-null when the customer maps to >1 JT job and you haven't picked yet.
  const ambiguousLink = (jobRaw: string): ProjectLink | null => {
    if (pickFor(jobRaw)) return null; // already picked
    const link = projectsLink(jobRaw);
    return link && link.ids.length > 1 ? link : null;
  };

  const effectiveId = (jobRaw: string) => pickFor(jobRaw) || projectsId(jobRaw);
  const idSource = (jobRaw: string): "manual" | "projects" | "" =>
    pickFor(jobRaw) ? "manual" : projectsId(jobRaw) ? "projects" : "";

  // A row's JT Cost Item ID: its CSI looked up in ITS OWN job's TIME-TRACKABLE
  // budget leaves. Never the plain budget — see the ttBudgets note above.
  const costItemIdFor = (e: Entry) => {
    const jid = effectiveId(e.jobRaw);
    if (!jid) return "";
    const byCode = ttBudgets[jid];
    return byCode ? matchCostItem(byCode, e.serviceItem) : "";
  };

  // The code IS in the job's budget, but every leaf under it is a non-time-
  // trackable cost type (Materials / Subcontractor / Other). This is the row that
  // makes JobTread reject the import mid-run; the fix is in the job's budget.
  const notTimeTrackable = (e: Entry) => {
    const jid = effectiveId(e.jobRaw);
    if (!jid || costItemIdFor(e)) return false;
    const byCode = budgets[jid];
    return !!byCode && !!matchCostItem(byCode, e.serviceItem);
  };

  // The JT Job IDs we need budgets for (the selected, mapped jobs).
  const neededJobIds = useMemo(() => {
    const s = new Set<string>();
    for (const j of selJobs) {
      const id = effectiveId(j);
      if (id) s.add(id);
    }
    return [...s].sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selJobs, jobIdMap, sessionPicks, projectsMap, jobInfo]);

  // Fetch each job's cost-code → costItemId map. Jobs that fail are recorded as
  // {} so we mark them attempted and don't spin re-fetching them.
  useEffect(() => {
    const missing = neededJobIds.filter((id) => !(id in budgets));
    if (missing.length === 0) return;
    setBudgetsLoading(true);
    setBudgetsErr("");
    fetch(`/api/job-budget?jobIds=${encodeURIComponent(missing.join(","))}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Failed to load job budgets");
        return j as {
          budgets: Record<string, Record<string, string>>;
          timeTrackable?: Record<string, Record<string, string>>;
          errors?: Record<string, string>;
        };
      })
      .then((j) => {
        const merged: Record<string, Record<string, string>> = { ...j.budgets };
        const mergedTt: Record<string, Record<string, string>> = { ...(j.timeTrackable ?? {}) };
        for (const id of Object.keys(j.errors ?? {})) merged[id] = {}; // attempted
        for (const id of Object.keys(merged)) mergedTt[id] ??= {};
        setBudgets((prev) => ({ ...prev, ...merged }));
        setTtBudgets((prev) => ({ ...prev, ...mergedTt }));
        const firstErr = Object.values(j.errors ?? {})[0];
        if (firstErr) setBudgetsErr(firstErr);
      })
      .catch((e) => {
        setBudgetsErr(e instanceof Error ? e.message : "Could not load job budgets");
        const blank = (prev: Record<string, Record<string, string>>) => {
          const next = { ...prev };
          for (const id of missing) if (!(id in next)) next[id] = {};
          return next;
        };
        setBudgets(blank);
        setTtBudgets(blank);
      })
      .finally(() => setBudgetsLoading(false));
  }, [neededJobIds, budgets]);

  // Distinct jobs / workers (with counts) for the filter lists.
  const jobList = useMemo(() => tally(entries, (e) => e.jobRaw), [entries]);
  const workerList = useMemo(() => tally(entries, (e) => e.worker), [entries]);

  // Rows passing the filters and valid enough to emit (given a Job ID).
  const selected = useMemo(
    () =>
      (entries ?? []).filter(
        (e) => !e.invalidReason && selJobs.has(e.jobRaw) && selWorkers.has(e.worker),
      ),
    [entries, selJobs, selWorkers],
  );

  // Export-ready: the row resolves to a JT user, a JT job, a cost item in that
  // job's budget, AND a pay type. JobTread requires all four.
  const ready = useMemo(
    () =>
      selected.filter(
        (e) => userIdFor(e.worker) && effectiveId(e.jobRaw) && costItemIdFor(e) && typeFor(e),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, jobIdMap, sessionPicks, projectsMap, jobInfo, budgets, ttBudgets, workerIdMap, typeMap, jtUsers, orgTypes],
  );

  // (worker × job × cost code) combinations in play, each with its time entries,
  // sorted worker → job → code so the Pay type list reads as a nested outline.
  const typeCombos = useMemo(() => {
    const m = new Map<string, { key: string; worker: string; jobRaw: string; code: string; entries: Entry[] }>();
    for (const e of selected) {
      const key = typeKey(e.worker, e.jobRaw, e.serviceItem);
      const c = m.get(key) ?? { key, worker: e.worker, jobRaw: e.jobRaw, code: e.serviceItem, entries: [] };
      c.entries.push(e);
      m.set(key, c);
    }
    return [...m.values()].sort(
      (a, b) =>
        a.worker.localeCompare(b.worker) ||
        a.jobRaw.localeCompare(b.jobRaw) ||
        a.code.localeCompare(b.code),
    );
  }, [selected]);

  const typesNeeded = useMemo(
    () => typeCombos.filter((c) => !typeFor({ worker: c.worker, jobRaw: c.jobRaw, serviceItem: c.code })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [typeCombos, typeMap, workerIdMap, jtUsers, orgTypes],
  );

  // Mapped to a job, but the CSI has no time-trackable cost item in that job's
  // budget — either the code is absent entirely, or every leaf under it is a
  // non-time-trackable cost type. The two need different fixes, so split them.
  const held = useMemo(
    () => selected.filter((e) => effectiveId(e.jobRaw) && !costItemIdFor(e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, jobIdMap, sessionPicks, projectsMap, jobInfo, budgets, ttBudgets],
  );
  const wrongCostType = useMemo(
    () => held.filter(notTimeTrackable),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, budgets, ttBudgets],
  );
  const noCostItem = useMemo(
    () => held.filter((e) => !notTimeTrackable(e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, budgets, ttBudgets],
  );

  // Distinct workers in the file, and those still missing a JT user.
  const workersNeedingId = useMemo(
    () =>
      [...new Set(selected.map((e) => e.worker).filter(Boolean))]
        .filter((w) => !(workerIdMap[w] ?? "").trim())
        .sort(),
    [selected, workerIdMap],
  );

  // Jobs currently in the filter that still have no JT Job ID.
  const jobsNeedingId = useMemo(
    () => [...selJobs].filter((j) => !effectiveId(j)).sort(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selJobs, jobIdMap, sessionPicks, projectsMap, jobInfo],
  );

  const dropped = useMemo(
    () => (entries ?? []).filter((e) => e.invalidReason),
    [entries],
  );

  const toggle = (set: Set<string>, key: string, setter: (s: Set<string>) => void) => {
    const next = new Set(set);
    next.has(key) ? next.delete(key) : next.add(key);
    setter(next);
  };

  function doDownload() {
    if (ready.length === 0) return;
    const base = fileName.replace(/\.[^.]+$/, "") || "labor";
    download(
      `${base} - JT import.csv`,
      buildCsv(ready, (e) => ({
        userId: userIdFor(e.worker),
        userName: userNameFor(e.worker),
        jobId: effectiveId(e.jobRaw),
        costItemId: costItemIdFor(e),
        type: typeFor(e),
      })),
    );
  }

  return (
    <Wrap embedded={embedded}>
      <PageHeader
        title="Labor Import"
        titleSlot={embedded ? <span className="sr-only">Labor import</span> : undefined}
        description={embedded ? undefined : "Turn the monthly QuickBooks labor report into a JobTread time-entry import CSV. The file is processed in your browser only."}
      />

      {/* The other direction: JobTread's month of hours, filed in Drive. */}
      <LaborReportCard />

      {parseError && (
        <Banner tone="error" className="mb-4">
          {parseError}
        </Banner>
      )}

      {!entries && (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) loadFile(f);
          }}
          className={
            "flex cursor-pointer flex-col items-center justify-center rounded-sheet border-2 border-dashed px-6 py-16 text-center transition " +
            (dragOver
              ? "border-accent bg-accent/5"
              : "border-neutral-300 hover:border-accent dark:border-neutral-700")
          }
        >
          <span className="text-sm font-medium">Drop the labor CSV here</span>
          <span className="mt-1 text-xs text-neutral-500">
            or click to choose — export the QBO report as CSV first (File → Download → CSV)
          </span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
            }}
          />
        </label>
      )}

      {entries && (
        <>
          {/* Summary + download */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
            <div className="text-sm">
              <div className="font-medium">{fileName}</div>
              <div className="text-xs text-neutral-500">
                {ready.length} ready · {selected.length - ready.length} held back (needs a user, job,
                or cost item) · {dropped.length} dropped · {entries.length} total
                {budgetsLoading && " · loading job budgets…"}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                onClick={() => {
                  setEntries(null);
                  setFileName("");
                }}
              >
                Load another
              </Button>
              <Button onClick={doDownload} disabled={ready.length === 0}>
                Download CSV ({ready.length})
              </Button>
            </div>
          </div>

          {/* Filters */}
          <div className="mb-5 grid gap-4 sm:grid-cols-2">
            <FilterCard title="Jobs (client jobs only by default)">
              {jobList.map(([job, n]) => (
                <CheckRow
                  key={job || "(blank)"}
                  checked={selJobs.has(job)}
                  onChange={() => toggle(selJobs, job, setSelJobs)}
                  label={job || "(blank)"}
                  count={n}
                  muted={internalJobs.has(job)}
                />
              ))}
            </FilterCard>
            <FilterCard title="Workers">
              {workerList.map(([w, n]) => (
                <CheckRow
                  key={w || "(blank)"}
                  checked={selWorkers.has(w)}
                  onChange={() => toggle(selWorkers, w, setSelWorkers)}
                  label={w || "(blank)"}
                  count={n}
                />
              ))}
            </FilterCard>
          </div>

          {/* Worker → JobTread user */}
          <div className="mb-5 rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
            <div className="mb-2 text-sm font-semibold">
              JobTread users
              {workersNeedingId.length > 0 && (
                <span className="ml-2 font-normal text-warn">
                  {workersNeedingId.length} unmapped — those rows are held back
                </span>
              )}
            </div>
            <p className="mb-3 text-xs text-neutral-500">
              JobTread matches a worker on its own display name — usually a first name
              (&quot;Cedar&quot;), but not always (&quot;Ty O&apos;Steen&quot;). So we send the{" "}
              <b>User ID</b> read from JobTread rather than guessing a name. Exact name matches
              auto-fill; anyone else (Tyler → Ty, Thomas → Tommy) you pick once.
              {usersError && (
                <span className="block text-warn">
                  Couldn&apos;t load JobTread users ({usersError}).
                </span>
              )}
            </p>
            <div className="space-y-2">
              {[...new Set(selected.map((e) => e.worker).filter(Boolean))].sort().map((w) => (
                <div key={w} className="flex items-center gap-2">
                  <span className="w-48 shrink-0 truncate text-sm" title={w}>
                    {w}
                  </span>
                  {/* Raw select: compact inline row (px-2 py-1), Select would grow it. */}
                  <select
                    value={workerIdMap[w] ?? ""}
                    onChange={(e) => setWorkerId(w, e.target.value)}
                    className="flex-1 rounded-inner border border-neutral-300 bg-white px-2 py-1 text-sm transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 dark:border-neutral-600 dark:bg-ink"
                  >
                    <option value="">— pick JobTread user —</option>
                    {(jtUsers ?? []).map((u) => (
                      <option key={u.id} value={u.id}>
                        {(u.isInternal ? "★ " : "") + u.name}
                      </option>
                    ))}
                  </select>
                  <span
                    className={
                      "w-24 shrink-0 whitespace-nowrap text-right text-xs " +
                      (userIdFor(w) ? "text-accent dark:text-accent-soft" : "text-amber-500")
                    }
                  >
                    {userIdFor(w) ? `✓ ${userNameFor(w)}` : "unmapped"}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Job ID mapping — only for jobs currently selected */}
          {[...selJobs].length > 0 && (
            <div className="mb-5 rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  JobTread Job IDs
                  {jobsNeedingId.length > 0 && (
                    <span className="ml-2 font-normal text-warn">
                      {jobsNeedingId.length} unmapped — those rows are held back
                    </span>
                  )}
                </div>
                <label className="cursor-pointer whitespace-nowrap text-xs font-semibold text-accent dark:text-accent-soft">
                  {projectsMeta ? "Replace Projects map" : "Load Projects map (CSV)"}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) loadProjectsFile(f);
                    }}
                  />
                </label>
              </div>
              <p className="mb-3 text-xs text-neutral-500">
                JobTread rejects QB job names, so we emit the Job ID. IDs auto-fill from the Project
                Database <b>Projects</b> tab (<code>jobcode_1</code> → <code>JobTread Job ID</code>) —
                export that tab as CSV and load it.{" "}
                {projectsMeta ? (
                  <span className="text-accent dark:text-accent-soft">
                    {projectsMeta.count} links loaded from {projectsMeta.name}.
                  </span>
                ) : (
                  <span className="text-warn">None loaded yet.</span>
                )}{" "}
                That tab is <b>customer-level</b>, so a customer with several JobTread jobs (Moon
                Spring Farm → Pole Barn + Main House; Velorum → 3 jobs) resolves to more than one
                job. Those are <b>never auto-filled</b> — they say <b>pick a job</b> and list the
                candidates, so you choose once instead of us silently stamping the wrong job&apos;s
                budget. The dropdown floats that customer&apos;s jobs (★) to the top. Picks are
                remembered on this device.
                {projectsErr && (
                  <span className="block text-danger">{projectsErr}</span>
                )}
              </p>
              <div className="space-y-2">
                {[...selJobs].sort().map((job) => {
                  const src = idSource(job);
                  const amb = ambiguousLink(job);
                  return (
                    <div key={job} className="flex items-center gap-2">
                      <span className="w-48 shrink-0 truncate text-sm" title={job}>
                        {job || "(blank)"}
                        {amb && (
                          <span
                            className="block truncate text-xs text-warn"
                            title={amb.labels.join(" · ")}
                          >
                            {amb.ids.length} JT jobs: {amb.labels.join(" · ")}
                          </span>
                        )}
                      </span>
                      <JobIdControl
                        job={job}
                        customer={jobInfo.get(job)?.job1 ?? ""}
                        jtJobs={jtJobs}
                        value={effectiveId(job)}
                        manual={manualJobs.has(job)}
                        onSet={(v) => setJobId(job, v)}
                        onManual={(on) => setManual(job, on)}
                      />
                      <span
                        className={
                          "w-24 shrink-0 whitespace-nowrap text-right text-xs " +
                          (src ? "text-accent dark:text-accent-soft" : "text-amber-500")
                        }
                      >
                        {src === "projects"
                          ? "✓ Projects"
                          : src === "manual"
                            ? "✓ manual"
                            : amb
                              ? "pick a job"
                              : "unmapped"}
                      </span>
                    </div>
                  );
                })}
              </div>
              {(jobsLoading || jobsError) && (
                <p className="mt-2 text-xs text-neutral-500">
                  {jobsLoading && "Loading JobTread jobs for the picker…"}
                  {jobsError && (
                    <span className="text-warn">
                      JobTread job picker unavailable ({jobsError}) — type IDs or load the Projects map.
                    </span>
                  )}
                </p>
              )}
            </div>
          )}

          {/* Pay type — per worker × job × cost code, each with its time entries */}
          {typeCombos.length > 0 && (
            <div className="mb-5 rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
              <div className="mb-2 text-sm font-semibold">
                Pay type
                {typesNeeded.length > 0 && (
                  <span className="ml-2 font-normal text-warn">
                    {typesNeeded.length} unset — those rows are held back
                  </span>
                )}
              </div>
              <p className="mb-3 text-xs text-neutral-500">
                JobTread requires a <code>Type</code> on every time entry, and it&apos;s a{" "}
                <b>pay rate</b>: each person has their own set, and one job can pay field, PM and
                office work at different rates. So the pick is per worker × job ×{" "}
                <b>cost code</b> — one row per combination, with its time entries underneath.
                Auto-set only when someone has a single option. Remembered on this device.
                {jtUsers && !jtUsers.some((u) => u.types) && (
                  <span className="block text-warn">
                    Showing all {orgTypes.length} org pay types — the JT grant can&apos;t read each
                    member&apos;s own set (needs the <code>createTimeEntryForMembership</code> action),
                    so pick carefully.
                  </span>
                )}
              </p>
              <div>
                {typeCombos.map((c, i) => {
                  const prev = typeCombos[i - 1];
                  const newWorker = c.worker !== prev?.worker;
                  const newJob = newWorker || c.jobRaw !== prev?.jobRaw;
                  const opts = typeOptionsFor(c.worker);
                  const cur = typeFor({ worker: c.worker, jobRaw: c.jobRaw, serviceItem: c.code });
                  const mapped = !!userIdFor(c.worker);
                  const hours = c.entries.reduce((s, e) => s + e.hours, 0);
                  return (
                    <div key={c.key}>
                      {newWorker && (
                        <div
                          className={
                            "text-sm font-semibold" + (i > 0 ? " mt-4 border-t border-line-soft pt-3" : "")
                          }
                        >
                          {c.worker}
                        </div>
                      )}
                      {newJob && (
                        <div className="mt-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                          {c.jobRaw || "(no job)"}
                        </div>
                      )}
                      <div className="mt-1 flex items-center gap-2 pl-3">
                        <span className="w-44 shrink-0 truncate text-sm" title={c.code}>
                          {c.code}
                        </span>
                        {/* Raw select: compact inline row (px-2 py-1), Select would grow it. */}
                        <select
                          value={typeMap[c.key] ?? cur ?? ""}
                          onChange={(e) => setType(c.key, e.target.value)}
                          className="min-w-0 flex-1 rounded-inner border border-neutral-300 bg-white px-2 py-1 text-sm transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 dark:border-neutral-600 dark:bg-ink"
                        >
                          <option value="">
                            {mapped ? "— pick a pay type —" : "— map this worker first —"}
                          </option>
                          {opts.map((t) => (
                            <option key={t.name} value={t.name}>
                              {t.name +
                                (typeof t.hourlyRate === "number" ? ` ($${t.hourlyRate}/hr)` : "")}
                            </option>
                          ))}
                        </select>
                        <span
                          className={
                            "w-16 shrink-0 whitespace-nowrap text-right text-xs " +
                            (cur ? "text-accent dark:text-accent-soft" : "text-amber-500")
                          }
                        >
                          {cur ? "✓ set" : "unset"}
                        </span>
                      </div>
                      <details className="pl-3 text-xs text-neutral-500">
                        <summary className="cursor-pointer py-1">
                          {c.entries.length} {c.entries.length === 1 ? "entry" : "entries"} ·{" "}
                          {fmtHours(hours)} h
                        </summary>
                        <ul className="mb-1 space-y-0.5 pl-3">
                          {c.entries.map((e) => (
                            <li key={e.idx}>
                              {e.start.slice(0, 10)} · {fmtHours(e.hours)} h
                              {e.notes && ` · ${e.notes}`}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* The code exists on the job, but only on non-time-trackable leaves.
              This is the one JobTread rejects MID-IMPORT, so it gets a loud
              Banner, not a collapsed <details>. */}
          {wrongCostType.length > 0 && (
            <Banner tone="warning" className="mb-5">
              <div className="font-medium">
                {wrongCostType.length} row{wrongCostType.length === 1 ? "" : "s"} held back — that
                cost code has no time-trackable line on the job
              </div>
              <p className="mt-1 text-xs">
                JobTread only accepts a time entry on a cost item whose cost type is time-trackable
                (Labor). These codes are on the job&apos;s budget, but every line under them is
                Materials / Subcontractor / Other, so importing them fails with{" "}
                <em>&ldquo;Cannot create time entry for cost item with a cost type that is not able
                to be time tracked.&rdquo;</em>{" "}
                Add a Labor line under the code in that job&apos;s budget, then reload this page.
              </p>
              <ul className="mt-2 space-y-1 text-xs">
                {[
                  ...new Set(
                    wrongCostType.map((e) => `${e.serviceItem || "(blank)"} @ ${e.jobRaw}`),
                  ),
                ]
                  .slice(0, 50)
                  .map((t) => (
                    <li key={t}>{t}</li>
                  ))}
              </ul>
            </Banner>
          )}

          {/* CSI codes that aren't a cost item in that job's JobTread budget */}
          {noCostItem.length > 0 && (
            <details className="mb-5 rounded-card border border-line bg-white p-3 text-sm dark:bg-ink-raised">
              <summary className="cursor-pointer font-medium text-neutral-600 dark:text-neutral-300">
                {noCostItem.length} row{noCostItem.length === 1 ? "" : "s"} held back — cost code not
                in that job&apos;s JobTread budget
              </summary>
              <p className="mt-2 text-xs text-neutral-500">
                JobTread requires a cost item on every time entry, and cost items are per-job. Add
                the code to that job&apos;s budget in JobTread (then reload this page), or fix the
                service item in the labor report.
              </p>
              <ul className="mt-2 space-y-1 text-xs text-neutral-500">
                {[
                  ...new Set(noCostItem.map((e) => `${e.serviceItem || "(blank)"} @ ${e.jobRaw}`)),
                ]
                  .slice(0, 50)
                  .map((s) => (
                    <li key={s}>
                      <span className="text-warn">{s}</span>
                    </li>
                  ))}
              </ul>
              {budgetsErr && (
                <p className="mt-2 text-xs text-danger">{budgetsErr}</p>
              )}
            </details>
          )}

          {/* Dropped rows */}
          {dropped.length > 0 && (
            <details className="mb-5 rounded-card border border-line bg-white p-3 text-sm dark:bg-ink-raised">
              <summary className="cursor-pointer font-medium text-neutral-600 dark:text-neutral-300">
                {dropped.length} row{dropped.length === 1 ? "" : "s"} dropped (can&apos;t be imported)
              </summary>
              <ul className="mt-2 space-y-1 text-xs text-neutral-500">
                {dropped.slice(0, 50).map((e) => (
                  <li key={e.idx}>
                    {e.worker} · {e.jobRaw || "(no job)"} · {e.notes.slice(0, 40)} —{" "}
                    <span className="text-warn">{e.invalidReason}</span>
                  </li>
                ))}
                {dropped.length > 50 && <li>… and {dropped.length - 50} more</li>}
              </ul>
            </details>
          )}

          {/* Preview */}
          <div className="overflow-x-auto rounded-card border border-line bg-white dark:bg-ink-raised">
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  {/* JobTread's own column names, so not upper-cased. */}
                  {JT_HEADERS.map((h) => (
                    <th
                      key={h}
                      className="whitespace-nowrap border-b border-line px-2 py-2 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ready.slice(0, 100).map((e) => (
                  <tr key={e.idx} className="border-t border-line-soft">
                    <td className="px-2 py-1 whitespace-nowrap font-mono">{userIdFor(e.worker)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{userNameFor(e.worker)}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{e.start}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{e.end}</td>
                    <td className="px-2 py-1 whitespace-nowrap font-mono">{effectiveId(e.jobRaw)}</td>
                    <td className="px-2 py-1 whitespace-nowrap font-mono">
                      {costItemIdFor(e)}
                      <span className="ml-1 font-sans text-neutral-400">{e.serviceItem}</span>
                    </td>
                    <td className="max-w-[16rem] truncate px-2 py-1" title={e.notes}>
                      {e.notes}
                    </td>
                    <td className="px-2 py-1 whitespace-nowrap">{typeFor(e)}</td>
                    <td className="px-2 py-1">{e.approved}</td>
                  </tr>
                ))}
                {ready.length === 0 && (
                  <tr>
                    <td
                      colSpan={JT_HEADERS.length}
                      className="px-2 py-6 text-center text-neutral-500"
                    >
                      Nothing ready yet — check a job/worker above and give each selected job a JT
                      Job ID.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {ready.length > 100 && (
            <p className="mt-2 text-xs text-neutral-500">
              Showing first 100 of {ready.length} — the download includes all.
            </p>
          )}
        </>
      )}
    </Wrap>
  );
}
