"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Chip,
  FilterChip,
  IconButton,
  Label,
  Input,
  Segmented,
  Select,
  SelectButton,
} from "@/components/ui";
import { Menu, MenuItem, MenuSeparator } from "@/components/Menu";
import { CostCodeSelect, type Option } from "@/components/CostCodeSelect";
import { JtLink } from "@/components/JtLink";
import { jtTimeUrl } from "@/lib/jtLinks";
import { orgDay } from "@/lib/orgTime";
import {
  CUSTOM_RANGE,
  UNCODED,
  WEEK,
  addDays,
  calendarWeeks,
  dayLabel,
  rangeOfSelection,
  shortDay,
  weekStart,
} from "@/lib/timeEntryDates";
import { money, money0 } from "@/lib/money";
import { setUrlParam } from "@/lib/urlParam";

/**
 * THE MONTH'S TIME ENTRIES — one list, rendered by both surfaces that show it.
 *
 * Labor Review (`/labor-review`) and the Tracking Sheets board's "Time & labor"
 * panel are the same list of the same entries against the same budget, and they
 * were two hand-written ones. They drifted exactly the way BillCodingCard's two
 * callers did before that was consolidated: Labor Review grew multi-select,
 * bulk recode, the flag mark and a budget-left chip on every row; the board grew
 * a week/date picker, group-by and a per-entry editor. Neither ever got the
 * other's work, and the office met a different list depending on which door it
 * came through.
 *
 * So the list is HERE, once, and both pages render it. Everything either of
 * them had, both of them now have.
 *
 * WHAT'S SHARED AND WHAT ISN'T. This owns the entries: filtering them, grouping
 * them, drawing them, and the selection the page acts on. It owns no decisions
 * about MONEY — `codeOf` and `headroomFor` are supplied, because the two pages
 * legitimately disagree about what a code has left (the board counts draft
 * bills in headroom; Labor Review doesn't load them), and that disagreement is
 * documented on each page rather than papered over here.
 *
 * WHAT A RECODE IS is likewise the caller's business: this component stages
 * nothing and writes nothing. It reports what's selected and what's flagged.
 */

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

// Date helpers live in a pure module so the unit suite can reach them — see
// src/lib/timeEntryDates.ts. Re-exported here because this component is the one
// entry point its callers know.
export {
  CUSTOM_RANGE,
  UNCODED,
  WEEK,
  addDays,
  dayLabel,
  rangeOfSelection,
  shortDay,
  weekStart,
} from "@/lib/timeEntryDates";

const hrs = (n: number) => `${n.toFixed(1)}h`;
/**
 * What an entry is charged at, read back off the money: JobTread keeps the rate
 * on the MEMBERSHIP's pay type, not on the entry, so cost ÷ hours is the only
 * per-entry answer. Cents only when there are any — a rate is usually whole
 * dollars and "$85.00/h" is two characters of noise on every row. Null on a
 * running entry, which has no hours yet to divide by.
 */
const rateOf = (cost: number, hours: number): string | null => {
  if (!(hours > 0)) return null;
  const r = cost / hours;
  return `$${r.toLocaleString(undefined, {
    maximumFractionDigits: Number.isInteger(r) ? 0 : 2,
  })}/h`;
};

/** The day an entry belongs to, read in the ORG's zone — never sliced off the
 *  ISO string, which would push an afternoon entry onto the next day. */
const dayOfEntry = (t: TimeEntryRow) => orgDay(t.startedAt);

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

// ---------------------------------------------------------------------------
// THE ROWS
// ---------------------------------------------------------------------------

/* ----------------------------------------------------------------- calendar */

/** A day's entries by person, names A–Z, each person's entries in input order. */
function byEmployee(list: TimeEntryRow[]): [string, TimeEntryRow[]][] {
  const m = new Map<string, TimeEntryRow[]>();
  for (const t of list) m.set(t.employee, [...(m.get(t.employee) ?? []), t]);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * THE MONTH AS A GRID — the same visible entries, laid out by the day they were
 * worked instead of stacked in groups.
 *
 * The list answers "what landed on this cost code"; the calendar answers "who
 * was on site that week", which is the question a crew's hours actually get
 * challenged on. It is deliberately the EXPANDED view: a day holds one block per
 * person, and every entry draws its own code/hours line inside it, so there is
 * nothing to unfold.
 *
 * Read-and-open, not select: the checkbox column has no place in a 50px cell,
 * and bulk recode belongs to the list. A cell's entry opens the same editor a
 * row does.
 */
function TimeCalendar({
  entries,
  codeOf,
  onEdit,
  editingId,
  isMoved,
}: {
  entries: TimeEntryRow[];
  codeOf: (t: TimeEntryRow) => string;
  onEdit?: (id: string) => void;
  editingId?: string | null;
  isMoved: (t: TimeEntryRow) => boolean;
}) {
  const byDay = useMemo(() => {
    const m = new Map<string, TimeEntryRow[]>();
    for (const t of entries) {
      const d = dayOfEntry(t);
      if (!d) continue;
      const list = m.get(d);
      if (list) list.push(t);
      else m.set(d, [t]);
    }
    return m;
  }, [entries]);

  const dated = [...byDay.keys()].sort();
  const weeks = dated.length > 0 ? calendarWeeks(dated[0], dated[dated.length - 1]) : [];
  const undated = entries.filter((t) => !dayOfEntry(t));
  const today = orgDay(new Date().toISOString());

  if (weeks.length === 0 && undated.length === 0) {
    return (
      <p className="border-t border-line-soft px-3 py-3 text-xs text-neutral-500">
        No dated time entries to lay out.
      </p>
    );
  }

  return (
    <div className="border-t border-line-soft">
      {/* Seven columns do not fit a phone at a readable size, so the grid keeps
          its width and scrolls sideways rather than crushing a day to 40px. */}
      <div className="overflow-x-auto">
        <div className="min-w-[42rem] p-2">
          <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[10px] uppercase tracking-wide text-neutral-400">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {weeks.flat().map((day) => {
              const list = byDay.get(day) ?? [];
              const dayHours = list.reduce((n, t) => n + t.hours, 0);
              return (
                <div
                  key={day}
                  className={`min-h-[5.5rem] rounded-inner border p-1 ${
                    list.length > 0
                      ? "border-line bg-white dark:bg-ink-raised"
                      : "border-line-soft bg-neutral-50/60 dark:bg-white/[0.02]"
                  } ${day === today ? "ring-1 ring-accent" : ""}`}
                >
                  <div className="mb-1 flex items-baseline justify-between gap-1 px-0.5">
                    <span className="text-[11px] font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                      {Number(day.slice(8, 10))}
                    </span>
                    {dayHours > 0 && (
                      <span className="text-[11px] font-semibold tabular-nums">
                        {hrs(dayHours)}
                      </span>
                    )}
                  </div>
                  {/* One block per person, one line per code/hours entry: a
                      crew of four with split days read as a dozen near-identical
                      blocks, and the name repeated on every one of them. */}
                  <div className="flex flex-col gap-0.5">
                    {byEmployee(list).map(([employee, rows]) => (
                      <div
                        key={employee}
                        className="rounded-chip bg-neutral-100 px-1 py-0.5 text-[11px] leading-tight dark:bg-white/[0.06]"
                      >
                        <span className="flex items-baseline justify-between gap-1 font-semibold">
                          <span className="min-w-0 truncate">{employee}</span>
                          {rows.length > 1 && (
                            <span className="shrink-0 tabular-nums">
                              {hrs(rows.reduce((n, t) => n + t.hours, 0))}
                            </span>
                          )}
                        </span>
                        {rows.map((t) => {
                          const body = (
                            <>
                              <span className="min-w-0 truncate">{codeOf(t) || "uncoded"}</span>
                              <span className="shrink-0 tabular-nums">{hrs(t.hours)}</span>
                            </>
                          );
                          const cls = `flex w-full items-baseline justify-between gap-1 rounded-chip px-0.5 text-left text-neutral-500 transition dark:text-neutral-400 ${
                            isMoved(t) ? "bg-amber-50 dark:bg-amber-950/30" : ""
                          } ${editingId === t.id ? "ring-1 ring-accent" : ""} ${
                            onEdit ? "hover:bg-accent/10" : ""
                          }`;
                          return onEdit ? (
                            <button
                              key={t.id}
                              id={`time-${t.id}`}
                              type="button"
                              onClick={() => onEdit(t.id)}
                              title={`${t.employee} · ${hrs(t.hours)} · ${money(t.cost)}${t.notes ? ` — ${t.notes}` : ""}`}
                              className={cls}
                            >
                              {body}
                            </button>
                          ) : (
                            <span
                              key={t.id}
                              title={`${t.employee} · ${hrs(t.hours)} · ${money(t.cost)}`}
                              className={cls}
                            >
                              {body}
                            </span>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* An entry with no start time has no square to sit in, and dropping it
          silently would hide hours. */}
      {undated.length > 0 && (
        <p className="border-t border-line-soft px-3 py-2 text-[12px] text-neutral-500 dark:text-neutral-400">
          {undated.length} entr{undated.length === 1 ? "y has" : "ies have"} no date and cannot be
          placed — switch to the list to see {undated.length === 1 ? "it" : "them"}.
        </p>
      )}
    </div>
  );
}

export interface TimeEntryListProps {
  filters: TimeFilters;
  /** The Group switch is drawn by the caller (TimeGroupSwitch). */
  hideGroup?: boolean;
  /** The caller shows the filter strip itself (behind a Filter icon). */
  hideFilters?: boolean;
  /** The job these entries belong to, so a row's ↗ opens THAT job's time page
   *  rather than the org's. Omitted → the org-wide one (lib/jtLinks). */
  jobId?: string;
  /** Every entry in the month, for the "12 of 87" line. */
  monthEntries: TimeEntryRow[];
  /** The cost code an entry sits under NOW — a staged move winning. */
  codeOf: (t: TimeEntryRow) => string;
  /** What that code has left after staged moves, or null when it has no budget row.
   *  Omitted → the chip shows the code and its cost only: a list that spans
   *  every job has no one budget to read "left" from. */
  headroomFor?: (code: string) => CodeHeadroom | null;
  /** True when the entry has been staged onto a different code than JobTread has. */
  isMoved: (t: TimeEntryRow) => boolean;
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  /** Given → each row carries the review flag. */
  onFlag?: (id: string, flagged: boolean) => void;
  /**
   * Given → CLICKING A ROW opens that one entry, for the surfaces that can edit
   * one (hours, day, code, job). Selection stays on the checkbox either way, so
   * a host with no editor keeps a row that selects and nothing is lost.
   */
  onEdit?: (id: string) => void;
  editingId?: string | null;
  /** Shown when the month has entries but the filters leave none. */
  emptyFiltered?: React.ReactNode;
}

/**
 * The clickable body of a row — everything right of the checkbox.
 *
 * A BUTTON where the host can open one entry (Tracking Sheets' panel), because
 * the row IS the way in: reading "8h on General Labor" and wanting to look at
 * it is one motion, and a ✎ made the office aim at a glyph for it. A LABEL for
 * the checkbox where the host has no editor (Labor Review), where selecting is
 * the only thing a row does and taking that off the row would leave it inert.
 */
function RowBody({
  t,
  onEdit,
  editing,
  children,
}: {
  t: TimeEntryRow;
  onEdit?: (id: string) => void;
  editing: boolean;
  children: React.ReactNode;
}) {
  const cls =
    "flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-2.5 pl-1 pr-3 text-left transition hover:bg-accent/5 dark:hover:bg-white/5";
  if (!onEdit) {
    return (
      <label htmlFor={`tel-sel-${t.id}`} className={cls}>
        {children}
      </label>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onEdit(t.id)}
      aria-expanded={editing}
      title="Open this entry — hours, day, cost code, job"
      className={cls}
    >
      {children}
    </button>
  );
}

export function TimeEntryList({
  filters,
  hideGroup = false,
  hideFilters = false,
  jobId,
  monthEntries,
  codeOf,
  headroomFor,
  isMoved,
  selected,
  onSelectedChange,
  onFlag,
  onEdit,
  editingId,
  emptyFiltered,
}: TimeEntryListProps) {
  const f = filters;
  const visible = f.visible;
  const grouped = f.groupBy !== "none";

  /**
   * Which groups are OPEN. Empty by default, so a grouped list opens as a set
   * of headers you can read in one screen — a month of labor grouped by cost
   * code is a dozen headings and two hundred rows, and the headings are the
   * answer most of the time.
   *
   * A filter force-opens everything: narrowing to one person and then finding
   * every group shut reads as "no results".
   */
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  useEffect(() => setOpenGroups(new Set()), [f.groupBy]);

  /**
   * List or calendar. The calendar is the FULLY EXPANDED reading of the same
   * filtered entries: every one draws its own line, in the day it was worked,
   * so there is nothing to unfold. Grouping does not apply to it — the Group
   * control stays put rather than vanishing, so switching back lands you in the
   * arrangement you left.
   */
  const [view, setView] = useState<"list" | "calendar">("list");
  const isOpen = (key: string) => !grouped || f.on || openGroups.has(key);
  const toggleGroup = (key: string) =>
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const allOpen = grouped && f.groups.every((g) => openGroups.has(g.key));

  /**
   * WHAT "SHOWN" MEANS TO THE SELECT-ALL: the rows actually drawn, not every row
   * the filters left. A grouped list opens with its groups SHUT, so `visible`
   * there is a couple of hundred entries behind a dozen headings — ticking the
   * box selected all of them and the next recode moved a month of hours instead
   * of the day that was open.
   *
   * The calendar view draws every filtered entry on its own line, so there it is
   * `visible` again; so it is in an ungrouped list, and in a filtered one, where
   * `isOpen` force-opens everything.
   */
  const shown = useMemo(() => {
    if (view === "calendar" || !grouped || f.on) return visible;
    return f.groups.filter((g) => openGroups.has(g.key)).flatMap((g) => g.entries);
  }, [view, grouped, f.on, f.groups, openGroups, visible]);

  const allShownSelected = shown.length > 0 && shown.every((t) => selected.has(t.id));
  const toggleOne = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectedChange(next);
  };
  const toggleAllShown = () => {
    const next = new Set(selected);
    if (allShownSelected) for (const t of shown) next.delete(t.id);
    else for (const t of shown) next.add(t.id);
    onSelectedChange(next);
  };

  return (
    <>
      {!hideFilters && <TimeFilterStrip filters={f} hideGroup={hideGroup} />}

      {/* What's on screen when that isn't the whole month, and what narrowed it,
          in words. A range especially: "12 of 87 shown" reads as a mistake until
          you can see it means Aug 10 – Aug 16. */}
      {f.on && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 border-t border-line-soft px-3 py-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
          <span className="min-w-0">
            {visible.length} of {monthEntries.length} shown · {hrs(f.shownHours)}
            {(() => {
              const bits: string[] = [];
              if (f.employees.size > 0) bits.push([...f.employees].join(", "));
              if (f.code) bits.push(f.code === UNCODED ? "uncoded" : f.code);
              if (f.rangeOn && f.range) {
                bits.push(
                  f.range.from && f.range.to
                    ? `${shortDay(f.range.from)} – ${shortDay(f.range.to)}`
                    : f.range.from
                      ? `from ${shortDay(f.range.from)}`
                      : `up to ${shortDay(f.range.to)}`,
                );
              } else if (f.day && !f.range) {
                bits.push(dayLabel(f.day));
              }
              return bits.length > 0 ? ` · ${bits.join(" · ")}` : "";
            })()}
          </span>
          <span className="font-semibold tabular-nums">{money(f.shownCost)}</span>
        </div>
      )}

      {visible.length === 0 ? (
        <p className="border-t border-line-soft px-3 py-3 text-xs text-neutral-500">
          {emptyFiltered ?? "No time entries match those filters."}
        </p>
      ) : (
        <>
          {/* Select-all, and what's selected — the header of a list you ACT on. */}
          <div className="flex items-center justify-between gap-2 border-t border-line-soft px-3 py-2">
            <label className="flex min-w-0 items-center gap-2 text-xs">
              <Checkbox
                checked={allShownSelected}
                onChange={toggleAllShown}
                // Nothing drawn, nothing to tick — a box that looks live and
                // does nothing is worse than one that says why.
                disabled={shown.length === 0 && selected.size === 0}
              />
              <span className="truncate">
                {selected.size > 0
                  ? `${selected.size} selected`
                  : shown.length === 0
                    ? "Open a group to select its entries"
                    : shown.length === visible.length
                      ? "Select all shown"
                      : `Select all shown (${shown.length})`}
              </span>
            </label>
            <span className="flex shrink-0 items-center gap-3">
              <Segmented
                label="Show as"
                value={view}
                onChange={setView}
                options={[
                  { value: "list", label: "List" },
                  { value: "calendar", label: "Calendar" },
                ]}
              />
              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectedChange(new Set())}
                  className="text-[11px] font-semibold text-accent"
                >
                  Clear
                </button>
              )}
              {/* Hidden while a filter is on, because a filter already forces
                  every group open — the control would do nothing. */}
              {view === "list" && grouped && !f.on && f.groups.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setOpenGroups(allOpen ? new Set() : new Set(f.groups.map((g) => g.key)))
                  }
                  className="text-[11px] text-neutral-500 transition hover:text-accent dark:text-neutral-400"
                >
                  {allOpen ? "Collapse all" : "Expand all"}
                </button>
              )}
            </span>
          </div>

          {view === "calendar" ? (
            <TimeCalendar
              entries={visible}
              codeOf={codeOf}
              onEdit={onEdit}
              editingId={editingId}
              isMoved={isMoved}
            />
          ) : (
            f.groups.map((g) => (
              <div key={g.key || "all"}>
                {grouped &&
                  (() => {
                    // A phone reads the heading in two lines (DESIGN.md): the
                    // name and its total, then hours, rate and what the code
                    // has left. From `pad` it is the one line it always was.
                    const rate = rateOf(g.cost, g.hours);
                    const groupHead =
                      f.groupBy === "code" && headroomFor && g.entries.length > 0
                        ? headroomFor(codeOf(g.entries[0]))
                        : null;
                    return (
                      // The whole header is the toggle. Its figures are what a shut
                      // group has to be judged on, so the count rides beside them.
                      <button
                        type="button"
                        onClick={() => toggleGroup(g.key)}
                        aria-expanded={isOpen(g.key)}
                        disabled={f.on}
                        className="block w-full border-t border-line-soft bg-neutral-50 px-3 py-2 text-left text-xs font-semibold transition hover:bg-accent/5 disabled:cursor-default disabled:hover:bg-neutral-50 dark:bg-ink-raised/50 dark:hover:bg-white/5 dark:disabled:hover:bg-ink-raised/50 lg:py-1.5"
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="min-w-0 flex-1 truncate">
                            <span
                              aria-hidden
                              className={`mr-1.5 inline-block text-[9px] text-neutral-500 transition-transform dark:text-neutral-400 ${
                                isOpen(g.key) ? "rotate-90" : ""
                              } ${f.on ? "opacity-0" : ""}`}
                            >
                              ▶
                            </span>
                            {g.label}
                          </span>
                          <span className="shrink-0 tabular-nums text-neutral-500 max-pad:hidden dark:text-neutral-400">
                            {g.entries.length} · {hrs(g.hours)} · {money(g.cost)}
                          </span>
                          <span className="shrink-0 text-sm font-semibold tabular-nums pad:hidden">
                            {money(g.cost)}
                          </span>
                        </span>
                        <span className="mt-0.5 flex items-baseline justify-between gap-2 pl-4 font-normal pad:hidden">
                          <span className="min-w-0 truncate text-neutral-500 dark:text-neutral-400">
                            {hrs(g.hours)}
                            {rate ? ` · ${rate}` : ""} · {g.entries.length}{" "}
                            {g.entries.length === 1 ? "entry" : "entries"}
                          </span>
                          {groupHead && (
                            <span
                              className={`shrink-0 font-medium tabular-nums ${
                                groupHead.remaining < 0 ? "text-danger" : "text-neutral-500 dark:text-neutral-400"
                              }`}
                            >
                              {money0(groupHead.remaining)} left
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })()}
                {isOpen(g.key) && (
                  <ul className="border-t border-line-soft">
                    {g.entries.map((t) => {
                      const moved = isMoved(t);
                      const nowCode = codeOf(t);
                      // Headroom on the code this entry currently sits under —
                      // staged moves included, so the chip reacts as you recode.
                      const head = headroomFor ? headroomFor(nowCode) : null;
                      const over = Boolean(head) && (head as CodeHeadroom).remaining < 0;
                      return (
                        <li
                          key={t.id}
                          id={`time-${t.id}`}
                          className={`border-b border-line-soft text-[12px] last:border-0 ${
                            moved ? "bg-amber-50/60 dark:bg-amber-950/20" : ""
                          } ${editingId === t.id ? "bg-accent/10 dark:[&_input:not(:checked)]:border-neutral-400" : ""}`}
                        >
                          <div className="flex items-start">
                            {/* THE CHECKBOX IS THE SELECTION, and the only thing
                            that is: a strip down the left of the row, full row
                            height, so ticking several is a column of taps. The
                            row itself opens the entry (below), because a list
                            you read is a list you tap to look closer at. */}
                            <label
                              htmlFor={`tel-sel-${t.id}`}
                              className="flex shrink-0 cursor-pointer items-start self-stretch py-2.5 pl-3 pr-2 transition hover:bg-accent/5 dark:hover:bg-white/5"
                            >
                              <Checkbox
                                id={`tel-sel-${t.id}`}
                                checked={selected.has(t.id)}
                                onChange={() => toggleOne(t.id)}
                                className="mt-0.5"
                              />
                              <span className="sr-only">Select this entry</span>
                            </label>
                            <RowBody t={t} onEdit={onEdit} editing={editingId === t.id}>
                              <span className="min-w-0 flex-1">
                                {/* HOURS AND WHAT THEY COST, together on the
                                display line: a labor list is read for "how long
                                did this take" and "what did that come to", and
                                the two answers were a line apart. The hours
                                lead — they are the thing being reviewed — and
                                the money follows them, quieter. */}
                                <span className="flex items-baseline justify-between gap-2">
                                  <span className="min-w-0 truncate text-sm font-semibold">
                                    {t.employee}
                                  </span>
                                  <span className="shrink-0 text-base font-semibold tabular-nums">
                                    {hrs(t.hours)}
                                    <span className="ml-1.5 font-normal text-neutral-500 dark:text-neutral-400">
                                      {money0(t.cost)}
                                    </span>
                                  </span>
                                </span>
                                <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-neutral-500 dark:text-neutral-400">
                                  {/* The RATE, where the cost used to sit. The
                                      cost moved up beside the hours it comes
                                      from, and what belongs next to the pay
                                      type is the price that type charges. */}
                                  <span>
                                    {dayLabel(dayOfEntry(t))}
                                    {rateOf(t.cost, t.hours) ? ` · ${rateOf(t.cost, t.hours)}` : ""}
                                    {t.type ? ` · ${t.type}` : ""}
                                    {/* A list over every job names each row's
                                        job, unless the group heading already does. */}
                                    {t.jobName && f.groupBy !== "job" ? ` · ${t.jobName}` : ""}
                                  </span>
                                  <Chip
                                    tone={t.isApproved ? "success" : "warning"}
                                    title={
                                      t.isApproved
                                        ? "This time entry is approved in JobTread"
                                        : "This time entry is not yet approved in JobTread"
                                    }
                                  >
                                    {t.isApproved ? "approved" : "unapproved"}
                                  </Chip>
                                </span>
                                {/* The code chip, in the same shape a bill card
                                carries: code · what this charges it · what's
                                left there. Reads red once the code is over.
                                A staged entry shows it for the code it would
                                move TO, with the old one struck through. */}
                                <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px]">
                                  <span
                                    className={`inline-flex items-baseline gap-1.5 rounded-inner px-2 py-1 ${
                                      over
                                        ? "bg-red-50 text-danger dark:bg-red-950/40"
                                        : "bg-neutral-100 text-neutral-600 dark:bg-white/10 dark:text-neutral-300"
                                    }`}
                                    title={
                                      headroomFor
                                        ? `${head?.name ?? ""} — ${
                                            head ? money(head.remaining) : "no budget row"
                                          } remaining`
                                        : t.codeName
                                    }
                                  >
                                    <span className="tabular-nums">{nowCode || "uncoded"}</span>
                                    <span className="tabular-nums">{money0(t.cost)}</span>
                                    {headroomFor && (
                                      <>
                                        <span className="opacity-60">·</span>
                                        <span className="tabular-nums">
                                          {head ? `${money0(head.remaining)} left` : "no budget"}
                                        </span>
                                      </>
                                    )}
                                  </span>
                                  {moved && (
                                    <span className="truncate text-neutral-500 dark:text-neutral-400">
                                      moved from{" "}
                                      <span className="line-through">{t.code || "uncoded"}</span>
                                    </span>
                                  )}
                                </span>
                                {/* The note is what the crew actually typed about
                                the hours — the most useful line on the entry, so
                                it wraps in full rather than truncating, and it
                                is set at the employee's own size rather than the
                                [11px] the metadata around it uses. */}
                                {t.notes && (
                                  <span className="mt-1 block whitespace-pre-line text-[13px] italic leading-snug text-neutral-600 dark:text-neutral-300">
                                    {t.notes}
                                  </span>
                                )}
                              </span>
                            </RowBody>
                            {/* THE ENTRY, ON JOBTREAD. Outside the row body for the
                            same reason the flag is: nested in it, the tap would
                            also open the editor. `timeEntryId` opens the entry
                            itself rather than filtering to its day (lib/jtLinks). */}
                            <JtLink
                              href={jtTimeUrl({ jobId: jobId ?? t.jobId, userId: t.userId, entryId: t.id })}
                              title="Open this entry on JobTread's time page"
                              className="mt-1 flex h-11 w-8 shrink-0 items-center justify-center text-xs font-semibold text-neutral-400 transition hover:text-accent"
                            >
                              <span aria-hidden>↗</span>
                              <span className="sr-only">Open in JobTread</span>
                            </JtLink>
                            {/* Outside the row body on purpose — nested in it, every
                            tap on this would also open the editor. Small glyph,
                            full 44px target (IconButton). */}
                            {onFlag && (
                              <IconButton
                                label={t.flagged ? "Remove review flag" : "Flag for review"}
                                title={
                                  t.flagged
                                    ? "Flagged for review — tap to clear. Saved in the Assistant, not JobTread."
                                    : "Flag this entry for review. Saved in the Assistant, not JobTread."
                                }
                                aria-pressed={Boolean(t.flagged)}
                                onClick={() => onFlag(t.id, !t.flagged)}
                                className="mt-1"
                              >
                                <span
                                  aria-hidden
                                  className={`text-sm ${
                                    t.flagged ? "text-warn" : "opacity-50"
                                  }`}
                                >
                                  ⚑
                                </span>
                              </IconButton>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ))
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// THE RECODE DRAWER — what the selection is FOR
// ---------------------------------------------------------------------------

/**
 * Recode the selected time entries onto one budget leaf.
 *
 * Shared for the same reason the list is: this is the other half of "select
 * several entries and move them", and a copy on each page is a copy that
 * drifts. A RECODE stages: `onPick` hands the leaf back to the page, which owns
 * the staging and the Sync that writes it.
 *
 * APPROVING IS THE EXCEPTION, and writes from here. It follows the rule the
 * single-entry panel already follows (TimeCodingCard): a recode stages because
 * the whole point is trying a month of moves against the budget first, and an
 * approval has nothing to try — the hours are either good for payroll or they
 * are not. The write is one POST for the whole selection; the page is handed
 * the ids that landed so it can mark them without re-pulling, which matters
 * because Labor Review's reload would discard its staged recodes.
 *
 * A time entry, like a bill line, derives its cost code from the budget leaf it
 * points at, so `costItemId` is the whole edit. Confirmed live: the entry's
 * cost, minutes, pay type and approval all survive untouched, because a time
 * entry's cost is hours × the PAY TYPE's rate and owes nothing to the cost item.
 */
export function TimeRecodeCard({
  entries,
  jobId,
  codeOptions,
  leafOf,
  onPick,
  typeOf,
  onPickRate,
  isStaged,
  onUndo,
  onApproved,
  writes = true,
}: {
  entries: TimeEntryRow[];
  /** The job these entries belong to — see TimeEntryListProps.jobId. */
  jobId?: string;
  /** The legal targets — LABOR leaves, plus any leaf an entry already sits on. */
  codeOptions: Option[];
  /** The leaf an entry points at, staged moves winning. */
  leafOf: (t: TimeEntryRow) => string;
  onPick: (leafId: string) => void;
  /** The pay type an entry is on, staged changes winning. Defaults to JobTread's. */
  typeOf?: (t: TimeEntryRow) => string;
  /**
   * Given → the drawer can re-rate the whole selection. The host stages it the
   * same way it stages a recode; omit it on a surface that cannot.
   */
  onPickRate?: (type: string) => void;
  isStaged: (t: TimeEntryRow) => boolean;
  onUndo: (id: string) => void;
  /**
   * Given → the drawer can approve the selection. Called with the ids JobTread
   * actually approved, so the page marks those rows itself rather than
   * re-pulling the month (a reload would drop its staged recodes).
   */
  onApproved?: (ids: string[]) => void;
  /** The page's write gate. False → the button says so instead of trying. */
  writes?: boolean;
}) {
  const staged = entries.filter(isStaged);
  /* THE ↗ GOES WHERE THE SELECTION IS. JobTread's time page narrows by person
     and date (see lib/jtLinks), so a link built from the selection lands on
     exactly the entries in this drawer: one employee's one day when that is
     what's ticked, their span when several days are, and the whole crew's when
     the selection crosses people — on this job's own time page. */
  const jtHref = useMemo(() => {
    const days = entries.map(dayOfEntry).filter(Boolean).sort();
    const ids = entries.map((t) => (t.userId ?? "").trim());
    const one = new Set(ids);
    return jtTimeUrl({
      jobId,
      // One person only when EVERY entry names the same one — a selection with
      // an id missing from any row would filter the others out of view.
      userId: one.size === 1 && !one.has("") ? ids[0] : "",
      from: days[0],
      to: days[days.length - 1],
    });
  }, [entries, jobId]);
  /* ---- the rates this SELECTION can legally take ----
     JobTread keeps rates on the MEMBERSHIP, so a name one person carries is an
     HTTP 400 on anyone who doesn't ("Unknown time entry type"). The drawer
     therefore offers only the types EVERY selected person has — the safe
     intersection — and says so when that leaves nothing. The fetch is allowed
     to fail silently: /api/labor-rates/members is office/admin and this list is
     read further down the roles, in which case the control simply isn't there.

     Members are read once; which types are legal is recomputed from the
     selection, so re-ticking rows costs no request. */
  const [members, setMembers] = useState<Map<string, { name: string; hourlyRate: number }[]> | null>(
    null,
  );
  useEffect(() => {
    if (!onPickRate) return;
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/labor-rates/members", { cache: "no-store" });
        if (!r.ok) return;
        const b = await r.json();
        const rows = (b.members ?? []) as {
          userId?: string;
          types?: { name: string; hourlyRate: number }[];
        }[];
        if (alive) setMembers(new Map(rows.map((m) => [m.userId ?? "", m.types ?? []])));
      } catch {
        /* read-only nicety — the drawer works without it */
      }
    })();
    return () => {
      alive = false;
    };
  }, [onPickRate]);

  const rateOptions = useMemo(() => {
    if (!members) return null;
    const userIds = [...new Set(entries.map((t) => (t.userId ?? "").trim()))];
    // An entry with no user id behind it can't be checked, so nothing is safe.
    if (userIds.length === 0 || userIds.some((id) => !id)) return [];
    let common: { name: string; hourlyRate: number }[] | null = null;
    for (const id of userIds) {
      const mine = members.get(id) ?? [];
      common =
        common === null ? mine : common.filter((c) => mine.some((t) => t.name === c.name));
    }
    // One price only when every member charges the same for that name.
    return (common ?? []).map((c) => ({
      name: c.name,
      hourlyRate: userIds.every((id) =>
        (members.get(id) ?? []).some((t) => t.name === c.name && t.hourlyRate === c.hourlyRate),
      )
        ? c.hourlyRate
        : null,
    }));
  }, [members, entries]);

  /** The type every selected entry is on, or "" when they disagree. */
  const sharedType = (() => {
    const read = typeOf ?? ((t: TimeEntryRow) => t.type);
    const first = entries.length > 0 ? read(entries[0]) : "";
    return entries.length > 0 && entries.every((t) => read(t) === first) ? first : "";
  })();

  const [approving, setApproving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  /* Only the entries an approval would actually change: already-approved ones
     have nothing to write, and a RUNNING entry has no hours yet to approve —
     the same two exclusions the single-entry panel makes. */
  const toApprove = entries.filter((t) => !t.isApproved && t.endedAt !== null);
  const running = entries.filter((t) => !t.isApproved && t.endedAt === null).length;

  async function approveSelected() {
    if (toApprove.length === 0) return;
    const ids = toApprove.map((t) => t.id);
    setApproving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/labor-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvals: ids }),
      });
      const j = await r.json();
      if (j.error) {
        setMsg({ tone: "error", text: j.error });
      } else if (j.previewed) {
        setMsg({ tone: "error", text: j.message });
      } else {
        const done = (j.approved ?? []) as { id: string; ok: boolean; error?: string }[];
        const ok = done.filter((x) => x.ok);
        const failed = done.filter((x) => !x.ok);
        // The ones that landed are marked either way — a partial failure must
        // not leave nine approved entries showing as unapproved.
        if (ok.length > 0) onApproved?.(ok.map((x) => x.id));
        setMsg(
          failed.length > 0
            ? {
                tone: "error",
                text: `${ok.length} of ${done.length} approved. ${failed.length} failed: ${
                  failed[0].error ?? "unknown error"
                }`,
              }
            : {
                tone: "success",
                text: `Approved ${ok.length} ${ok.length === 1 ? "entry" : "entries"} in JobTread.`,
              },
        );
      }
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "Failed to approve" });
    } finally {
      setApproving(false);
    }
  }

  return (
    <Card className="max-h-below-header overflow-y-auto">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold">
          {entries.length} {entries.length === 1 ? "entry" : "entries"}
        </p>
        <JtLink
          href={jtHref}
          title="Open these entries on JobTread's time page"
          className="shrink-0 text-xs font-semibold text-neutral-400 transition hover:text-accent"
        >
          JT ↗
        </JtLink>
      </div>
      <p className="mb-3 text-xs text-neutral-500">
        {hrs(entries.reduce((s, t) => s + t.hours, 0))} ·{" "}
        {money(entries.reduce((s, t) => s + t.cost, 0))}
      </p>

      <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
        Code {entries.length === 1 ? "this entry" : "all selected"} to
      </span>
      <CostCodeSelect
        options={codeOptions}
        value={
          // One shared value only when every selected entry agrees — otherwise
          // the box would claim a code most of them aren't on.
          entries.length > 0 && entries.every((t) => leafOf(t) === leafOf(entries[0]))
            ? leafOf(entries[0])
            : ""
        }
        onChange={onPick}
      />
      <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
        Only cost codes with a budget line are targets. Recoding moves the hours and their cost to
        another code — it never changes the amount, the pay type, or approval. Nothing is written
        until you Sync.
      </p>

      {/* ---- the labor rate, for the whole selection ----
          The recode's twin: the code says which budget line the hours land on,
          the rate says what they cost. Staged the same way, so one Save writes
          both. Only shown where the host can stage it AND the selection has a
          rate they can all legally take. */}
      {onPickRate && rateOptions !== null && (
        <div className="mt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Rate for {entries.length === 1 ? "this entry" : "all selected"}
          </span>
          {rateOptions.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
              These people share no pay type, so there is no rate that can be set on all of them.
              Select one person&apos;s entries to re-rate them.
            </p>
          ) : (
            <>
              <Select
                value={sharedType}
                disabled={!writes}
                onChange={(e) => onPickRate(e.target.value)}
              >
                <option value="">
                  {sharedType ? "Leave as it is" : "Mixed rates — pick one to set them all"}
                </option>
                {rateOptions.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                    {t.hourlyRate != null ? ` — ${money(t.hourlyRate)}/h` : ""}
                  </option>
                ))}
              </Select>
              <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                Re-rates every selected entry: JobTread recalculates its cost as that entry&apos;s
                own hours × this rate. Nothing is written until you Sync.
              </p>
            </>
          )}
        </div>
      )}

      {/* ---- approving the selection ----
          Under the recode and behind its own rule: this one writes when pressed,
          so it is separated by a line rather than sitting in the same block as
          a control that stages. */}
      {onApproved && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Approve
          </span>
          {toApprove.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
              {running > 0
                ? `Nothing to approve — ${running} of these ${
                    running === 1 ? "is" : "are"
                  } still running.`
                : "Every selected entry is already approved."}
            </p>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={approveSelected}
                disabled={!writes || approving}
                className="w-full"
              >
                {approving
                  ? "Approving…"
                  : `Approve ${toApprove.length} selected ${
                      toApprove.length === 1 ? "entry" : "entries"
                    }`}
              </Button>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                {writes
                  ? "Writes to JobTread now — unlike a recode, it isn't staged. It marks the hours approved and changes nothing else."
                  : "Writes are off, so nothing would reach JobTread."}
                {running > 0 &&
                  ` ${running} still-running ${running === 1 ? "entry is" : "entries are"} skipped.`}
              </p>
            </>
          )}
          {msg && (
            <Banner tone={msg.tone} className="mt-2 !py-1.5 !text-[11px]">
              {msg.text}
            </Banner>
          )}
        </div>
      )}

      {staged.length > 0 && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Staged
          </span>
          <ul className="space-y-1">
            {staged.map((t) => (
              <li key={t.id} className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="min-w-0 truncate">
                  {t.employee} · {dayLabel(dayOfEntry(t))}
                </span>
                <button
                  type="button"
                  onClick={() => onUndo(t.id)}
                  className="shrink-0 font-semibold text-accent"
                >
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
