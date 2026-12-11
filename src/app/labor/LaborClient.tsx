"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Dialog } from "@/components/Dialog";
import { JobPicker, jobLabel, type JobRef } from "@/components/JobPicker";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  EmptyState,
  QuietInput,
  Loading,
  MetaLine,
  PageHeader,
  Segmented,
  Toggle,
  tableCls,
} from "@/components/ui";
import { toast } from "@/components/Toast";
import { money } from "@/lib/money";
import { orgParts, prettyClock } from "@/lib/orgTime";
import { setUrlParam } from "@/lib/urlParam";
import {
  PERIOD_KINDS,
  isIsoDay,
  periodLabel,
  periodOf,
  stepAnchor,
  type PeriodKind,
} from "@/lib/laborPeriod";
import { WeekCalendar } from "@/app/employee-time/WeekCalendar";
import type { Entry as WeekEntry, User } from "@/app/employee-time/WeekCompare";
import type { CostCodeDefault, PayTypeRule } from "@/lib/payTypeMatch";
import { AddTimeCard } from "@/app/trackingsheet/AddTimeCard";
import { laborOptions, type TimeEntryRow } from "@/app/trackingsheet/TimeCodingCard";
import { TimeFilterRow, TimeGroupSwitch, TimeRecodeCard, useTimeFilters } from "@/components/TimeEntryList";
import { LaborImport } from "@/app/labor-import/LaborImport";
import { TimeEntriesEmailButton } from "@/app/employee-time/TimeEntriesEmailButton";
import { EntryPanel, type EntryPatch } from "./EntryPanel";
import { CalendarEntryPanel } from "./CalendarEntryPanel";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import { rateChanges, type CodeRate, type RateChange } from "@/lib/laborRateMatch";
import { RateEntryFix, RateSummary } from "./RateCheckPanel";
import { downloadLaborRatesMap } from "@/app/labor-rates/mapCsvDownload";

/** What Check pay rates reads once per press. */
interface RateCheckData {
  rates: CodeRate[];
  members: { userId: string; membershipId: string; name: string; types: { name: string; hourlyRate: number }[]; ratesReadable?: boolean }[];
  rules: PayTypeRule[];
}
import { hoursLabel } from "@/app/trackingsheet/boardMath";

/**
 * THE LABOR PAGE — the weekly, half-month and monthly labor review on one
 * screen: every job's time entries for the period, grouped job → employee →
 * cost code, with each entry's pay type, rate and note in line.
 *
 * Reads /api/labor (the org-wide month read, cut to the period). Every write
 * reuses a route Tracking Sheets already uses: an edit or an approval is
 * POST /api/time-entry, a new entry is POST /api/time-entry/create (through
 * the board's own AddTimeCard). Those write immediately, so nothing is staged
 * here and nothing needs a Save. The budget columns read /api/jobs/cost-detail.
 */

interface Entry {
  id: string;
  date: string;
  employee: string;
  userId: string;
  startedAt: string | null;
  endedAt: string | null;
  hours: number;
  cost: number;
  hourlyRate: number;
  type: string;
  code: string;
  codeName: string;
  costItemId: string | null;
  notes: string;
  isApproved: boolean;
  jobId: string;
  jobName: string;
}

interface BudgetLeaf {
  id: string;
  number: string;
  name: string;
  detail?: string;
  costType?: string;
  cost?: number;
}

interface CostCode {
  number: string;
  name: string;
  labor: number;
  laborHours: number;
  split: { labor: number };
}
interface CostDetail {
  divisions: { codes: CostCode[] }[];
}

const KIND_LABEL: Record<PeriodKind, string> = { day: "Day", week: "Week", half: "Half month", month: "Month" };

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });

function spanLabel(e: Entry): string {
  const s = orgParts(e.startedAt).time;
  const t = orgParts(e.endedAt).time;
  if (!s) return "";
  return t ? `${prettyClock(s)} – ${prettyClock(t)}` : `${prettyClock(s)} – running`;
}

const sum = (xs: Entry[], k: "hours" | "cost") => xs.reduce((a, e) => a + (e[k] || 0), 0);

/** Group by a key, keeping first-seen order. */
function groupBy<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return [...m.entries()];
}

function todayOrg(): string {
  return orgParts(new Date().toISOString()).date;
}

interface ClosedPeriod {
  ym: string;
  half: string;
  at: string;
  by: string;
  draftUrl: string;
}

/** Approve one entry (POST /api/time-entry). Returns the error, or "" when saved. */
async function saveApproval(id: string): Promise<string> {
  const r = await fetch("/api/time-entry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, isApproved: true }),
  });
  const b = await r.json();
  return b.error || (b.previewed ? b.message || "Not saved" : "");
}

/** What the calendar view needs (the Time page's Split View inputs); null = not offered. */
export interface LaborCalendarData {
  users: User[];
  appUserIds: string[];
  myId: string;
  jobs: JobRef[];
  orgTypes: string[];
  payRules: PayTypeRule[];
  codeDefaults: CostCodeDefault[];
}

export function LaborClient({ calendar = null }: { calendar?: LaborCalendarData | null } = {}) {
  const [view, setView] = useState<"list" | "calendar">("list");
  const params = useSearchParams();

  const [kind, setKind] = useState<PeriodKind>(() => {
    const k = params.get("period") as PeriodKind | null;
    if (k && PERIOD_KINDS.includes(k)) return k;
    return "month";
  });
  const [anchor, setAnchor] = useState(() => {
    const d = params.get("date");
    if (isIsoDay(d)) return d;
    const ym = params.get("ym");
    if (ym && isIsoDay(`${ym}-01`)) return `${ym}-01`;
    return todayOrg();
  });
  const [jobId, setJobId] = useState(params.get("jobId") ?? "");
  const [pickedJob, setPickedJob] = useState<JobRef | null>(null);
  const [showBudget, setShowBudget] = useState(false);

  const { from, to } = periodOf(kind, anchor);

  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [writes, setWrites] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  // The period and job live in the address bar, so a reload or a shared link
  // opens the same review. The anchor is stored as the period's first day.
  useEffect(() => {
    setUrlParam("period", kind);
    setUrlParam("date", from);
    setUrlParam("ym", "");
    setUrlParam("jobId", jobId);
  }, [kind, from, jobId]);

  useEffect(() => {
    let alive = true;
    setError("");
    fetch(`/api/labor?from=${from}&to=${to}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => {
        if (!alive) return;
        if (b.error) {
          setError(b.error);
          setEntries([]);
        } else {
          setEntries(b.entries as Entry[]);
          setWrites(Boolean(b.writesEnabled));
        }
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Failed to load"));
    return () => {
      alive = false;
    };
  }, [from, to, reloadKey]);

  /* ---- per-job budget leaves (the legal codes for an edit or a new entry) ---- */
  const [leaves, setLeaves] = useState<Record<string, BudgetLeaf[]>>({});
  const loadLeaves = useCallback(
    (id: string) => {
      if (!id || leaves[id]) return;
      fetch(`/api/time-entry?jobId=${encodeURIComponent(id)}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((b) => setLeaves((m) => ({ ...m, [id]: (b.budget ?? []) as BudgetLeaf[] })))
        .catch(() => setLeaves((m) => ({ ...m, [id]: [] })));
    },
    [leaves],
  );

  /* ---- labor budget per job, read only when the budget columns are on ---- */
  const [budgets, setBudgets] = useState<Record<string, Map<string, CostCode> | "error">>({});

  const shown = useMemo(
    () => (entries ?? []).filter((e) => !jobId || e.jobId === jobId),
    [entries, jobId],
  );

  // Check pay rates: pressing it reads the map, the employees' pay types and
  // the office's pay-type rules; the flagged entries (`changes`) follow from
  // them, so a fix or an accepted entry drops off the list at once.
  const [check, setCheck] = useState<RateCheckData | null>(null);
  // Every cost code the period's time uses (numbers are org-wide), for the wrong-code check.
  const codesInUse = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of entries ?? []) if (e.code && e.codeName) m.set(e.code, e.codeName);
    return [...m].map(([number, name]) => ({ number, name }));
  }, [entries]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  useEffect(() => {
    setCheck(null);
    setSkipped(new Set());
  }, [from, kind]);
  const changes = useMemo(() => {
    if (!check) return null;
    const m = rateChanges(shown, check.rates, check.members, check.rules, codesInUse);
    for (const id of skipped) m.delete(id);
    return m;
  }, [check, shown, skipped, codesInUse]);

  // The Tracking Sheet's own filters and Group switch. Job (the page's
  // original job → employee → code layout) stays the default.
  const filters = useTimeFilters(shown, { resetKey: `${jobId}|${from}`, defaultGroupBy: "job" });
  const byJob = filters.groupBy === "job";

  const jobs = useMemo(() => {
    const inCard = (a: Entry, b: Entry) =>
      a.employee.localeCompare(b.employee) ||
      a.code.localeCompare(b.code, undefined, { numeric: true }) ||
      String(a.startedAt).localeCompare(String(b.startedAt));
    // While Check pay rates has found changes, show only those entries.
    const onlyChanged = changes && changes.size > 0 ? changes : null;
    const out: [string, Entry[], string][] = [];
    for (const g of filters.groups) {
      const list = [...(g.entries as Entry[])].filter((e) => !onlyChanged || onlyChanged.has(e.id)).sort(inCard);
      if (list.length) out.push([byJob ? list[0].jobId : "", list, g.label || "All time"]);
    }
    // Internal jobs (Ascent Office, Shop) sink to the bottom of the list.
    const internal = (l: Entry[]) => (byJob && /^(ascent office|shop)\b/i.test(l[0]?.jobName ?? "") ? 1 : 0);
    out.sort((a, b) => internal(a[1]) - internal(b[1]));
    // A picked job with nothing in the period still gets its card, so time can
    // be added to it.
    if (jobId && shown.length === 0) out.push([jobId, [], ""]);
    return out;
  }, [filters.groups, byJob, jobId, shown.length, changes]);

  useEffect(() => {
    if (!showBudget) return;
    for (const [id] of jobs) {
      if (!id || budgets[id]) continue;
      setBudgets((m) => ({ ...m, [id]: new Map() }));
      fetch(`/api/jobs/cost-detail?jobId=${encodeURIComponent(id)}`)
        .then((r) => r.json())
        .then((d: CostDetail & { error?: string }) => {
          if (d.error) throw new Error(d.error);
          const map = new Map<string, CostCode>();
          for (const div of d.divisions ?? []) for (const c of div.codes) map.set(c.number, c);
          setBudgets((m) => ({ ...m, [id]: map }));
        })
        .catch(() => setBudgets((m) => ({ ...m, [id]: "error" })));
    }
  }, [showBudget, jobs, budgets]);

  const belowXl = useIsBelowXl();
  const [openId, setOpenId] = useState("");
  // Each opened entry's unsaved edit, kept here so opening another entry or
  // closing the panel does not lose it. Save writes one entry and drops it.
  const [drafts, setDrafts] = useState<Record<string, EntryPatch>>({});
  const setDraft = (id: string, patch: EntryPatch) =>
    setDrafts((d) => {
      if (!Object.keys(patch).length) {
        if (!(id in d)) return d;
        const rest = { ...d };
        delete rest[id];
        return rest;
      }
      return { ...d, [id]: patch };
    });
  // Ticked entries: the right column then shows the bulk card. Code and rate
  // changes wait in `staged` for Save; approving writes at once.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [staged, setStaged] = useState<Map<string, { costItemId?: string; type?: string }>>(new Map());
  const [savingBulk, setSavingBulk] = useState(false);
  useUnsavedChanges(
    Object.keys(drafts).length > 0 || staged.size > 0,
    "You have unsaved changes to time entries. Leave without saving?",
  );
  useEffect(() => {
    setSelected(new Set());
    setStaged(new Map());
  }, [from, kind, jobId]);
  const stage = (patch: { costItemId?: string; type?: string }) =>
    setStaged((m) => {
      const next = new Map(m);
      for (const id of selected) next.set(id, { ...next.get(id), ...patch });
      return next;
    });
  async function saveBulk() {
    setSavingBulk(true);
    let done = 0;
    try {
      for (const [id, patch] of staged) {
        const r = await fetch("/api/time-entry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...patch }),
        });
        const b = await r.json().catch(() => ({}));
        if (b.error || b.previewed) {
          toast(b.error || b.message, { tone: "error" });
          break;
        }
        done++;
        setStaged((m) => {
          const next = new Map(m);
          next.delete(id);
          return next;
        });
      }
      if (done) toast(`Saved ${done} ${done === 1 ? "entry" : "entries"} in JobTread.`);
      setBudgets({});
      reload();
    } finally {
      setSavingBulk(false);
    }
  }
  const [adding, setAdding] = useState("");
  const [importing, setImporting] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [approving, setApproving] = useState("");
  const assignable = [...(changes ?? [])].filter(([, c]) => c.type || c.moveTo);
  // The pay types to add before assigning `ids`: name → { rate, the employees who get it }.
  const toAddFor = useCallback(
    (ids: string[]) => {
      const userOf = new Map(shown.map((e) => [e.id, e.userId]));
      const out = new Map<string, { rate: number; userIds: Set<string> }>();
      for (const id of ids) {
        const c = changes?.get(id);
        const userId = userOf.get(id);
        if (!c?.add || !c.type || !userId) continue;
        const a = out.get(c.type) ?? { rate: c.rate, userIds: new Set<string>() };
        a.userIds.add(userId);
        out.set(c.type, a);
      }
      return out;
    },
    [changes, shown],
  );
  const toAdd = toAddFor(assignable.map(([id]) => id));
  const addCount = [...toAdd.values()].reduce((n, a) => n + a.userIds.size, 0);

  /** Read what the check needs. Returns how many entries it flags, or null on an error. */
  const [mapCsv, setMapCsv] = useState(false);
  async function downloadMap() {
    setMapCsv(true);
    try {
      await downloadLaborRatesMap();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not download the rates map.", { tone: "error" });
    } finally {
      setMapCsv(false);
    }
  }

  async function loadCheck(): Promise<number | null> {
    const [m, p, r] = await Promise.all([
      fetch("/api/labor-rates/map", { cache: "no-store" }).then((x) => x.json()),
      fetch("/api/labor-rates/members", { cache: "no-store" }).then((x) => x.json()),
      fetch("/api/labor-rates/rules", { cache: "no-store" }).then((x) => x.json()),
    ]);
    if (m.error || p.error || r.error) {
      toast(m.error || p.error || r.error, { tone: "error" });
      return null;
    }
    const data: RateCheckData = { rates: m.rates ?? [], members: p.members ?? [], rules: r.rules ?? [] };
    setCheck(data);
    return rateChanges(shown, data.rates, data.members, data.rules, codesInUse).size;
  }

  async function checkRates() {
    setChecking(true);
    try {
      if (!changes) {
        if ((await loadCheck()) === 0) toast("Every entry already has its map rate.");
        return;
      }
      await assign(assignable.map(([id]) => id));
    } finally {
      setChecking(false);
    }
  }

  /** Accept flagged entries: add the pay types employees lack, then move each entry to its new pay type. */
  async function assign(ids: string[]) {
    if (!writes) return toast("Writes are off, so rates are not sent to JobTread.", { tone: "error" });
    const membershipOf = new Map((check?.members ?? []).map((x) => [x.userId, x.membershipId]));
    const userOfEntry = new Map(shown.map((e) => [e.id, e.userId]));
    // First add the pay types employees lack, one call per new pay type. The
    // route reads each person's current list and adds to it, so none is lost.
    const failed = new Set<string>(); // "userId|pay type" that could not be added
    let added = 0;
    for (const [name, a] of toAddFor(ids)) {
      const users = [...a.userIds];
      for (const u of users) if (!membershipOf.get(u)) failed.add(`${u}|${name}`);
      const mIds = users.map((u) => membershipOf.get(u)).filter((x): x is string => !!x);
      if (!mIds.length) continue;
      const userOf = new Map(users.map((u) => [membershipOf.get(u), u]));
      const r = await fetch("/api/labor-rates/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "applyRate", membershipIds: mIds, rate: { name, hourlyRate: a.rate } }),
      });
      const b = await r.json();
      if (b.error || b.previewed) return toast(b.error || b.message, { tone: "error" });
      for (const res of (b.results ?? []) as { membershipId: string; ok: boolean; error?: string }[]) {
        if (res.ok) added++;
        else {
          failed.add(`${userOf.get(res.membershipId)}|${name}`);
          toast(res.error || `Could not add ${name}.`, { tone: "error" });
        }
      }
    }
    let done = 0;
    const budgetOf = new Map<string, BudgetLeaf[]>(); // jobId → its budget lines, read once
    for (const id of ids) {
      const c = changes?.get(id);
      let body: Record<string, string>;
      if (c?.moveTo) {
        // A wrong cost code: move the entry to the role's line on the same job.
        const e = shown.find((x) => x.id === id);
        if (!e) continue;
        if (!budgetOf.has(e.jobId)) {
          const b = await fetch(`/api/time-entry?jobId=${encodeURIComponent(e.jobId)}`, { cache: "no-store" })
            .then((x) => x.json())
            .catch(() => ({}));
          budgetOf.set(e.jobId, (b.budget ?? []) as BudgetLeaf[]);
        }
        const lines = (budgetOf.get(e.jobId) ?? []).filter((l) => l.number === c.moveTo?.number);
        const line = lines.find((l) => /labor/i.test(l.costType ?? "")) ?? lines[0];
        if (!line) {
          toast(`${e.jobName} has no ${c.moveTo.number} ${c.moveTo.name} line in its budget, so ${e.employee}'s entry was not moved.`, {
            tone: "error",
          });
          continue;
        }
        body = { id, costItemId: line.id };
      } else {
        if (!c?.type || (c.add && failed.has(`${userOfEntry.get(id)}|${c.type}`))) continue;
        body = { id, type: c.type };
      }
      const r = await fetch("/api/time-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const b = await r.json();
      if (b.error) {
        toast(b.error, { tone: "error" });
        break;
      }
      done++;
    }
    const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
    const fixed = `${done} ${done === 1 ? "entry" : "entries"}`;
    if (done || added)
      toast(
        added
          ? `Added ${plural(added, "pay type")} and fixed ${fixed} in JobTread.`
          : `Fixed ${fixed} in JobTread.`,
      );
    reload();
    // Re-read the pay types, so one just added counts as held.
    if (added) await loadCheck();
  }

  async function acceptOne(id: string) {
    setChecking(true);
    try {
      await assign([id]);
      setOpenId("");
    } finally {
      setChecking(false);
    }
  }

  /**
   * The opened flagged entry's own choice: put it on any of the employee's pay
   * types (adding the suggested one first when `addAt` is set), or move it to
   * any labor cost code on its job. Same writes as Accept.
   */
  async function switchEntry(e: Entry, patch: { type: string; addAt?: number } | { costItemId: string }) {
    if (!writes) return toast("Writes are off, so nothing is sent to JobTread.", { tone: "error" });
    setChecking(true);
    try {
      if ("type" in patch && patch.addAt !== undefined) {
        const membershipId = check?.members.find((m) => m.userId === e.userId)?.membershipId;
        if (!membershipId) return toast(`Could not find ${e.employee} in JobTread.`, { tone: "error" });
        const r = await fetch("/api/labor-rates/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "applyRate",
            membershipIds: [membershipId],
            rate: { name: patch.type, hourlyRate: patch.addAt },
          }),
        });
        const b = await r.json().catch(() => ({}));
        const res = (b.results ?? [])[0] as { ok: boolean; error?: string } | undefined;
        if (b.error || b.previewed || (res && !res.ok))
          return toast(b.error || b.message || res?.error || `Could not add ${patch.type}.`, { tone: "error" });
      }
      const body = "type" in patch ? { id: e.id, type: patch.type } : { id: e.id, costItemId: patch.costItemId };
      const r = await fetch("/api/time-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok || b.error || b.previewed) return toast(b.error || b.message || `HTTP ${r.status}`, { tone: "error" });
      toast("type" in patch ? `Switched to ${patch.type} in JobTread.` : "Moved to the new cost code in JobTread.");
      setOpenId("");
      reload();
      if ("type" in patch && patch.addAt !== undefined) await loadCheck();
    } finally {
      setChecking(false);
    }
  }

  /** The fixes for a wrong flag. Each saves to the companion database, never JobTread. */
  async function fixCheck(e: Entry, fix: "keep" | "dropRule" | "map", rate: number | null = null) {
    if (!check) return;
    setChecking(true);
    try {
      let res: Response;
      if (fix === "keep") {
        res = await fetch("/api/labor-rates/rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jtUserId: e.userId, jobId: e.jobId, jobName: e.jobName, costCode: e.code, payType: e.type }),
        });
      } else if (fix === "dropRule") {
        const rule = check.rules.find((r) => r.jtUserId === e.userId && r.jobId === e.jobId && r.costCode === e.code);
        if (!rule) return;
        res = await fetch(`/api/labor-rates/rules?id=${rule.id}`, { method: "DELETE" });
      } else {
        res = await fetch("/api/labor-rates/map", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: e.jobId, costCode: e.code, hourlyRate: rate }),
        });
      }
      const b = await res.json().catch(() => ({}));
      if (!res.ok || b.error) return toast(b.error || `HTTP ${res.status}`, { tone: "error" });
      await loadCheck();
      toast(
        fix === "keep"
          ? `Saved. ${e.employee} stays on ${e.type} for ${e.jobName} · ${e.code}.`
          : fix === "dropRule"
            ? `Removed ${e.employee}'s rule for ${e.jobName} · ${e.code}.`
            : rate === null
              ? `Removed the map rate for ${e.jobName} · ${e.code}.`
              : `The map rate for ${e.jobName} · ${e.code} is now ${money(rate)}/h.`,
      );
    } finally {
      setChecking(false);
    }
  }

  async function approve(e: Entry) {
    setApproving(e.id);
    try {
      const err = await saveApproval(e.id);
      if (err) toast(err, { tone: "error" });
      else {
        toast("Approved");
        setEntries((xs) => xs?.map((x) => (x.id === e.id ? { ...x, isApproved: true } : x)) ?? xs);
      }
    } finally {
      setApproving("");
    }
  }

  /* ---- Close period: approve the whole half month, then draft its email ---- */
  const [closed, setClosed] = useState<ClosedPeriod[]>([]);
  const [closing, setClosing] = useState("");
  const loadClosed = useCallback(() => {
    fetch("/api/labor/closed", { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => setClosed(b.closed ?? []))
      .catch(() => {});
  }, []);
  useEffect(loadClosed, [loadClosed]);

  async function closePeriod() {
    const ym = from.slice(0, 7);
    const half = Number(from.slice(8)) <= 15 ? "a" : "b";
    const todo = (entries ?? []).filter((e) => !e.isApproved);
    const label = periodLabel(kind, from, to);
    if (
      !window.confirm(
        `Close ${label}?\n\nThis approves ${todo.length} ${todo.length === 1 ? "entry" : "entries"} (every employee, every job) in JobTread, then saves the time entries email as a Gmail draft.`,
      )
    )
      return;
    const failed: string[] = [];
    let next = 0;
    setClosing(`Approving 0 of ${todo.length}…`);
    // Four at a time, through the same save the row's Approve button uses.
    const worker = async () => {
      while (next < todo.length) {
        const e = todo[next++];
        const err = await saveApproval(e.id).catch((x) => (x instanceof Error ? x.message : "Failed"));
        if (err) failed.push(`${e.employee}, ${dayLabel(e.date)}: ${err}`);
        else setEntries((xs) => xs?.map((x) => (x.id === e.id ? { ...x, isApproved: true } : x)) ?? xs);
        setClosing(`Approving ${next} of ${todo.length}…`);
      }
    };
    try {
      await Promise.all([worker(), worker(), worker(), worker()]);
      if (failed.length) {
        toast(`${failed.length} not approved, so the period was not closed. ${failed.slice(0, 3).join(" · ")}`, {
          tone: "error",
        });
        return;
      }
      setClosing("Drafting the email…");
      const r = await fetch("/api/employee-time/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ym, half }),
      });
      const b = await r.json().catch(() => ({}));
      if (!r.ok || b.error) {
        toast(`Entries approved, but the email was not drafted: ${b.error || `HTTP ${r.status}`}`, { tone: "error" });
        return;
      }
      await fetch("/api/labor/closed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ym, half, draftUrl: b.draftUrl }),
      });
      loadClosed();
      toast(`Closed ${label}. The email is a draft in Gmail.`);
    } finally {
      setClosing("");
    }
  }

  const openEntry = shown.find((e) => e.id === openId) ?? null;
  const openRow: TimeEntryRow | null = openEntry && {
    ...openEntry,
    minutes: Math.round(openEntry.hours * 60),
  };
  const openOptions = useMemo(
    () =>
      openEntry && leaves[openEntry.jobId]
        ? laborOptions(leaves[openEntry.jobId], [openEntry.costItemId])
        : [],
    [openEntry, leaves],
  );
  const openChange = openEntry ? changes?.get(openEntry.id) : undefined;
  const entryPanel = openRow && openEntry && (
    <div className="space-y-3">
      {openChange && (
        <RateEntryFix
          key={`${openEntry.id}|${openChange.type}|${openChange.moveTo?.number}|${openOptions.length > 0}`}
          entry={openEntry}
          change={openChange}
          types={check?.members.find((m) => m.userId === openEntry.userId)?.types ?? []}
          codeOptions={openOptions}
          writes={writes}
          busy={checking}
          onSwitchRate={(type, addAt) => void switchEntry(openEntry, { type, addAt })}
          onSwitchCode={(costItemId) => void switchEntry(openEntry, { costItemId })}
          onKeep={() => void fixCheck(openEntry, "keep")}
          onDropRule={() => void fixCheck(openEntry, "dropRule")}
          onMapRate={(rate) => void fixCheck(openEntry, "map", rate)}
          onSkip={() => setSkipped((s) => new Set(s).add(openEntry.id))}
        />
      )}
      <EntryPanel
        key={openRow.id}
        entry={openRow}
        jobId={openEntry.jobId}
        codeOptions={openOptions}
        writes={writes}
        patch={drafts[openRow.id] ?? {}}
        onStage={(p) => setDraft(openRow.id, p)}
        onSaved={() => {
          setDraft(openRow.id, {});
          setOpenId("");
          setBudgets({});
          reload();
        }}
        onClose={() => setOpenId("")}
      />
    </div>
  );
  const shownIds = jobs.flatMap(([, list]) => list.map((e) => e.id));
  const picked = shown.filter((e) => selected.has(e.id));
  const pickedJobs = [...new Set(picked.map((e) => e.jobId))];
  useEffect(() => {
    if (pickedJobs.length === 1) loadLeaves(pickedJobs[0]);
  }, [pickedJobs.length === 1 ? pickedJobs[0] : "", loadLeaves]); // eslint-disable-line react-hooks/exhaustive-deps
  const bulkPanel = picked.length > 0 && (
    <div className="space-y-2">
      {pickedJobs.length > 1 && (
        <Banner tone="info" className="!py-1.5 !text-xs">
          These entries are on {pickedJobs.length} jobs. Select one job&apos;s entries to change their cost code.
        </Banner>
      )}
      <TimeRecodeCard
        entries={picked.map((e) => ({ ...e, minutes: Math.round(e.hours * 60) }))}
        jobId={pickedJobs.length === 1 ? pickedJobs[0] : undefined}
        codeOptions={
          pickedJobs.length === 1 && leaves[pickedJobs[0]]
            ? laborOptions(leaves[pickedJobs[0]], picked.map((e) => e.costItemId))
            : []
        }
        leafOf={(t) => staged.get(t.id)?.costItemId ?? t.costItemId ?? ""}
        onPick={(leafId) => leafId && pickedJobs.length === 1 && stage({ costItemId: leafId })}
        typeOf={(t) => staged.get(t.id)?.type ?? t.type}
        onPickRate={(type) => type && stage({ type })}
        isStaged={(t) => staged.has(t.id)}
        onUndo={(id) =>
          setStaged((m) => {
            const next = new Map(m);
            next.delete(id);
            return next;
          })
        }
        onApproved={(ids) =>
          setEntries((xs) => xs?.map((x) => (ids.includes(x.id) ? { ...x, isApproved: true } : x)) ?? xs)
        }
        writes={writes}
      />
      {staged.size > 0 && (
        <Button className="w-full" onClick={() => void saveBulk()} disabled={!writes || savingBulk}>
          {savingBulk ? "Saving…" : `Save ${staged.size} ${staged.size === 1 ? "change" : "changes"} to JobTread`}
        </Button>
      )}
    </div>
  );
  const rateSummary = changes && changes.size > 0 && (
    <RateSummary
      changes={changes}
      entries={shown}
      toAdd={[...toAdd].map(([name, a]) => ({
        name,
        rate: a.rate,
        who: [...a.userIds].map((u) => shown.find((e) => e.userId === u)?.employee ?? u),
      }))}
      onOpen={(id) => {
        const e = shown.find((x) => x.id === id);
        setOpenId(id);
        if (e) loadLeaves(e.jobId);
      }}
    />
  );

  const totalHours = filters.shownHours;
  const totalCost = filters.shownCost;
  const unapproved = filters.visible.filter((e) => !e.isApproved).length;
  const jobName = (id: string, list: Entry[]) =>
    list[0]?.jobName ?? (pickedJob && pickedJob.id === id ? jobLabel(pickedJob) : "This job");

  const viewToggle = calendar && (
    <Segmented
      label="Labor view"
      className={view === "calendar" ? "mb-4" : ""}
      value={view}
      onChange={setView}
      options={[
        { value: "list" as const, label: "List" },
        { value: "calendar" as const, label: "Calendar" },
      ]}
    />
  );
  if (calendar && view === "calendar") {
    return (
      <main className="w-full px-4 pad:px-7 pb-24 pt-6">
        <PageHeader title="Labor" />
        {viewToggle}
        <WeekCalendar
          {...calendar}
          weekdaysOnly
          renderPanel={({ entry: e, who, name, close, reload: reloadWeek }) => (
            <CalendarEntryPanel
              key={e.id}
              e={e}
              who={who}
              name={calendar.users.find((u) => u.id === who)?.name ?? name}
              writes={writes}
              leaves={leaves[e.jobId]}
              loadLeaves={loadLeaves}
              patch={drafts[e.id] ?? {}}
              onStage={(p) => setDraft(e.id, p)}
              onSaved={() => {
                setDraft(e.id, {});
                close();
                reloadWeek();
              }}
              onClose={close}
            />
          )}
        />
      </main>
    );
  }

  return (
    <main className="w-full px-4 pad:px-7 pb-24 pt-6">
      <PageHeader title="Labor" />

      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_30rem] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_36rem]">
      <div className="min-w-0">
      {/* ---- the toolbar: WHAT (job) and WHEN (period) on one line, then the filters ---- */}
      <Card pad={false} className="mb-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3 px-4 py-3 lg:flex-nowrap">
          <div className="w-full min-w-0 sm:w-64 lg:shrink-0">
            <JobPicker
              value={jobId}
              onChange={setJobId}
              onSelect={setPickedJob}
              onResolved={setPickedJob}
              allDescription="Every job's time in the period"
              showPhaseFilter
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button variant="ghost" size="xs" aria-label="Previous period" onClick={() => setAnchor(stepAnchor(kind, anchor, -1))}>
              ‹
            </Button>
            {kind === "day" ? (
              <span className="w-40">
                <QuietInput
                  type="date"
                  aria-label="Pick a day"
                  value={anchor}
                  onChange={(e) => isIsoDay(e.target.value) && setAnchor(e.target.value)}
                  className="py-1.5 font-semibold"
                />
              </span>
            ) : (
              <span className="whitespace-nowrap px-1 text-center text-sm font-semibold tabular-nums">
                {periodLabel(kind, from, to)}
              </span>
            )}
            <Button variant="ghost" size="xs" aria-label="Next period" onClick={() => setAnchor(stepAnchor(kind, anchor, 1))}>
              ›
            </Button>
            <Button variant="secondary" size="xs" className="ml-1" onClick={() => setAnchor(todayOrg())}>
              Today
            </Button>
          </div>
          <Segmented
            label="Review period"
            className="lg:ml-auto"
            value={kind}
            onChange={setKind}
            options={PERIOD_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
          />
        </div>
        {entries && <TimeFilterRow filters={filters} className="border-t border-line-soft px-4 py-2.5" />}
      </Card>

      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      {entries === null ? (
        <Loading label="Loading the period's labor…" />
      ) : (
        <>
          {/* ---- the results line: what's shown, then how it's arranged ---- */}
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <MetaLine
              className="mr-auto text-[13px]"
              items={[
                `${filters.visible.length} ${filters.visible.length === 1 ? "entry" : "entries"}`,
                hoursLabel(totalHours),
                money(totalCost),
                unapproved ? <span className="text-warn">{unapproved} not approved</span> : "all approved",
                !writes && (
                  <span className="text-warn" title="Edits and new time are not sent to JobTread from this copy of the app">
                    JobTread saving off
                  </span>
                ),
              ]}
            />
            <TimeGroupSwitch filters={filters} withJob />
            {viewToggle}
          </div>
          {jobs.length === 0 && (
            <EmptyState>No time in this period. Pick a job above to add time to it.</EmptyState>
          )}
          {shownIds.length > 0 && (
            <div className="mb-2 flex items-center gap-3 px-3 text-xs text-neutral-500 dark:text-neutral-400">
              <Checkbox
                checked={shownIds.every((id) => selected.has(id))}
                onChange={() =>
                  setSelected(shownIds.every((id) => selected.has(id)) ? new Set() : new Set(shownIds))
                }
                label={selected.size > 0 ? `${selected.size} selected` : `Select all shown (${shownIds.length})`}
              />
              {selected.size > 0 && (
                <Button variant="ghost" size="xs" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              )}
            </div>
          )}
          <div className="space-y-4">
            {jobs.map(([jid, list, label]) => (
              <JobCard
                key={`${jid}|${label}` || "none"}
                jobId={jid}
                name={byJob || !label ? jobName(jid, list) : label}
                list={list}
                writes={writes}
                budget={showBudget ? budgets[jid] ?? new Map() : null}
                leaves={leaves[jid]}
                openId={openId}
                selected={selected}
                staged={staged}
                drafts={drafts}
                onToggle={(id) =>
                  setSelected((s) => {
                    const next = new Set(s);
                    if (!next.delete(id)) next.add(id);
                    return next;
                  })
                }
                changes={changes}
                adding={!!jid && adding === jid}
                approving={approving}
                onOpen={(e) => {
                  setOpenId(e.id);
                  loadLeaves(e.jobId);
                }}
                onAdd={() => {
                  setAdding(jid);
                  loadLeaves(jid);
                }}
                onCancelAdd={() => setAdding("")}
                onApprove={approve}
                accepting={checking}
                onAccept={(e) => void acceptOne(e.id)}
                onSaved={() => {
                  setBudgets({});
                  reload();
                }}
                ym={from.slice(0, 7)}
              />
            ))}
          </div>
        </>
      )}
      </div>

      {/* ---- the right column: a small utility menu over the entry's details ---- */}
      <aside className="sticky-below-header order-first space-y-3 xl:sticky xl:order-none">
        <Card className="space-y-2 !py-2">
          <div className="flex flex-wrap items-center gap-2">
          {changes && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setCheck(null);
                setSkipped(new Set());
              }}
              disabled={checking}
            >
              Cancel
            </Button>
          )}
          <Button size="xs" variant="secondary" onClick={() => void checkRates()} disabled={!entries || checking}>
            {checking
              ? "Working…"
              : changes && changes.size
                ? `Accept all ${assignable.length}${addCount ? `, add ${addCount} pay ${addCount === 1 ? "type" : "types"}` : ""}`
                : "Check pay rates"}
          </Button>
          <Button size="xs" variant="secondary" onClick={() => setImporting(true)}>
            Import labor
          </Button>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => void downloadMap()}
            disabled={mapCsv}
            title="Download every job's cost codes and hourly rates from the Labor Rates Map as a CSV"
          >
            {mapCsv ? "Reading budgets…" : "Download rates map"}
          </Button>
          <Button
            size="xs"
            variant="secondary"
            onClick={() => setEmailing(true)}
            title="Email the half month's time entries (JobTread's CSV, every employee) to Casey, Ty and Sara as a Gmail draft"
          >
            Email time entries
          </Button>
          {kind === "half" && (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => void closePeriod()}
              disabled={!entries || !writes || !!closing}
              title="Approve every entry in this half month, then save the time entries email as a Gmail draft"
            >
              {closing || "Close period"}
            </Button>
          )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Tools</span>
            <Toggle checked={showBudget} onChange={setShowBudget} label="Budget" />
          </div>
        </Card>
        {closed.length > 0 && (
          <Card>
            <p className="text-sm font-semibold">Closed periods</p>
            <ul className="mt-1 space-y-1 text-xs text-neutral-600 dark:text-neutral-300">
              {closed.slice(0, 6).map((c) => {
                const p = periodOf("half", `${c.ym}-${c.half === "b" ? "16" : "01"}`);
                return (
                  <li key={`${c.ym}${c.half}`}>
                    <span className="font-semibold">{periodLabel("half", p.from, p.to)}</span> ·{" "}
                    {new Date(c.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })} ·{" "}
                    {c.by.split("@")[0]}
                    {c.draftUrl && (
                      <>
                        {" · "}
                        <a href={c.draftUrl} target="_blank" rel="noreferrer" className="underline">
                          Gmail draft ↗
                        </a>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        {bulkPanel}
        {!bulkPanel && belowXl && rateSummary}
        {!bulkPanel && !belowXl &&
          (entryPanel || rateSummary || (
            <Card>
              <p className="text-sm font-semibold">Details</p>
              <p className="mt-1 text-xs text-neutral-500">Select a time entry to see and edit it here.</p>
            </Card>
          ))}
      </aside>
      </div>

      {belowXl && entryPanel && (
        <Dialog label="Edit time entry" bare onClose={() => setOpenId("")}>
          {entryPanel}
        </Dialog>
      )}
      {emailing && (
        <Dialog label="Email time entries" title="Email time entries" size="md" onClose={() => setEmailing(false)}>
          <p className="mb-3 text-sm text-neutral-600">
            Uses the half month that starts on {from}. It saves a draft in Gmail for Casey, Ty and Sara. Nothing is sent
            until you send it.
          </p>
          <TimeEntriesEmailButton
            key={`${from.slice(0, 7)}-${Number(from.slice(8)) <= 15 ? "a" : "b"}`}
            ym={from.slice(0, 7)}
            half={Number(from.slice(8)) <= 15 ? "a" : "b"}
          />
        </Dialog>
      )}
      {importing && (
        <Dialog label="Import labor" title="Import labor" size="xl" onClose={() => setImporting(false)}>
          <LaborImport embedded />
        </Dialog>
      )}
    </main>
  );
}

function useIsBelowXl() {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1279px)");
    const update = () => setBelow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return below;
}

/* ------------------------------------------------------------------ one job */

function JobCard({
  jobId,
  name,
  list,
  writes,
  budget,
  leaves,
  openId,
  selected,
  staged,
  drafts,
  onToggle,
  changes,
  adding,
  approving,
  onOpen,
  onAdd,
  onCancelAdd,
  onApprove,
  accepting,
  onAccept,
  onSaved,
  ym,
}: {
  jobId: string;
  name: string;
  list: Entry[];
  writes: boolean;
  budget: Map<string, CostCode> | "error" | null;
  leaves: BudgetLeaf[] | undefined;
  openId: string;
  selected: Set<string>;
  staged: Map<string, unknown>;
  drafts: Record<string, unknown>;
  onToggle: (id: string) => void;
  changes: Map<string, RateChange> | null;
  adding: boolean;
  approving: string;
  onOpen: (e: Entry) => void;
  onAdd: () => void;
  onCancelAdd: () => void;
  onApprove: (e: Entry) => void;
  accepting: boolean;
  onAccept: (e: Entry) => void;
  onSaved: () => void;
  ym: string;
}) {
  const options = useMemo(
    () => (leaves ? laborOptions(leaves, list.map((e) => e.costItemId)) : []),
    [leaves, list],
  );
  const byCode = useMemo(() => groupBy(list, (e) => e.code || "—"), [list]);

  return (
    <Card pad={false} className="overflow-hidden">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-3 py-3">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{name}</h2>
        <span className="text-sm font-semibold tabular-nums">
          {hoursLabel(sum(list, "hours"))} · {money(sum(list, "cost"))}
        </span>
        {jobId && (
          <>
            <Link
              href={`/jobs-hub?jobId=${encodeURIComponent(jobId)}&ym=${ym}`}
              className="text-xs font-semibold text-neutral-500 transition hover:text-accent"
            >
              Tracking sheet ↗
            </Link>
            <Button size="xs" variant="secondary" onClick={onAdd} disabled={adding}>
              + Add time
            </Button>
          </>
        )}
      </div>

      {adding && (
        <div className="border-b border-line-soft p-3">
          {leaves ? (
            <AddTimeCard
              jobId={jobId}
              jobLabel={name}
              codeOptions={options}
              writes={writes}
              onSaved={() => {
                onCancelAdd();
                onSaved();
              }}
              onClose={onCancelAdd}
            />
          ) : (
            <Loading label="Loading the job's cost codes…" />
          )}
        </div>
      )}

      {budget && byCode.length > 0 && (
        <div className="overflow-x-auto border-b border-line-soft">
          {budget === "error" ? (
            <p className="px-3 py-2 text-xs text-danger">The job&apos;s budget did not load.</p>
          ) : (
            <table className={tableCls.root}>
              <thead>
                <tr>
                  <th className={tableCls.th}>Cost code</th>
                  <th className={tableCls.thNum}>This period</th>
                  <th className={tableCls.thNum}>Labor to date</th>
                  <th className={tableCls.thNum}>Labor budget</th>
                  <th className={tableCls.thNum}>Left</th>
                </tr>
              </thead>
              <tbody>
                {byCode.map(([code, rows]) => {
                  const c = budget.get(code);
                  const left = c ? c.split.labor - c.labor : null;
                  return (
                    <tr key={code} className={tableCls.tr}>
                      <td className={tableCls.td}>
                        {code} {rows[0].codeName}
                      </td>
                      <td className={tableCls.tdNum}>{money(sum(rows, "cost"))}</td>
                      <td className={tableCls.tdNum}>{c ? money(c.labor) : "…"}</td>
                      <td className={tableCls.tdNum}>{c ? money(c.split.labor) : "…"}</td>
                      <td className={`${tableCls.tdNum} ${left != null && left < 0 ? "text-danger" : ""}`}>
                        {left == null ? "…" : money(left)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {groupBy(list, (e) => e.employee).map(([employee, rows]) => (
        <section key={employee} className="border-b border-line-soft last:border-0">
          <div className="flex items-baseline gap-2 bg-neutral-50 px-3 py-2 dark:bg-white/5">
            <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{employee}</h3>
            <span className="text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
              {hoursLabel(sum(rows, "hours"))} · {money(sum(rows, "cost"))}
            </span>
          </div>
          <div
            aria-hidden
            className={`hidden px-3 pt-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 md:grid ${ENTRY_COLS}`}
          >
            <span className="col-start-3 text-right">Rate</span>
            <span className="text-right">Hours</span>
            <span className="text-right">Total</span>
          </div>
          {groupBy(rows, (e) => `${e.code}|${e.costItemId}`).map(([key, codeRows]) => (
            <div key={key}>
              <div className="flex items-baseline gap-2 px-3 pb-1 pt-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {codeRows[0].code || "Uncoded"} {codeRows[0].codeName}
                </span>
                <span className="text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                  {hoursLabel(sum(codeRows, "hours"))} · {money(sum(codeRows, "cost"))}
                </span>
              </div>
              <div className="divide-y divide-line-soft">
                {codeRows.map((e) => (
                  <EntryRow
                    key={e.id}
                    entry={e}
                    open={openId === e.id}
                    selected={selected.has(e.id)}
                    staged={staged.has(e.id) || e.id in drafts}
                    onToggle={() => onToggle(e.id)}
                    change={changes?.get(e.id)}
                    writes={writes}
                    approving={approving === e.id}
                    accepting={accepting}
                    onOpen={() => onOpen(e)}
                    onApprove={() => onApprove(e)}
                    onAccept={() => onAccept(e)}
                  />
                ))}
              </div>
            </div>
          ))}
        </section>
      ))}
    </Card>
  );
}

/* ---------------------------------------------------------------- one entry */

// Wide screens: date, the note, then Rate / Hours / Total on the right, then the buttons.
const ENTRY_COLS = "md:grid-cols-[8.5rem_minmax(0,1fr)_5.5rem_4.5rem_5.5rem_12rem] md:gap-x-3";

function EntryRow({
  entry: e,
  open,
  selected,
  staged,
  onToggle,
  change,
  writes,
  approving,
  accepting,
  onOpen,
  onApprove,
  onAccept,
}: {
  entry: Entry;
  open: boolean;
  selected: boolean;
  staged: boolean;
  onToggle: () => void;
  change?: RateChange;
  writes: boolean;
  approving: boolean;
  accepting: boolean;
  onOpen: () => void;
  onApprove: () => void;
  onAccept: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={open}
      onClick={onOpen}
      onKeyDown={(ev) => {
        if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) {
          ev.preventDefault();
          onOpen();
        }
      }}
      className={`grid cursor-pointer grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-3 py-2 text-sm md:items-start ${ENTRY_COLS} ${
        open
          ? "bg-accent/10"
          : change
            ? "bg-warn/15"
            : "hover:bg-neutral-50 dark:hover:bg-white/5"
      }`}
    >
      <span className="text-neutral-600 dark:text-neutral-300">
        <span className="flex items-center gap-2">
          <span onClick={(ev) => ev.stopPropagation()} className="inline-flex">
            <Checkbox checked={selected} onChange={onToggle} aria-label="Select this entry" />
          </span>
          {dayLabel(e.date)}
          {staged && <span className="text-[11px] font-semibold text-accent">changed</span>}
        </span>
        <span className="mt-0.5 hidden text-xs tabular-nums text-neutral-500 md:block dark:text-neutral-400">
          {spanLabel(e)}
        </span>
      </span>
      <span className="text-right tabular-nums md:hidden">
        {hoursLabel(e.hours)} · {money(e.cost)}
      </span>
      <span className="col-span-2 flex flex-col gap-0.5 md:col-span-1">
        <span className="order-2 whitespace-pre-wrap break-words text-sm text-neutral-900 md:order-1 dark:text-neutral-100">
          {e.notes || <span className="text-neutral-400">No note</span>}
        </span>
        <span className="order-1 text-xs text-neutral-500 md:order-2 dark:text-neutral-400">
          <span className="md:hidden">{spanLabel(e)} · </span>
          {e.type || "No pay type"}
          {e.hourlyRate ? <span className="md:hidden"> @ {money(e.hourlyRate)}/h</span> : null}
          {change && (
            <b className="block text-warn">
              {change.moveTo
                ? `Wrong cost code? → ${change.moveTo.number} ${change.moveTo.name}`
                : change.type
                  ? `→ ${change.type} @ ${money(change.rate)}/h${change.add ? " (new pay type)" : ""}`
                  : `→ ${Number.isFinite(change.rate) ? `${money(change.rate)}/h: ` : ""}${change.why ?? "no pay type at that rate"}`}
            </b>
          )}
        </span>
      </span>
      <span className="hidden text-right tabular-nums md:block">
        {e.hourlyRate ? `${money(e.hourlyRate)}/h` : "—"}
      </span>
      <span className="hidden text-right tabular-nums md:block">{hoursLabel(e.hours)}</span>
      <span className="hidden text-right tabular-nums md:block">{money(e.cost)}</span>
      <span className="col-span-2 flex flex-wrap items-center justify-end gap-2 md:col-span-1">
        {(change?.type || change?.moveTo) && (
          <Button
            size="xs"
            variant="secondary"
            title={
              change.moveTo
                ? `Move this entry to ${change.moveTo.number} ${change.moveTo.name} in JobTread`
                : `Move this entry to ${change.type} at ${money(change.rate)}/h in JobTread`
            }
            onClick={(ev) => {
              ev.stopPropagation();
              onAccept();
            }}
            disabled={!writes || accepting}
          >
            {change.moveTo ? "Move code" : "Accept rate"}
          </Button>
        )}
        {e.isApproved ? (
          <span className="text-xs text-ok">✓ Approved</span>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            onClick={(ev) => {
              ev.stopPropagation();
              onApprove();
            }}
            disabled={!writes || approving}
          >
            {approving ? "Approving…" : "Approve"}
          </Button>
        )}
      </span>
    </div>
  );
}
