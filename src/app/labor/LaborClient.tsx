"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Dialog } from "@/components/Dialog";
import { JobPicker, jobLabel, type JobRef } from "@/components/JobPicker";
import { Menu, MenuItem } from "@/components/Menu";
import { Sheet } from "@/components/Sheet";
import {
  Banner,
  Button,
  Card,
  CountBadge,
  EmptyState,
  Input,
  Loading,
  PageHeader,
  Segmented,
  DismissChip,
  ChipScroller,
  SectionLabel,
  Toggle,
} from "@/components/ui";
import { toast } from "@/components/Toast";
import { money } from "@/lib/money";
import { orgParts } from "@/lib/orgTime";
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
import {
  TimeFilterRow,
  TimeGroupSelect,
  TimeRecodeCard,
  activeFilterChips,
  useTimeFilters,
} from "@/components/TimeEntryList";
import { LaborImport } from "@/app/labor-import/LaborImport";
import { TimeEntriesEmailButton } from "@/app/employee-time/TimeEntriesEmailButton";
import { EntryPanel, type EntryPatch } from "./EntryPanel";
import { CalendarEntryPanel } from "./CalendarEntryPanel";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import { rateChanges, type CodeRate, type RateChange } from "@/lib/laborRateMatch";
import { RateEntryFix, RateSummary } from "./RateCheckPanel";
import { downloadLaborRatesMap } from "@/app/labor-rates/mapCsvDownload";
import { JobCard, dayLabel, inCardOrder, jobCardOrder, saveApproval, type BudgetLeaf, type CostCode, type Entry } from "./JobCard";
import { useAccess } from "@/components/AccessProvider";
import { useInvoiceDrift } from "@/lib/useInvoiceDrift";
import { InvoiceUpdateButton } from "@/app/trackingsheet/InvoiceUpdateButton";
import { monthLabel } from "@/lib/billingMonths";

/** What Check pay rates reads once per press. */
interface RateCheckData {
  rates: CodeRate[];
  members: { userId: string; membershipId: string; name: string; types: { name: string; hourlyRate: number }[]; ratesReadable?: boolean }[];
  rules: PayTypeRule[];
}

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


interface CostDetail {
  divisions: { codes: CostCode[] }[];
}

const KIND_LABEL: Record<PeriodKind, string> = { day: "Day", week: "Week", half: "Half month", month: "Month" };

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
  /** A phone's Filters sheet (the filters, period length and Budget live there below `pad`). */
  const [filtersOpen, setFiltersOpen] = useState(false);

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

  /* ---- draft client invoices that no longer match (src/lib/invoiceDrift.ts) ----
     Office and admin only: the check and Update draft invoice are theirs. A
     job whose labor changed on a reload (an edit, an approval, a move) is
     checked again at once. */
  const { can, role } = useAccess();
  const officeRole = role === "admin" || role === "office";
  const drift = useInvoiceDrift(officeRole && can("bill-manage"));
  const prints = useRef<{ period: string; byJob: Map<string, string> } | null>(null);
  useEffect(() => {
    if (!entries) return;
    const period = `${from}|${to}`;
    const byJob = new Map<string, string>();
    for (const e of entries) {
      byJob.set(e.jobId, `${byJob.get(e.jobId) ?? ""}${e.id}:${e.date}:${e.hours}:${e.cost}:${e.costItemId}:${e.isApproved};`);
    }
    const prev = prints.current;
    prints.current = { period, byJob };
    if (!prev || prev.period !== period) return;
    for (const id of new Set([...prev.byJob.keys(), ...byJob.keys()])) {
      if (id && prev.byJob.get(id) !== byJob.get(id)) void drift.recheck(id);
    }
  }, [entries]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const filters = useTimeFilters(shown, { resetKey: `${jobId}|${from}`, defaultGroupBy: "job", url: true });
  const byJob = filters.groupBy === "job";

  const jobs = useMemo(() => {
    // While Check pay rates has found changes, show only those entries.
    const onlyChanged = changes && changes.size > 0 ? changes : null;
    const out: [string, Entry[], string][] = [];
    for (const g of filters.groups) {
      const list = [...(g.entries as Entry[])].filter((e) => !onlyChanged || onlyChanged.has(e.id)).sort(inCardOrder);
      if (list.length) out.push([byJob ? list[0].jobId : "", list, g.label || "All time"]);
    }
    // Jobs in JobTread's Jobs page order, Ascent's own last.
    if (byJob) out.sort((a, b) => jobCardOrder(a[1][0]?.jobName ?? "", b[1][0]?.jobName ?? ""));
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

  const jobName = (id: string, list: Entry[]) =>
    list[0]?.jobName ?? (pickedJob && pickedJob.id === id ? jobLabel(pickedJob) : "This job");

  const viewToggle = calendar && (
    <Segmented
      label="Labor view"
      value={view}
      onChange={setView}
      options={[
        { value: "list" as const, label: "List" },
        { value: "calendar" as const, label: "Calendar" },
      ]}
    />
  );
  const toolsMenu = (
    <Menu
      trigger={
        <Button size="xs" variant="secondary">
          Tools ▾
        </Button>
      }
    >
      <MenuItem onClick={() => void checkRates()} disabled={!entries || checking}>
        {checking
          ? "Working…"
          : changes && changes.size
            ? `Accept all ${assignable.length}${addCount ? `, add ${addCount} pay ${addCount === 1 ? "type" : "types"}` : ""}`
            : "Check pay rates"}
      </MenuItem>
      <MenuItem onClick={() => setImporting(true)}>Import labor</MenuItem>
      <MenuItem onClick={() => void downloadMap()} disabled={mapCsv}>
        {mapCsv ? "Reading budgets…" : "Download rates map"}
      </MenuItem>
      <MenuItem onClick={() => setEmailing(true)}>Email time entries</MenuItem>
    </Menu>
  );
  const periodSwitch = (fill = false) => (
    <Segmented
      label="Review period"
      fill={fill}
      className={fill ? "" : "lg:ml-auto"}
      value={kind === "day" && anchor === todayOrg() ? "today" : kind}
      onChange={(k) => {
        if (k === "today") {
          setKind("day");
          setAnchor(todayOrg());
        } else setKind(k);
      }}
      options={[
        { value: "today" as const, label: "Today" },
        ...PERIOD_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })),
      ]}
    />
  );
  const GROUP_LABEL = { job: "Job", employee: "Person", code: "Cost code", date: "Date", none: "None" } as const;
  // How many of the Filters sheet's choices are off their default: the count on a phone's Filters button.
  const filtersOn =
    (filters.employees.size > 0 ? 1 : 0) +
    (filters.code ? 1 : 0) +
    (filters.reviewed ? 1 : 0) +
    (filters.day ? 1 : 0) +
    (filters.groupBy !== "job" ? 1 : 0) +
    (showBudget ? 1 : 0);

  const resetFilters = () => {
    filters.clear();
    filters.setGroupBy("job");
    setShowBudget(false);
  };
  const activeChips = [
    ...(filters.groupBy !== "job"
      ? [
          {
            key: "group",
            label: `Grouped by: ${GROUP_LABEL[filters.groupBy]}`,
            clear: () => filters.setGroupBy("job"),
          },
        ]
      : []),
    ...activeFilterChips(filters),
    ...(showBudget ? [{ key: "budget", label: "Budget", clear: () => setShowBudget(false) }] : []),
  ];

  if (calendar && view === "calendar") {
    return (
      <main className="w-full px-4 pad:px-7 pb-24 pt-6">
        <PageHeader title="Labor" />
        <WeekCalendar
          {...calendar}
          weekdaysOnly
          leading={viewToggle}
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
        {/* A phone: job, Filters and Tools on one line; the period and List / Calendar on the next. */}
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 pad:gap-x-3 pad:gap-y-3 pad:px-4 pad:py-3 lg:flex-nowrap">
          <div className="min-w-0 flex-1 pad:w-64 pad:flex-initial lg:shrink-0">
            <JobPicker
              value={jobId}
              onChange={setJobId}
              onSelect={setPickedJob}
              onResolved={setPickedJob}
              allDescription="Every job's time in the period"
              showPhaseFilter
            />
          </div>
          <Button
            size="xs"
            variant="secondary"
            className="shrink-0 pad:hidden"
            onClick={() => setFiltersOpen(true)}
            aria-label={filtersOn ? `Filters, ${filtersOn} on` : "Filters"}
          >
            Filters
            {filtersOn > 0 && (
              <span aria-hidden className="ml-1.5">
                <CountBadge n={filtersOn} />
              </span>
            )}
          </Button>
          <div className="shrink-0 pad:hidden">{toolsMenu}</div>
          <div aria-hidden className="basis-full pad:hidden" />
          <div className="flex shrink-0 items-center gap-0.5">
            <Button variant="ghost" size="xs" aria-label="Previous period" onClick={() => setAnchor(stepAnchor(kind, anchor, -1))}>
              ‹
            </Button>
            {kind === "day" ? (
              <span className="w-40">
                <Input
                  type="date"
                  aria-label="Pick a day"
                  value={anchor}
                  onChange={(e) => isIsoDay(e.target.value) && setAnchor(e.target.value)}
                  className="font-semibold"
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
          </div>
          <div className="hidden pad:contents">{periodSwitch()}</div>
          {viewToggle && <div className="ml-auto pad:ml-0">{viewToggle}</div>}
        </div>
        {entries && (
          <TimeFilterRow filters={filters} groupWithJob className="hidden border-t border-line-soft px-4 py-2.5 pad:block" />
        )}
      </Card>

      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        label="Filters"
        title={
          <span className="flex items-center justify-between gap-2">
            Filters
            {filtersOn > 0 && (
              <Button variant="ghost" size="xs" onClick={resetFilters}>
                Reset
              </Button>
            )}
          </span>
        }
        footer={
          <Button className="w-full" onClick={() => setFiltersOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="space-y-5">
          {entries && (
            <section className="space-y-2">
              <SectionLabel>Filter by</SectionLabel>
              <TimeFilterRow filters={filters} labeled />
            </section>
          )}
          {entries && (
            <section className="space-y-2">
              <SectionLabel>Group by</SectionLabel>
              <TimeGroupSelect filters={filters} />
            </section>
          )}
          <section className="space-y-2">
            <SectionLabel>Period &amp; display</SectionLabel>
            {periodSwitch(true)}
            <Toggle checked={showBudget} onChange={setShowBudget} label="Budget" />
          </section>
        </div>
      </Sheet>

      {/* A phone: what is on, one tap to clear each, so the sheet need not reopen. */}
      {activeChips.length > 0 && (
        <ChipScroller className="-mt-2 mb-3 pad:hidden">
          {activeChips.map((c) => (
            <DismissChip key={c.key} onDismiss={c.clear}>
              {c.label}
            </DismissChip>
          ))}
        </ChipScroller>
      )}

      {error && (
        <Banner tone="error" className="mb-3">
          {error}
        </Banner>
      )}

      {entries === null ? (
        <Loading label="Loading the period's labor…" />
      ) : (
        <>
          {jobs.length === 0 && (
            <EmptyState>No time in this period. Pick a job above to add time to it.</EmptyState>
          )}
          <div className="space-y-4">
            {jobs.map(([jid, list, label]) => (
              <JobCard
                key={`${jid}|${label}` || "none"}
                jobId={jid}
                mode={filters.groupBy}
                name={byJob || !label ? jobName(jid, list) : label}
                list={list}
                dayEntries={entries ?? undefined}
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
                onToggleAll={(ids, on) =>
                  setSelected((s) => {
                    const next = new Set(s);
                    for (const id of ids) {
                      if (on) next.add(id);
                      else next.delete(id);
                    }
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
                drift={drift.marks.time}
                tools={
                  jid && drift.marks.jobs[jid]
                    ? drift.marks.jobs[jid].months.map((m) => (
                        <InvoiceUpdateButton
                          key={m}
                          small
                          jobId={jid}
                          ym={m}
                          month={monthLabel(m)}
                          number={null}
                          writes={writes}
                          onUpdated={() => void drift.recheck(jid)}
                        />
                      ))
                    : undefined
                }
              />
            ))}
          </div>
        </>
      )}
      </div>

      {/* ---- the right column: a small utility menu over the entry's details ---- */}
      <aside className="sticky-below-header order-first space-y-3 xl:sticky xl:order-none">
        {/* A phone keeps Budget and Tools up top (the Filters sheet, the toolbar), so this card shows only for Cancel or Close period. */}
        <Card className={`!py-2 ${changes || kind === "half" ? "" : "hidden pad:block"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="hidden pad:inline-flex">
              <Toggle checked={showBudget} onChange={setShowBudget} label="Budget" />
            </span>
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
<div className="hidden pad:block">{toolsMenu}</div>
            </div>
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
