"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button, Card, Checkbox, IconButton, Loading, tableCls } from "@/components/ui";
import { money } from "@/lib/money";
import { orgParts, prettyClock } from "@/lib/orgTime";
import { AddTimeCard } from "@/app/trackingsheet/AddTimeCard";
import { laborOptions } from "@/app/trackingsheet/TimeCodingCard";
import { laborHours, rateMismatch, sumCost, sumHours } from "./laborMath";
import type { RateChange } from "@/lib/laborRateMatch";
import type { RowMark } from "@/lib/invoiceDrift";
import { InvoiceDriftTag } from "@/components/InvoiceDriftTag";
import { levelsFor, rowShows, rowShowsRate, type LaborDim, type LaborGroup } from "./laborTree";

/**
 * THE labor card: one card per group (a job, by default), then each employee,
 * each cost code, and its entries. Every level collapses. The Labor page and a
 * job's Tracking sheet both draw it, so a change here shows on both. The page
 * owns the data and every save; the optional props are what only one of them
 * adds (the Tracking sheet's flag, budget left per code, its filters).
 */

export interface Entry {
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
  /** Flagged for review in the Assistant (the Tracking sheet's ⚑). */
  flagged?: boolean;
}
export interface BudgetLeaf {
  id: string;
  number: string;
  name: string;
  detail?: string;
  costType?: string;
  cost?: number;
}

export interface CostCode {
  number: string;
  name: string;
  labor: number;
  laborHours: number;
  split: { labor: number };
}
export const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });

/**
 * A cost code's name for a row: "1000 Office Admin". When the code and the name are the
 * same words (or the name already starts with the code), say it once.
 */
export function codeLabel(code: string, name: string): string {
  const c = (code || "").trim();
  const n = (name || "").trim();
  if (!c) return n && n.toLowerCase() !== "uncoded" ? `Uncoded ${n}` : "Uncoded";
  if (!n) return c;
  const [lc, ln] = [c.toLowerCase(), n.toLowerCase()];
  if (lc === ln || ln.startsWith(`${lc} `)) return n;
  if (lc.startsWith(`${ln} `)) return c;
  return `${c} ${n}`;
}

export function spanLabel(e: Entry): string {
  const s = orgParts(e.startedAt).time;
  const t = orgParts(e.endedAt).time;
  if (!s) return "";
  return t ? `${prettyClock(s)} – ${prettyClock(t)}` : `${prettyClock(s)} – running`;
}

/** Hours add as whole minutes and dollars as whole cents (laborMath.ts), so a total is exactly its rows. */
export const sum = (xs: Entry[], k: "hours" | "cost") => (k === "hours" ? sumHours(xs) : sumCost(xs));

/** Group by a key, keeping first-seen order. */
export function groupBy<T>(xs: T[], key: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return [...m.entries()];
}

/** Entries inside a card: employee, then cost code, then start time. */
export const inCardOrder = (a: Entry, b: Entry) =>
  a.employee.localeCompare(b.employee) ||
  a.code.localeCompare(b.code, undefined, { numeric: true }) ||
  String(a.startedAt).localeCompare(String(b.startedAt));

/**
 * Job cards in JobTread's Jobs page order: customer A–Z as written ("Ferron",
 * "Genna Gormley", "Kevin Berger"), then job name, with Ascent's own jobs
 * (Office, Electrical, Shop) last. `name` is "Customer — Job".
 */
export const jobCardOrder = (a: string, b: string) =>
  (/^ascent\b/i.test(a) ? 1 : 0) - (/^ascent\b/i.test(b) ? 1 : 0) ||
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** Approve one entry (POST /api/time-entry). Returns the error, or "" when saved. */
export async function saveApproval(id: string): Promise<string> {
  const r = await fetch("/api/time-entry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, isApproved: true }),
  });
  const b = await r.json();
  return b.error || (b.previewed ? b.message || "Not saved" : "");
}

/* ------------------------------------------------------------------ one job */

export function JobCard({
  jobId,
  name,
  list,
  dayEntries,
  writes,
  budget,
  leaves,
  openId,
  selected,
  staged,
  drafts,
  onToggle,
  onToggleAll,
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
  link,
  tools,
  top,
  bottom,
  open,
  onOpenChange,
  onFlag,
  headroomFor,
  drift,
  slim = false,
  mode = "job",
  readOnly = false,
}: {
  jobId: string;
  name: string;
  list: Entry[];
  /** Every entry on the page (all jobs), so Add time starts after the
   *  person's last stop that day. Defaults to this job's entries. */
  dayEntries?: Entry[];
  writes: boolean;
  budget: Map<string, CostCode> | "error" | null;
  leaves: BudgetLeaf[] | undefined;
  openId: string;
  selected: Set<string>;
  staged: { has: (id: string) => boolean };
  drafts: Record<string, unknown>;
  onToggle: (id: string) => void;
  /** Tick (true) or untick every entry in this card. */
  onToggleAll: (ids: string[], on: boolean) => void;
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
  /** The link beside the name. Default: the job's Tracking sheet. null = none. */
  link?: { href: string; label: string } | null;
  /** Extra header controls, before the totals (the Tracking sheet's filter button). */
  tools?: ReactNode;
  /** Shown under the header while the card is open (filters). */
  top?: ReactNode;
  /** Shown under the entries while the card is open (the recode drawer). */
  bottom?: ReactNode;
  /** The card's own open state, when the page controls it (the Tracking sheet opens it from elsewhere). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Offer the ⚑ review flag on each entry. */
  onFlag?: (id: string, flagged: boolean) => void;
  /** Budget left on a cost code, shown on its heading (red when over). */
  headroomFor?: (code: string) => { remaining: number } | null;
  /** Entries that no longer match their draft client invoice (src/lib/invoiceDrift.ts), by id. */
  drift?: Record<string, RowMark>;
  /** A header the height of the Tracking sheet's Bills row (owner, 2026-12-13):
   *  a smaller name, and the buttons keep their tap size without adding height. */
  slim?: boolean;
  /** What the card stands for (the page's Group by). What sits inside it is every other
   *  dimension, never the card's own, so no heading repeats (`laborTree.ts`). */
  mode?: LaborGroup;
  /** Look only (the Bookkeeper page): no ticks, no Add time, and an entry
   *  opens nothing, approves nothing and flags nothing. */
  readOnly?: boolean;
}) {
  const options = useMemo(
    () => (leaves ? laborOptions(leaves, list.map((e) => e.costItemId)) : []),
    [leaves, list],
  );
  const byCode = useMemo(() => groupBy(list, (e) => e.code || "—"), [list]);
  const allOn = list.length > 0 && list.every((e) => selected.has(e.id));
  // Groups tapped away from their starting state: "card", "e|<employee>",
  // "c|<employee>|<code key>". Only the lowest level, each cost code's
  // entries, starts collapsed: a card opens as people and their codes.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const cols = onFlag ? ENTRY_COLS_FLAG : ENTRY_COLS;
  const shut = { has: (k: string) => (k.startsWith("c|") ? !flipped.has(k) : flipped.has(k)) };
  const head = link === undefined && jobId ? { href: `/jobs-hub?jobId=${encodeURIComponent(jobId)}&ym=${ym}`, label: "Tracking sheet ↗" } : link;
  const fold = (k: string) =>
    setFlipped((s) => {
      const next = new Set(s);
      if (!next.delete(k)) next.add(k);
      return next;
    });
  const cardOpen = open ?? !shut.has("card");
  const foldCard = () => (onOpenChange ? onOpenChange(!cardOpen) : fold("card"));

  const levels = levelsFor(mode);
  const show = rowShows(mode);
  const forceRate = rowShowsRate(mode);

  /** A group's entries, each saying whatever no heading above it does. */
  const entryRows = (rows: Entry[], mixed: boolean) => (
    <div className="ml-7 divide-y divide-line-soft border-l border-line-soft md:ml-10">
      {rows.map((e) => (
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
          onFlag={onFlag}
          readOnly={readOnly}
          showRate={mixed || forceRate}
          show={show}
          cols={cols}
          drift={drift?.[e.id]}
        />
      ))}
    </div>
  );

  /** One heading level (a person or a job) and, under it, the next level down. */
  const renderLevel = (rows: Entry[], depth: number, path: string): ReactNode => {
    const level = levels[depth];
    if (!level) return <div className="pl-3 md:pl-4">{entryRows(rows, groupRate(rows).mixed)}</div>;
    if (level === "code") {
      return groupBy(rows, (e) => `${e.code}|${e.costItemId}`).map(([key, codeRows]) => {
        const rate = groupRate(codeRows);
        const fk = `c|${path}${key}`;
        return (
          <div key={key} className="pl-3 md:pl-4">
            {/* Wide screens: the code's hours and total line up under the Hours and Total headings. */}
            {/* A phone: two lines, the code and its total, then its rate and hours under the name. */}
            <div className={`flex flex-wrap items-center gap-x-2 px-3 pb-1 pt-3 text-sm md:grid md:flex-nowrap ${cols}`}>
              <span className="flex min-w-0 flex-1 items-center gap-2 md:col-span-2">
                <Fold
                  open={!shut.has(fk)}
                  label={codeLabel(codeRows[0].code, codeRows[0].codeName)}
                  onClick={() => fold(fk)}
                />
                <span className="min-w-0 truncate font-semibold">
                  {codeLabel(codeRows[0].code, codeRows[0].codeName)}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums md:hidden">{money(sum(codeRows, "cost"))}</span>
              <span className="-mt-1 basis-full truncate pl-7 text-xs tabular-nums text-neutral-500 md:hidden dark:text-neutral-400">
                {codeSub(codeRows, rate.label)}
                {headroomFor && <Left head={headroomFor(codeRows[0].code)} />}
              </span>
              <span className={`hidden md:block ${SUM_CLS}`}>{rate.label}</span>
              <span className={`hidden md:block ${SUM_CLS}`}>{laborHours(sum(codeRows, "hours"))}</span>
              <span className={`hidden md:block ${SUM_CLS}`}>{money(sum(codeRows, "cost"))}</span>
              {headroomFor && (
                <span className="hidden text-right text-xs font-semibold tabular-nums text-neutral-500 md:block dark:text-neutral-400">
                  <Left head={headroomFor(codeRows[0].code)} />
                </span>
              )}
            </div>
            {!shut.has(fk) && entryRows(codeRows, rate.mixed)}
          </div>
        );
      });
    }
    const of = (e: Entry) => (level === "job" ? e.jobName || "No job" : e.employee);
    return groupBy(rows, of).map(([name, sub]) => {
      const fk = `${level === "job" ? "j" : "e"}|${path}${name}`;
      return (
        <section key={fk} className="border-b border-line-soft last:border-0">
          {/* The first heading carries the Rate / Hours / Total headings, over the entries' columns. */}
          <div className={`flex items-center gap-2 bg-neutral-50 px-3 py-2 md:grid md:items-center dark:bg-white/5 ${cols}`}>
            <span className="flex min-w-0 flex-1 items-center gap-2 md:col-span-2">
              <Fold open={!shut.has(fk)} label={name} onClick={() => fold(fk)} />
              <h3 className="min-w-0 truncate text-sm font-semibold">{name}</h3>
            </span>
            <span aria-hidden className={HEAD_CLS}>Rate</span>
            {/* Wide screens: the group's totals sit under the Hours and Total headings. */}
            <span className={HEAD_CLS}>
              <span aria-hidden>Hours</span>
              <span className={`block ${SUM_CLS}`}>{laborHours(sum(sub, "hours"))}</span>
            </span>
            <span className={HEAD_CLS}>
              <span aria-hidden>Total</span>
              <span className={`block ${SUM_CLS}`}>{money(sum(sub, "cost"))}</span>
            </span>
            <span className="text-right text-xs font-semibold tabular-nums text-neutral-500 md:hidden dark:text-neutral-400">
              {laborHours(sum(sub, "hours"))} · {money(sum(sub, "cost"))}
            </span>
          </div>
          {/* Each level sits in from the one above it. */}
          {!shut.has(fk) && renderLevel(sub, depth + 1, `${path}${name}|`)}
        </section>
      );
    });
  };

  return (
    <Card pad={false} className="overflow-hidden">
      <div
        // Slim: one line that never wraps (the name shortens instead), so the
        // buttons' negative margin cannot overlap a second line.
        className={`flex items-center px-3 py-3 ${
          slim ? "gap-x-2 lg:py-2 [&>*]:-my-3 lg:[&>*]:-my-2" : "flex-wrap gap-x-3 gap-y-1"
        } ${cardOpen ? "border-b border-line" : ""}`}
      >
        <Fold open={cardOpen} label={name} onClick={foldCard} />
        {list.length > 0 && !readOnly && (
          <Checkbox
            checked={allOn}
            onChange={() => onToggleAll(list.map((e) => e.id), !allOn)}
            aria-label={`Select all ${list.length} entries in ${name}`}
          />
        )}
        <span className="flex min-w-0 flex-1 items-baseline gap-3">
          <h2 className={`min-w-0 truncate font-semibold ${slim ? "text-sm" : "text-base"}`}>{name}</h2>
          {head && (
            <Link
              href={head.href}
              className={`shrink-0 text-xs font-semibold text-neutral-500 transition hover:text-accent ${slim ? "hidden sm:inline" : "hidden pad:inline"}`}
            >
              {head.label}
            </Link>
          )}
        </span>
        {tools}
        {slim ? (
          <span className="shrink-0 text-sm font-semibold tabular-nums">
            {laborHours(sum(list, "hours"))} · {money(sum(list, "cost"))}
          </span>
        ) : (
          <span className="hidden items-baseline justify-end gap-3 text-sm font-semibold tabular-nums pad:flex">
            <span className="w-[4.5rem] text-right">{laborHours(sum(list, "hours"))}</span>
            <span className="w-[5.5rem] text-right">{money(sum(list, "cost"))}</span>
          </span>
        )}
        {jobId && !readOnly && (
          <Button
            size="xs"
            variant={slim ? "ghost" : "secondary"}
            onClick={onAdd}
            disabled={adding}
            className={slim ? "!px-1 !text-accent" : "shrink-0"}
          >
            + Add time
          </Button>
        )}
        {/* A phone's second line: the totals, then the Tracking sheet link, so
            neither crowds the job's name off the first. */}
        {!slim && (
          <div className="flex basis-full items-baseline justify-between gap-3 pad:hidden">
            <span className="text-xs font-semibold tabular-nums">
              {laborHours(sum(list, "hours"))} · {money(sum(list, "cost"))}
            </span>
            {head && (
              <Link
                href={head.href}
                className="shrink-0 text-xs text-neutral-500 transition hover:text-accent dark:text-neutral-400"
              >
                {head.label}
              </Link>
            )}
          </div>
        )}
      </div>

      {cardOpen && (
      <>
      {top}
      {adding && (
        <div className="border-b border-line-soft p-3">
          {leaves ? (
            <AddTimeCard
              jobId={jobId}
              jobLabel={name}
              codeOptions={options}
              writes={writes}
              entries={dayEntries ?? list}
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
                        {codeLabel(code === "—" ? "" : code, rows[0].codeName)}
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

      {renderLevel(list, 0, "")}
      {bottom}
      </>
      )}
    </Card>
  );
}

/** Budget left on a cost code, after its totals: " · $1,200 left", red when over. */
function Left({ head }: { head: { remaining: number } | null }) {
  if (!head) return <span> · no budget</span>;
  return (
    <span className={head.remaining < 0 ? "text-danger" : ""}>
      {" "}
      · {money(head.remaining)} left
    </span>
  );
}

/**
 * A cost code group's rate, shown on its row: "$90.00/h" when every entry is
 * at one rate, "Mixed" when they differ (each entry then shows its own).
 */
function groupRate(rows: Entry[]): { label: string; mixed: boolean } {
  const rates = [...new Set(rows.filter((e) => e.hourlyRate).map((e) => Math.round(e.hourlyRate * 100)))];
  if (rates.length > 1) return { label: "Mixed", mixed: true };
  return { label: rates.length ? `${money(rates[0] / 100)}/h` : "", mixed: false };
}

/**
 * The line under a cost code's name: "$75.00/h · 2.2 hrs". With no rate to show, the pay
 * type stands in for it ("4.7 hrs · paid sick"), so no row is left with a lone dash.
 */
function codeSub(rows: Entry[], rate: string): string {
  const hours = laborHours(sum(rows, "hours"));
  if (rate) return `${rate} · ${hours}`;
  const types = [...new Set(rows.map((e) => e.type).filter(Boolean))];
  return types.length ? `${hours} · ${types.join(" / ")}` : hours;
}

/** The small green check an approved entry carries beside its total. */
function Approved() {
  return (
    <span title="Approved in JobTread" className="ml-1 text-xs font-semibold text-ok">
      <span aria-hidden>✓</span>
      <span className="sr-only">Approved</span>
    </span>
  );
}

/** The arrow that collapses or expands one group of the list. */
function Fold({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="xs"
      aria-expanded={open}
      aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
      onClick={onClick}
      className="!px-1"
    >
      <span
        aria-hidden
        className={`inline-block text-[9px] text-neutral-500 transition-transform dark:text-neutral-400 ${open ? "rotate-90" : ""}`}
      >
        ▶
      </span>
    </Button>
  );
}

/* ---------------------------------------------------------------- one entry */

// Wide screens: date, the note, then Rate / Hours / Total on the right, then the buttons.
// The last column holds Approve, plus the review flag
// where the page offers one: only as wide as those, so the note gets the room.
const ENTRY_COLS = "md:grid-cols-[8.5rem_minmax(0,1fr)_5.5rem_4.5rem_5.5rem_5rem] md:gap-x-3";
const ENTRY_COLS_FLAG = "md:grid-cols-[8.5rem_minmax(0,1fr)_5.5rem_4.5rem_5.5rem_8rem] md:gap-x-3";
/** A column heading on the employee's row; wide screens only. */
const HEAD_CLS = "hidden text-right text-[11px] font-semibold uppercase tracking-wide text-neutral-500 md:block";
/** A group's hours or total, in its column. */
const SUM_CLS = "text-right text-xs font-semibold normal-case tracking-normal tabular-nums text-neutral-700 dark:text-neutral-300";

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
  onFlag,
  showRate,
  show,
  cols,
  drift,
  readOnly = false,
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
  onFlag?: (id: string, flagged: boolean) => void;
  /** Show this entry's own rate: only when its cost code's entries are at different rates. */
  showRate: boolean;
  /** What this row must say itself (job, person, cost code): whatever no heading above it names. */
  show: Record<LaborDim, boolean>;
  /** The card's column set (ENTRY_COLS, or ENTRY_COLS_FLAG with the review flag). */
  cols: string;
  /** Set when the entry no longer matches its draft client invoice. */
  drift?: RowMark;
  /** A row to read: it opens nothing and carries no tick or Approve. */
  readOnly?: boolean;
}) {
  // Read-only, the row is plain text: no button role, no tap, no hover.
  const press = readOnly
    ? {}
    : {
        role: "button",
        tabIndex: 0,
        "aria-pressed": open,
        onClick: onOpen,
        onKeyDown: (ev: React.KeyboardEvent<HTMLDivElement>) => {
          if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) {
            ev.preventDefault();
            onOpen();
          }
        },
      };
  return (
    <div
      {...press}
      className={`grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 px-3 py-2 text-sm md:items-start ${cols} ${
        readOnly ? "" : "cursor-pointer"
      } ${
        open
          ? "bg-accent/10 dark:[&_input:not(:checked)]:border-neutral-400"
          : change
            ? "bg-warn/15"
            : readOnly
              ? ""
              : "hover:bg-neutral-50 dark:hover:bg-white/5"
      }`}
    >
      <span className="text-neutral-600 dark:text-neutral-300">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {!readOnly && (
            <span onClick={(ev) => ev.stopPropagation()} className="inline-flex">
              <Checkbox checked={selected} onChange={onToggle} aria-label="Select this entry" />
            </span>
          )}
          {dayLabel(e.date)}
          {staged && <span className="text-[11px] font-semibold text-accent">changed</span>}
          <InvoiceDriftTag mark={drift} />
        </span>
        <span className="mt-0.5 hidden text-xs tabular-nums text-neutral-500 md:block dark:text-neutral-400">
          {spanLabel(e)}
        </span>
      </span>
      <span className="text-right tabular-nums md:hidden">
        {laborHours(e.hours)} · {money(e.cost)}
        {e.isApproved && <Approved />}
      </span>
      <span className="col-span-2 flex flex-col gap-0.5 md:col-span-1">
        {show.job && (
          <span className="order-none truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {e.jobName || "No job"}
          </span>
        )}
        <span className="order-2 whitespace-pre-wrap break-words text-sm text-neutral-900 md:order-1 dark:text-neutral-100">
          {e.notes || <span className="text-neutral-400">No note</span>}
        </span>
        <span className="order-1 text-xs text-neutral-500 md:order-2 dark:text-neutral-400">
          <span className="md:hidden">{spanLabel(e)} · </span>
          {show.person && <>{e.employee} · </>}
          {show.code && <>{codeLabel(e.code, e.codeName)} · </>}
          {e.type || "No pay type"}
          {rateMismatch(e) && <b className="block text-warn">{rateMismatch(e)}</b>}
          {showRate && e.hourlyRate ? <span className="md:hidden"> @ {money(e.hourlyRate)}/h</span> : null}
          {change && (
            <b className="block text-warn">
              {change.moveTo
                ? `Wrong cost code? → ${change.moveTo.number} ${change.moveTo.name}`
                : change.type
                  ? `→ ${change.type} @ ${money(change.rate)}/h${change.add ? " (new pay type)" : ""}`
                  : `→ ${Number.isFinite(change.rate) ? `${money(change.rate)}/h: ` : ""}${change.why ?? "no pay type at that rate"}`}
            </b>
          )}
          {!readOnly && (change?.type || change?.moveTo) && (
            <Button
              size="xs"
              variant="secondary"
              className="mt-1"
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
        </span>
      </span>
      <span className="hidden text-right tabular-nums md:block">
        {showRate ? (e.hourlyRate ? `${money(e.hourlyRate)}/h` : "—") : ""}
      </span>
      <span className="hidden text-right tabular-nums md:block">{laborHours(e.hours)}</span>
      {/* The approved check hangs just right of the total, so totals still line up. */}
      <span className="relative hidden text-right tabular-nums md:block">
        {money(e.cost)}
        {e.isApproved && (
          <span className="absolute left-full top-0 ml-1">
            <Approved />
          </span>
        )}
      </span>
      <span className="col-span-2 flex flex-wrap items-center justify-end gap-2 md:col-span-1">
        {!e.isApproved && !readOnly && (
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
        {onFlag && (
          <IconButton
            label={e.flagged ? "Remove review flag" : "Flag for review"}
            title={
              e.flagged
                ? "Flagged for review. Tap to clear. Saved in the Assistant, not JobTread."
                : "Flag this entry for review. Saved in the Assistant, not JobTread."
            }
            aria-pressed={Boolean(e.flagged)}
            onClick={(ev) => {
              ev.stopPropagation();
              onFlag(e.id, !e.flagged);
            }}
          >
            <span aria-hidden className={`text-sm ${e.flagged ? "text-warn" : "opacity-50"}`}>
              ⚑
            </span>
          </IconButton>
        )}
      </span>
    </div>
  );
}
