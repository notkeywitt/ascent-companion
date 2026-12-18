"use client";

import { useEffect, useMemo, useState } from "react";
import { Checkbox, Chip, IconButton, Segmented } from "@/components/ui";
import { JtLink } from "@/components/JtLink";
import { jtTimeUrl } from "@/lib/jtLinks";
import { orgDay } from "@/lib/orgTime";
import { UNCODED, calendarWeeks, dayLabel, shortDay } from "@/lib/timeEntryDates";
import { money, money0 } from "@/lib/money";
import {
  TimeFilterStrip,
  dayOfEntry,
  hrs,
  rateOf,
  type CodeHeadroom,
  type TimeEntryRow,
  type TimeFilters,
} from "./TimeFilters";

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
// The row type, the filter state and the filter controls live in
// ./TimeFilters.tsx, and the bulk recode drawer in ./TimeRecodeCard.tsx. Both
// are re-exported here because this component is the one entry point its
// callers know.
export * from "./TimeFilters";
export { TimeRecodeCard } from "./TimeRecodeCard";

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
