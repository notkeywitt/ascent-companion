"use client";

/**
 * The time-entry list's row shape, its small per-row helpers, and the filter
 * state + filter controls (useTimeFilters, TimeFilterStrip, TimeFilterRow, …).
 * TimeEntryList.tsx re-exports all of it, so callers keep importing from there.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, FilterChip, Label, Input, Segmented, Select, SelectButton } from "@/components/ui";
import { Menu, MenuItem, MenuSeparator } from "@/components/Menu";
import { orgDay } from "@/lib/orgTime";
import {
  CUSTOM_RANGE,
  UNCODED,
  WEEK,
  addDays,
  dayLabel,
  rangeOfSelection,
  shortDay,
  weekStart,
} from "@/lib/timeEntryDates";
import { setUrlParam } from "@/lib/urlParam";

/** One time entry, in the shape both pages already hold. */
export interface TimeEntryRow {
  id: string;
  employee: string;
  /** The JobTread user id behind `employee`, for a link that filters to one
   *  person. Optional — a host with only a name simply gets an unfiltered link. */
  userId?: string;
  startedAt: string | null;
  hours: number;
  cost: number;
  /** The code JobTread has the entry on — its ORIGINAL, before any staged move. */
  code: string;
  codeName: string;
  notes: string;
  isApproved: boolean;
  costItemId: string | null;
  type: string;
  /** Null on an entry still running. Optional — a host that has no clock-out to
   *  give simply can't have its running entries skipped by a bulk approve. */
  endedAt?: string | null;
  /** Assistant-local "flag for review" mark — companion DB, not JobTread. */
  flagged?: boolean;
  /** The entry's job, for a list that spans every job (the all-jobs view).
   *  Given → the row names its job and the list can group by job. */
  jobId?: string;
  jobName?: string;
}

/** What a cost code has left, after the caller's staged moves. */
export interface CodeHeadroom {
  name: string;
  remaining: number;
}


export const hrs = (n: number) => `${n.toFixed(1)}h`;
/**
 * What an entry is charged at, read back off the money: JobTread keeps the rate
 * on the MEMBERSHIP's pay type, not on the entry, so cost ÷ hours is the only
 * per-entry answer. Cents only when there are any — a rate is usually whole
 * dollars and "$85.00/h" is two characters of noise on every row. Null on a
 * running entry, which has no hours yet to divide by.
 */
export const rateOf = (cost: number, hours: number): string | null => {
  if (!(hours > 0)) return null;
  const r = cost / hours;
  return `$${r.toLocaleString(undefined, {
    maximumFractionDigits: Number.isInteger(r) ? 0 : 2,
  })}/h`;
};

/** The day an entry belongs to, read in the ORG's zone — never sliced off the
 *  ISO string, which would push an afternoon entry onto the next day. */
export const dayOfEntry = (t: TimeEntryRow) => orgDay(t.startedAt);

// ---------------------------------------------------------------------------
// THE FILTER STATE — a hook, so the PAGE can read what's on screen
// ---------------------------------------------------------------------------

export type GroupBy = "none" | "date" | "employee" | "code" | "job";

export interface TimeFilters {
  employees: Set<string>;
  code: string;
  /** "" = every day · a "YYYY-MM-DD" · a `W:` week · CUSTOM_RANGE. */
  day: string;
  from: string;
  to: string;
  groupBy: GroupBy;
  /** "" = all · "yes" reviewed (approved) · "no" not yet. */
  reviewed: "" | "yes" | "no";
  setReviewed: (v: "" | "yes" | "no") => void;
  setEmployees: (next: Set<string>) => void;
  toggleEmployee: (name: string) => void;
  setCode: (v: string) => void;
  pickDate: (v: string) => void;
  setFrom: (v: string) => void;
  setTo: (v: string) => void;
  setGroupBy: (v: GroupBy) => void;
  clear: () => void;
  /** True when anything is narrowing the list. */
  on: boolean;
  /** The entries these filters leave. */
  visible: TimeEntryRow[];
  /** …in their groups, each with its own hours and dollars. */
  groups: { key: string; label: string; entries: TimeEntryRow[]; cost: number; hours: number }[];
  shownCost: number;
  shownHours: number;
  /** Every name, code, day and week the month actually contains. */
  present: {
    employees: string[];
    codes: { number: string; name: string }[];
    days: { day: string; count: number }[];
    weeks: { from: string; to: string; count: number }[];
  };
  range: { from: string; to: string } | null;
  rangeOn: boolean;
}

/**
 * Filtering and grouping for a month of time entries.
 *
 * Lives in the PAGE rather than inside the list, because the page needs what's
 * on screen for its own figures — Labor Review's "cost codes in view" card and
 * both pages' shown-total lines are computed from it.
 *
 * `codeOf` is the caller's, so a filter matches the code an entry sits under
 * NOW (a staged move included) rather than the one JobTread still has.
 *
 * `resetKey` is the job-and-month: a filter held over from another one names
 * people, codes and days that aren't there, so the <select> shows a blank and
 * the list reads empty for no visible reason.
 */
export function useTimeFilters(
  entries: TimeEntryRow[],
  opts: {
    codeOf?: (t: TimeEntryRow) => string;
    resetKey?: string;
    /**
     * What the list opens grouped by. Tracking Sheets' Time & labor panel
     * measures hours against a budget, so it opens by cost code; Labor Review
     * reads a crew's week, so it opens flat.
     */
    defaultGroupBy?: GroupBy;
    /**
     * Keep the filters in the address bar (people, costcode, reviewed, days,
     * dayFrom, dayTo, group), so a copied link opens the same view. Read once
     * on load; written back as they change.
     */
    url?: boolean;
  } = {},
): TimeFilters {
  const codeOf = opts.codeOf ?? ((t: TimeEntryRow) => t.code);
  const resetKey = opts.resetKey ?? "";

  /**
   * Employees to show. EMPTY MEANS EVERYONE — reviewing a crew is the normal
   * case ("Bret and Ty on siding last week"), and a single-select made that two
   * passes over the month with no way to see them side by side.
   */
  const [employees, setEmployees] = useState<Set<string>>(new Set());
  const [code, setCode] = useState("");
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>(opts.defaultGroupBy ?? "none");
  const [reviewed, setReviewed] = useState<"" | "yes" | "no">("");

  const clear = useCallback(() => {
    setEmployees(new Set());
    setCode("");
    setDay("");
    setFrom("");
    setTo("");
    setReviewed("");
  }, []);

  useEffect(() => {
    clear();
  }, [resetKey, clear]);

  // A shared link's filters, read once (after the reset above, which runs first).
  const urlRead = useRef(false);
  const useUrl = Boolean(opts.url);
  useEffect(() => {
    if (!useUrl || urlRead.current) return;
    urlRead.current = true;
    const q = new URLSearchParams(window.location.search);
    const people = (q.get("people") ?? "").split(",").filter(Boolean);
    if (people.length) setEmployees(new Set(people));
    setCode(q.get("costcode") ?? "");
    const r = q.get("reviewed");
    if (r === "yes" || r === "no") setReviewed(r);
    const d = q.get("days") ?? "";
    setDay(d);
    if (d === CUSTOM_RANGE) {
      setFrom(q.get("dayFrom") ?? "");
      setTo(q.get("dayTo") ?? "");
    } else if (d.startsWith(WEEK)) {
      const w = rangeOfSelection(d, "", "");
      if (w) {
        setFrom(w.from);
        setTo(w.to);
      }
    }
    const g = q.get("group") as GroupBy | null;
    if (g && ["none", "date", "employee", "code", "job"].includes(g)) setGroupBy(g);
  }, [useUrl]);
  const defaultGroup = opts.defaultGroupBy ?? "none";
  useEffect(() => {
    if (!useUrl || !urlRead.current) return;
    setUrlParam("people", [...employees].join(","));
    setUrlParam("costcode", code);
    setUrlParam("reviewed", reviewed);
    setUrlParam("days", day);
    setUrlParam("dayFrom", day === CUSTOM_RANGE ? from : "");
    setUrlParam("dayTo", day === CUSTOM_RANGE ? to : "");
    setUrlParam("group", groupBy === defaultGroup ? "" : groupBy);
  }, [useUrl, employees, code, reviewed, day, from, to, groupBy, defaultGroup]);

  const toggleEmployee = useCallback((name: string) => {
    setEmployees((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  /**
   * Picking a week FILLS the from/to boxes rather than hiding behind them: the
   * range is then visible, and nudging either end turns the same selection into
   * a custom one instead of making you start again.
   */
  const pickDate = useCallback(
    (value: string) => {
      setDay(value);
      const r = rangeOfSelection(value, from, to);
      if (value.startsWith(WEEK) && r) {
        setFrom(r.from);
        setTo(r.to);
      } else if (value !== CUSTOM_RANGE) {
        setFrom("");
        setTo("");
      }
    },
    [from, to],
  );

  const present = useMemo(() => {
    const names = new Set<string>();
    const codes = new Map<string, string>();
    const days = new Map<string, number>();
    const weeks = new Map<string, number>();
    for (const t of entries) {
      names.add(t.employee);
      // With employees picked, the code and date lists hold only their entries' values.
      if (employees.size > 0 && !employees.has(t.employee)) continue;
      const c = codeOf(t);
      if (!codes.has(c)) codes.set(c, t.codeName);
      const d = dayOfEntry(t);
      if (d) {
        days.set(d, (days.get(d) ?? 0) + 1);
        weeks.set(weekStart(d), (weeks.get(weekStart(d)) ?? 0) + 1);
      }
    }
    return {
      employees: [...names].sort((a, b) => a.localeCompare(b)),
      codes: [...codes.entries()]
        .map(([number, name]) => ({ number, name }))
        .sort((a, b) => a.number.localeCompare(b.number)),
      // Newest first — a correction is nearly always about a recent day.
      days: [...days.entries()]
        .map(([day, count]) => ({ day, count }))
        .sort((a, b) => b.day.localeCompare(a.day)),
      weeks: [...weeks.entries()]
        .map(([f, count]) => ({ from: f, to: addDays(f, 6), count }))
        .sort((a, b) => b.from.localeCompare(a.from)),
    };
    // codeOf is a fresh closure each render; entries is the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, employees]);

  const range = rangeOfSelection(day, from, to);
  const rangeOn = Boolean(range && (range.from || range.to));

  /**
   * `codeOf` is deliberately NOT a dependency of this or of `groups` below.
   *
   * It changes on every staged recode, and re-filtering there would make rows
   * vanish out from under you the moment you moved them — while filtered to one
   * code, recoding a week would empty the list and take the Undo with it. So
   * the arrangement holds until the data reloads or you touch a filter, and
   * each row says where it is going (the chip) and where it came from (the
   * struck-through code) instead.
   */
  const visible = useMemo(
    () =>
      entries.filter((t) => {
        // "" is a real value here — an uncoded entry — so the filter can't use
        // it as its own "no filter". UNCODED is the sentinel that lets both
        // live in one <select>.
        if (code && codeOf(t) !== (code === UNCODED ? "" : code)) return false;
        if (employees.size > 0 && !employees.has(t.employee)) return false;
        if (reviewed && t.isApproved !== (reviewed === "yes")) return false;
        const d = dayOfEntry(t);
        const r = rangeOfSelection(day, from, to);
        if (r) {
          // Either end may be blank — "everything since" / "everything up to".
          if (r.from && d < r.from) return false;
          if (r.to && d > r.to) return false;
        } else if (day && d !== day) {
          return false;
        }
        return true;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, code, employees, day, from, to, reviewed],
  );

  const groups = useMemo(() => {
    const key = (t: TimeEntryRow) => {
      if (groupBy === "date") return dayOfEntry(t) || "No date";
      if (groupBy === "employee") return t.employee || "Unknown";
      if (groupBy === "job") return t.jobName || "No job";
      if (groupBy === "code") {
        const c = codeOf(t);
        return c ? `${c} ${t.codeName}`.trim() : "Uncoded";
      }
      return ""; // "none" is one unnamed group, so the markup never forks
    };
    const map = new Map<string, TimeEntryRow[]>();
    for (const t of visible) {
      const k = key(t);
      const list = map.get(k);
      if (list) list.push(t);
      else map.set(k, [t]);
    }
    const out = [...map.entries()].map(([k, list]) => ({
      key: k,
      // A day sorts as "2026-08-11" and reads as "Tue Aug 11" — so the heading
      // is formatted for the eye while the key it sorts on stays the ISO one.
      label: groupBy === "date" && k !== "No date" ? dayLabel(k) : k,
      entries: list,
      cost: list.reduce((s, t) => s + t.cost, 0),
      hours: list.reduce((s, t) => s + t.hours, 0),
    }));
    // Days newest first (the list's own order); people and codes alphabetically,
    // which is how you scan for one.
    if (groupBy === "date") out.sort((a, b) => b.key.localeCompare(a.key));
    else if (groupBy !== "none") out.sort((a, b) => a.key.localeCompare(b.key));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, groupBy]);

  return {
    employees,
    code,
    day,
    from,
    to,
    groupBy,
    reviewed,
    setReviewed,
    setEmployees,
    toggleEmployee,
    setCode,
    pickDate,
    setFrom,
    setTo,
    setGroupBy,
    clear,
    on: Boolean(code || reviewed || employees.size > 0 || (day && !range) || rangeOn),
    visible,
    groups,
    shownCost: visible.reduce((s, t) => s + t.cost, 0),
    shownHours: visible.reduce((s, t) => s + t.hours, 0),
    present,
    range,
    rangeOn,
  };
}

// ---------------------------------------------------------------------------
// THE FILTER STRIP
// ---------------------------------------------------------------------------

/**
 * Filter, then group.
 *
 * THREE INDEPENDENT SELECTIONS, ANDed: an employee (or several), a cost code, a
 * date. Each is how somebody actually asks for this — "what did Miguel do
 * Tuesday", "who's charging 06 10 00", "the week of the 10th" — and the answers
 * only get useful when they combine. Grouping sits in the same strip because
 * it's the same axes at a different strength: "show me Tuesday" and "break it
 * down by day" are one thought.
 *
 * Always on screen rather than folded behind a Filter button: on a job with a
 * month of crew hours, narrowing is the FIRST thing you do, and a control you
 * have to find first isn't one you use. Every option is drawn from what the
 * month actually contains, so no combination lands on an empty list by accident.
 */
/** The Group switch on its own, for a caller that seats it in its own header
 *  (the Tracking Sheet's Labor row) and passes `hideGroup` to the list. */
export function TimeGroupSwitch({
  filters,
  withJob = false,
}: {
  filters: TimeFilters;
  /** Offer "Job" — for a list that spans every job (the all-jobs view). */
  withJob?: boolean;
}) {
  return (
    <Segmented
      label="Group by"
      value={filters.groupBy}
      onChange={filters.setGroupBy}
      options={[
        { value: "none", label: "None" },
        ...(withJob ? [{ value: "job" as const, label: "Job" }] : []),
        { value: "date", label: "Date" },
        { value: "employee", label: "Employee" },
        { value: "code", label: "Cost code" },
      ]}
    />
  );
}

/** How many of the filters are set — the badge on a Filter icon. */
export function timeFilterCount(f: TimeFilters): number {
  return (
    (f.employees.size > 0 ? 1 : 0) + (f.code ? 1 : 0) + (f.day || f.rangeOn ? 1 : 0) + (f.reviewed ? 1 : 0)
  );
}

/** A filter drop-down in the app's one field look: the standard bordered
 *  `Select`, with the same "▾" the job picker and the employee menu draw. */
function FilterSelect({
  width,
  children,
  ...props
}: { width: string } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={`relative block max-w-full ${width}`}>
      <Select {...props} className="appearance-none truncate pr-8">
        {children}
      </Select>
      <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400">
        ▾
      </span>
    </span>
  );
}

/** The Group by drop-down. `grouped` words each choice "Group by …" (the desktop row); without it
 *  they are bare ("Job", "Person", …) under a "Group by" heading (a phone's Filters sheet). */
export function TimeGroupSelect({ filters: f, grouped = false }: { filters: TimeFilters; grouped?: boolean }) {
  const w = (t: string) => (grouped ? `Group by ${t.toLowerCase()}` : t);
  return (
    <FilterSelect
      aria-label="Group by"
      width="min-w-[8.5rem] flex-1"
      value={f.groupBy}
      onChange={(e) => f.setGroupBy(e.target.value as GroupBy)}
    >
      <option value="job">{w("Job")}</option>
      <option value="employee">{w("Person")}</option>
      <option value="code">{w("Cost code")}</option>
      <option value="date">{w("Date")}</option>
      <option value="none">No grouping</option>
    </FilterSelect>
  );
}

/** What is narrowing the list, one entry per choice, each with the call that clears it:
 *  the chips under a phone's top card. */
export function activeFilterChips(f: TimeFilters): { key: string; label: string; clear: () => void }[] {
  const out: { key: string; label: string; clear: () => void }[] = [];
  for (const name of f.employees) {
    out.push({ key: `p:${name}`, label: name, clear: () => f.toggleEmployee(name) });
  }
  if (f.code) {
    const c = f.present.codes.find((x) => (x.number || UNCODED) === f.code);
    out.push({
      key: "code",
      label: c ? (c.number ? `${c.number} ${c.name}` : "Uncoded") : "Cost code",
      clear: () => f.setCode(""),
    });
  }
  if (f.reviewed) {
    out.push({ key: "status", label: f.reviewed === "yes" ? "Reviewed" : "Unreviewed", clear: () => f.setReviewed("") });
  }
  if (f.day) {
    const w = f.day.startsWith(WEEK) ? rangeOfSelection(f.day, "", "") : null;
    const label =
      f.day === CUSTOM_RANGE
        ? f.from || f.to
          ? `${f.from ? shortDay(f.from) : "…"} – ${f.to ? shortDay(f.to) : "…"}`
          : "Custom range"
        : w
          ? `Week of ${shortDay(w.from)}`
          : dayLabel(f.day);
    out.push({ key: "day", label, clear: () => f.pickDate("") });
  }
  return out;
}

/**
 * The filters as ONE row: an Employees drop-down (ticks, so several can be
 * picked), then cost code, reviewed and date, all in the standard field look
 * (the same as the job picker above them). For a page that already has a
 * toolbar above its list (Labor), where a wall of name chips would crowd it.
 */
export function TimeFilterRow({
  filters: f,
  className = "",
  groupWithJob,
  labeled = false,
}: {
  filters: TimeFilters;
  className?: string;
  /** Add a Group by drop-down to the row, with "Job" among its choices (the all-jobs Labor page). */
  groupWithJob?: boolean;
  /** Stack the four filters with a small label over each (a phone's Filters sheet). The Group by
   *  drop-down and Clear filters are left out: the sheet draws its own. */
  labeled?: boolean;
}) {
  const field = (label: string, node: React.ReactNode) =>
    labeled ? (
      <div key={label}>
        <Label>{label}</Label>
        {node}
      </div>
    ) : (
      node
    );
  const who =
    f.employees.size === 0
      ? "Everyone"
      : f.employees.size === 1
        ? [...f.employees][0]
        : `${[...f.employees][0]} +${f.employees.size - 1}`;
  return (
    <div className={className}>
      <div className={labeled ? "grid gap-3" : "flex flex-wrap items-center gap-2"}>
        {f.present.employees.length > 0 && field("Person",
          <span className="block min-w-[8.5rem] flex-1">
          <Menu
            align="start"
            className="max-h-80"
            trigger={<SelectButton className={f.employees.size ? "font-medium text-accent" : ""}>{who}</SelectButton>}
          >
            <MenuItem closeOnClick={false} onClick={() => f.setEmployees(new Set())}>
              <span className="w-4 text-accent">{f.employees.size === 0 ? "✓" : ""}</span>
              Everyone
            </MenuItem>
            <MenuSeparator />
            {f.present.employees.map((e) => (
              <MenuItem key={e} closeOnClick={false} onClick={() => f.toggleEmployee(e)}>
                <span className="w-4 text-accent">{f.employees.has(e) ? "✓" : ""}</span>
                {e}
              </MenuItem>
            ))}
          </Menu>
          </span>
        )}
        {field("Cost code",
        <FilterSelect aria-label="Cost code" width="min-w-[10rem] flex-[1.5]" value={f.code} onChange={(e) => f.setCode(e.target.value)}>
          <option value="">All cost codes</option>
          {f.present.codes.map((c) => (
            <option key={c.number || UNCODED} value={c.number || UNCODED}>
              {c.number ? `${c.number} ${c.name}` : "Uncoded"}
            </option>
          ))}
        </FilterSelect>
        )}
        {field("Status",
        <FilterSelect
          aria-label="Reviewed"
          width="min-w-[8.5rem] flex-1"
          value={f.reviewed}
          onChange={(e) => f.setReviewed(e.target.value as "" | "yes" | "no")}
        >
          <option value="">Reviewed or not</option>
          <option value="yes">Reviewed</option>
          <option value="no">Not reviewed</option>
        </FilterSelect>
        )}
        {field("Day",
        <FilterSelect aria-label="Date" width="min-w-[8.5rem] flex-1" value={f.day} onChange={(e) => f.pickDate(e.target.value)}>
          <option value="">All dates</option>
          <optgroup label="A range">
            <option value={CUSTOM_RANGE}>Custom range…</option>
            {f.present.weeks.map((w) => (
              <option key={w.from} value={`${WEEK}${w.from}:${w.to}`}>
                Week of {shortDay(w.from)} – {shortDay(w.to)} · {w.count}
              </option>
            ))}
          </optgroup>
          {f.present.days.length > 0 && (
            <optgroup label="One day">
              {f.present.days.map((d) => (
                <option key={d.day} value={d.day}>
                  {dayLabel(d.day)} · {d.count}
                </option>
              ))}
            </optgroup>
          )}
        </FilterSelect>
        )}
        {groupWithJob && !labeled && <TimeGroupSelect filters={f} grouped />}
        {!labeled && (f.on || f.day) && (
          <Button variant="ghost" size="xs" onClick={f.clear}>
            Clear filters
          </Button>
        )}
      </div>
      {f.range && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="w-44">
            <Input
              aria-label="From"
              type="date"
              value={f.from}
              onChange={(e) => {
                f.pickDate(CUSTOM_RANGE);
                f.setFrom(e.target.value);
              }}
              className="py-2"
            />
          </span>
          <span className="text-neutral-400">to</span>
          <span className="w-44">
            <Input
              aria-label="To"
              type="date"
              value={f.to}
              onChange={(e) => {
                f.pickDate(CUSTOM_RANGE);
                f.setTo(e.target.value);
              }}
              className="py-2"
            />
          </span>
          {f.from && f.to && f.from > f.to && (
            <span className="text-xs font-semibold text-warn">From is after To, so nothing matches.</span>
          )}
        </div>
      )}
    </div>
  );
}

export function TimeFilterStrip({
  filters,
  hideGroup = false,
  hideCode = false,
  hideReviewed = false,
  className = "",
}: {
  filters: TimeFilters;
  /** The caller shows TimeGroupSwitch elsewhere. */
  hideGroup?: boolean;
  /** The caller draws one cost-code box for several lists. */
  hideCode?: boolean;
  /** The caller draws one Reviewed box for several lists. */
  hideReviewed?: boolean;
  className?: string;
}) {
  const f = filters;
  return (
    <div
      className={`border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50 ${className}`}
    >
      {/* Employees are a MULTI-select: chips rather than a <select multiple>,
          which on a phone is a scroll-trap and on desktop needs a modifier key
          nobody discovers. Each name toggles; none picked means everyone, so
          the filter starts wide. */}
      {f.present.employees.length > 0 && (
        <fieldset className="mb-2">
          <legend className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            Employees{f.employees.size > 0 ? ` (${f.employees.size})` : ""}
          </legend>
          <div className="flex flex-wrap gap-1.5">
            <FilterChip
              on={f.employees.size === 0}
              onClick={() => f.setEmployees(new Set())}
              title="Show every employee's time"
            >
              Everyone
            </FilterChip>
            {f.present.employees.map((e) => (
              <FilterChip key={e} on={f.employees.has(e)} onClick={() => f.toggleEmployee(e)}>
                {e}
              </FilterChip>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex flex-wrap items-end gap-2">
        {!hideCode && (
        <div className="min-w-[10rem] flex-1">
          <Label htmlFor="tl-code">Cost code</Label>
          <Select
            id="tl-code"
            value={f.code}
            onChange={(e) => f.setCode(e.target.value)}
            className="!py-1 !text-xs"
          >
            <option value="">All codes</option>
            {f.present.codes.map((c) => (
              <option key={c.number || UNCODED} value={c.number || UNCODED}>
                {c.number ? `${c.number} ${c.name}` : "Uncoded"}
              </option>
            ))}
          </Select>
        </div>
        )}
        {!hideReviewed && (
        <div className="min-w-[8rem] flex-1">
          <Label htmlFor="tl-reviewed">Reviewed</Label>
          <Select
            id="tl-reviewed"
            value={f.reviewed}
            onChange={(e) => f.setReviewed(e.target.value as "" | "yes" | "no")}
            className="!py-1 !text-xs"
          >
            <option value="">All</option>
            <option value="yes">Reviewed</option>
            <option value="no">Not reviewed</option>
          </Select>
        </div>
        )}
        {/* One control, two shapes of answer — a span of days or a single one —
            because "when" is one question, and splitting it across two controls
            makes you decide which you're using before you can answer it.

            RANGES FIRST, Custom range at the top of them: the wider the answer,
            the earlier it sits, so the list reads from "a span I'll name" down
            through the weeks to one day. */}
        <div className="min-w-[11rem] flex-1">
          <Label htmlFor="tl-day">Date</Label>
          <Select
            id="tl-day"
            value={f.day}
            onChange={(e) => f.pickDate(e.target.value)}
            className="!py-1 !text-xs"
          >
            <option value="">All dates</option>
            <optgroup label="A range">
              <option value={CUSTOM_RANGE}>Custom range…</option>
              {f.present.weeks.map((w) => (
                <option key={w.from} value={`${WEEK}${w.from}:${w.to}`}>
                  Week of {shortDay(w.from)} – {shortDay(w.to)} · {w.count}
                </option>
              ))}
            </optgroup>
            {f.present.days.length > 0 && (
              <optgroup label="One day">
                {f.present.days.map((d) => (
                  <option key={d.day} value={d.day}>
                    {dayLabel(d.day)} · {d.count}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
        </div>
        {/* Also offered while a Custom range sits empty: the boxes are on screen
            by then, so a way out of them has to be too. */}
        {(f.on || f.day) && (
          <Button variant="secondary" size="sm" onClick={f.clear}>
            Clear
          </Button>
        )}
      </div>

      {/* The two ends of the range, shown for a picked week as well as a custom
          one — so the week you chose is legible as dates, and nudging either end
          just makes it custom rather than sending you back to the select. */}
      {f.range && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="tl-from">From</Label>
            <input
              id="tl-from"
              type="date"
              value={f.from}
              onChange={(e) => {
                f.pickDate(CUSTOM_RANGE);
                f.setFrom(e.target.value);
              }}
              className="rounded-inner border border-line-strong bg-white px-2 py-1 text-xs dark:bg-ink-raised"
            />
          </div>
          <div>
            <Label htmlFor="tl-to">To</Label>
            <input
              id="tl-to"
              type="date"
              value={f.to}
              onChange={(e) => {
                f.pickDate(CUSTOM_RANGE);
                f.setTo(e.target.value);
              }}
              className="rounded-inner border border-line-strong bg-white px-2 py-1 text-xs dark:bg-ink-raised"
            />
          </div>
          {/* A backwards range matches nothing and looks like a bug in the list
              rather than in the dates. */}
          {f.from && f.to && f.from > f.to ? (
            <p className="pb-1 text-[11px] font-semibold text-warn">
              From is after To — nothing can match.
            </p>
          ) : (
            <p className="pb-1 text-[11px] text-neutral-400">
              Leave either end empty for &ldquo;everything since&rdquo; or &ldquo;everything up
              to&rdquo;.
            </p>
          )}
        </div>
      )}

      {!hideGroup && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase tracking-wide text-neutral-400">Group</span>
          <TimeGroupSwitch filters={f} />
        </div>
      )}
    </div>
  );
}
