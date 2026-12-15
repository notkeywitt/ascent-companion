"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { JobPicker, type JobRef } from "@/components/JobPicker";
import {
  Banner,
  Button,
  Card,
  Chip,
  IconButton,
  ListCard,
  Loading,
  SectionHeading,
  QuietInput,
  Select,
  Textarea,
  quietInputCls,
  tableCls,
} from "@/components/ui";
import { addDays, shortDay, weekStart } from "@/lib/timeEntryDates";
import { Sheet } from "@/components/Sheet";
import { toast } from "@/components/Toast";
import { orgDay } from "@/lib/orgTime";
import { nextManualStartTime } from "@/lib/manualStart";
import {
  buildGrid,
  endAfter,
  fmtClock,
  originalEnd,
  parseHours,
  rowLabel,
  type GridEntry,
  type GridRow,
} from "./weekGrid";
import {
  PAY_TYPE_CHANGE_WARNING,
  defaultCostCode,
  matchPayType,
  type CostCodeDefault,
  type PayTypeRule,
} from "@/lib/payTypeMatch";

/**
 * SPLIT VIEW — the office's two-windows-side-by-side habit, in one screen.
 * Each side has its own employee picker. Left starts on the signed-in person,
 * right on the default comparison; either can be anyone who uses the app. Rows
 * are customer › job, columns the seven days, the same shape as the sheet the
 * office used to open twice.
 *
 * Each side keeps its OWN selected cell, so your Wednesday and their Thursday
 * can be open at once. The left side edits while it shows YOUR week: hours and
 * note on an entry, or a new entry in any cell. Any other week only reads —
 * the delete is own-entry only on the server, so editing someone else here
 * would be half a tool. Rows they have and you don't show
 * on your side as ghost rows, ready to log into; "+ Add customer" adds one for
 * any other job.
 *
 * Every write is an existing one: an edit is the Timesheets tab's `op: "edit"`
 * (same owner check), a new entry is the Log-a-range POST /api/employee-time
 * (same Time Entries log, same detached JobTread write). The other person's
 * time is read through /api/employee-time/history `actingAs`, which the server
 * allows for admin and office only.
 */

export interface Entry extends GridEntry {
  costItemId: string;
  costCode: string;
  payType: string;
  notes: string;
  approved: boolean;
  /** Sent, not yet read back from JobTread (the create is detached). */
  pending?: boolean;
  /** UTC instants and cost from /api/employee-time/history; absent on a pending entry. */
  startedAt?: string;
  endedAt?: string | null;
  cost?: number;
}

interface Side {
  entries: Entry[];
  loading: boolean;
  err: string;
  name: string;
}

export interface CostItem {
  id: string;
  number: string;
  name: string;
  detail?: string;
}

export type User = { id: string; name: string; types?: { name: string }[] };

const EMPTY: Side = { entries: [], loading: false, err: "", name: "" };
// The office compares against Ty by default (owner's ask, 2026-10-01).
export const DEFAULT_OTHER = /^ty(ler)?\b/i;
const orgToday = () => orgDay(new Date().toISOString());

export function WeekCompare({
  users,
  appUserIds,
  myId,
  jobs,
  orgTypes,
  payRules,
  codeDefaults,
  onBeta,
}: {
  users: User[];
  appUserIds: string[];
  myId: string;
  jobs: JobRef[];
  orgTypes: string[];
  /** Your own job + cost code → pay type rules (/labor-rates). */
  payRules: PayTypeRule[];
  /** Your own default cost code per job (/labor-rates). */
  codeDefaults: CostCodeDefault[];
  /** The phone's small "Beta calendar" link (pad and up keep the page's own button). */
  onBeta?: () => void;
}) {
  // Everyone who signs into the app, you first.
  const people = useMemo(() => {
    const app = new Set(appUserIds);
    const rest = users.filter((u) => app.has(u.id) && u.id !== myId).sort((a, b) => a.name.localeCompare(b.name));
    const me = users.find((u) => u.id === myId);
    return me ? [me, ...rest] : rest;
  }, [users, appUserIds, myId]);

  const [week, setWeek] = useState(() => weekStart(orgToday()));
  // The left side starts on you; the right on the default comparison.
  const [leftId, setLeftId] = useState(myId);
  const [otherId, setOtherId] = useState(
    () => people.find((u) => u.id !== myId && DEFAULT_OTHER.test(u.name))?.id ?? "",
  );
  const leftIsMe = !leftId || leftId === myId;
  const [mine, setMine] = useState<Side>(EMPTY);
  const [theirs, setTheirs] = useState<Side>(EMPTY);
  const [pending, setPending] = useState<Entry[]>([]);
  const [added, setAdded] = useState<{ key: string; label: string }[]>([]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);

  const load = useCallback(
    async (actingAs: string, set: (s: Side) => void, quiet = false) => {
      if (!quiet) set({ ...EMPTY, loading: true });
      const qs = `start=${days[0]}&end=${days[6]}${actingAs ? `&actingAs=${encodeURIComponent(actingAs)}` : ""}`;
      try {
        const res = await fetch(`/api/employee-time/history?${qs}`, { cache: "no-store" });
        const j = await res.json();
        if (!res.ok || j.ok === false) set({ ...EMPTY, err: j.error || "Could not load the week." });
        else set({ entries: j.entries ?? [], loading: false, err: "", name: j.subject?.name ?? "" });
      } catch {
        set({ ...EMPTY, err: "Couldn't reach the server." });
      }
    },
    [days],
  );

  const loadMine = useCallback(
    (quiet = false) => load(leftIsMe ? "" : leftId, setMine, quiet),
    [load, leftIsMe, leftId],
  );
  useEffect(() => {
    loadMine();
  }, [loadMine]);
  // A different person on the left: what was added for the last one goes.
  useEffect(() => {
    setPending([]);
    setAdded([]);
  }, [leftId]);
  useEffect(() => {
    if (otherId) load(otherId, setTheirs);
    else setTheirs(EMPTY);
  }, [otherId, load]);

  // A new entry shows at once, then gives way to the real one when JobTread has
  // it (matched on job, day and start).
  const myEntries = useMemo(
    () => [
      ...mine.entries,
      ...pending.filter(
        (p) => !mine.entries.some((e) => e.jobId === p.jobId && e.date === p.date && e.startTime === p.startTime),
      ),
    ],
    [mine.entries, pending],
  );

  // Ghost rows on your side: every customer they logged that you didn't, plus
  // any you added by hand. buildGrid drops the ones you already have.
  const theirRows = useMemo(() => buildGrid(theirs.entries, days).rows, [theirs.entries, days]);
  const extra = useMemo(
    () =>
      leftIsMe
        ? [...added, ...theirRows.filter((r) => r.key !== "(no job)").map((r) => ({ key: r.key, label: r.label }))]
        : [],
    [added, theirRows, leftIsMe],
  );

  const myTypes = users.find((u) => u.id === myId)?.types?.map((t) => t.name) ?? orgTypes;
  const ctx: NewEntryCtx = {
    myId,
    myName: mine.name || users.find((u) => u.id === myId)?.name || "",
    payTypes: myTypes,
    payFor: (jobId, costCode) => {
      const t = matchPayType(payRules, { jtUserId: myId, jobId, costCode });
      return myTypes.includes(t) ? t : "";
    },
    payHint: myEntries.find((e) => e.payType)?.payType ?? "",
    codeFor: (jobId) => defaultCostCode(codeDefaults, { jtUserId: myId, jobId }),
    costHint: (jobId) => [...myEntries, ...theirs.entries].find((e) => e.jobId === jobId && e.costItemId)?.costItemId ?? "",
    startHint: (day) => nextManualStartTime(myEntries, myId, day),
    onCreated: (e) => {
      setPending((p) => [...p, e]);
      // The JobTread write finishes after the answer (Apps Script log first),
      // so look twice rather than once.
      setTimeout(() => loadMine(true), 5000);
      setTimeout(() => loadMine(true), 15000);
    },
  };

  return (
    <>
    <PhoneSplit
      days={days}
      week={week}
      setWeek={setWeek}
      people={people}
      myId={myId}
      otherId={otherId}
      setOtherId={setOtherId}
      leftIsMe={leftIsMe}
      backToMe={() => setLeftId(myId)}
      mine={{ ...mine, entries: myEntries }}
      theirs={theirs}
      jobs={jobs}
      ctx={ctx}
      onSaved={() => loadMine(true)}
      onBeta={onBeta}
    />
    <div className="hidden space-y-3 pad:block">
      <div className="flex flex-wrap items-center gap-2">
        <IconButton label="Previous week" onClick={() => setWeek((w) => addDays(w, -7))}>
          ‹
        </IconButton>
        <span className="min-w-40 text-center text-sm font-bold tabular-nums">
          {shortDay(days[0])} – {shortDay(days[6])}, {days[6].slice(0, 4)}
        </span>
        <IconButton label="Next week" onClick={() => setWeek((w) => addDays(w, 7))}>
          ›
        </IconButton>
        <Button variant="secondary" size="sm" onClick={() => setWeek(weekStart(orgToday()))}>
          This week
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <PersonPicker
            label="Left employee"
            value={leftIsMe ? myId : leftId}
            people={people.filter((u) => u.id !== otherId)}
            myId={myId}
            onChange={(id) => setLeftId(id)}
          />
          <WeekSheet
            key={`left-${leftId}-${week}`}
            title={mine.name || (leftIsMe ? "My time" : "Employee")}
            side={{ ...mine, entries: myEntries }}
            days={days}
            extra={extra}
            panel={(row, day, list) =>
              !leftIsMe ? (
                list.length ? (
                  list.map((e) => <ReadEntry key={e.id} e={e} />)
                ) : (
                  <p className="text-sm text-neutral-500">No time here.</p>
                )
              ) : (
              <>
                {list.map((e) =>
                  e.pending || e.open ? (
                    <ReadEntry key={e.id} e={e} />
                  ) : (
                    <EntryEditor key={e.id} e={e} label={row.label} onSaved={() => loadMine(true)} />
                  ),
                )}
                {row.key !== "(no job)" && (
                  <NewEntry key={`${row.key}-${day}`} jobId={row.key} label={row.label} day={day} open={!list.length} ctx={ctx} />
                )}
              </>
              )
            }
          />
          {leftIsMe && (
          <div className="max-w-xs">
            <JobPicker
              value=""
              onChange={() => {}}
              onSelect={(j) => {
                if (j && !added.some((a) => a.key === j.id))
                  setAdded((a) => [...a, { key: j.id, label: rowLabel({ customer: j.customer ?? "", jobName: j.name }) }]);
              }}
              jobs={jobs}
              includeAll={false}
              placeholder="+ Add customer"
            />
          </div>
          )}
        </div>
        <div className="min-w-0 space-y-2">
          <PersonPicker
            label="Right employee"
            value={otherId}
            people={people.filter((u) => u.id !== (leftIsMe ? myId : leftId))}
            myId={myId}
            placeholder="Compare with…"
            onChange={(id) => setOtherId(id)}
          />
        {otherId ? (
          <WeekSheet
            key={`theirs-${otherId}-${week}`}
            title={theirs.name || "Employee"}
            side={theirs}
            days={days}
            panel={(_row, _day, list) =>
              list.length ? list.map((e) => <ReadEntry key={e.id} e={e} />) : <p className="text-sm text-neutral-500">No time here.</p>
            }
          />
        ) : (
          <Card className="flex min-h-40 items-center justify-center text-sm text-neutral-500">
            Pick an employee to see their week beside this one.
          </Card>
        )}
        </div>
      </div>
    </div>
    </>
  );
}

const weekdayShort = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" });
const dayName = (d: string) => `${weekdayShort(d)} ${Number(d.slice(8))}`;
const sameNote = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase() === b.trim().toLowerCase();
/** Already on your card: the same job and the same start, or the same note. */
const onYours = (e: Entry, mine: Entry[]) =>
  mine.some((m) => m.date === e.date && ((m.jobId === e.jobId && m.startTime === e.startTime) || sameNote(m.notes, e.notes)));

/**
 * SPLIT VIEW ON A PHONE (below `pad`). The two side-by-side weeks do not fit a
 * phone, and the job there is narrower: read one person's day and copy the
 * shared time (a meeting, a site walk) onto your own card. One day at a time:
 * your entries on top, theirs below, each with a one-tap Copy. Copy is the
 * same Log-a-range write as the new-entry form (`logRange`), for you only.
 */
function PhoneSplit({
  days,
  week,
  setWeek,
  people,
  myId,
  otherId,
  setOtherId,
  leftIsMe,
  backToMe,
  mine,
  theirs,
  jobs,
  ctx,
  onSaved,
  onBeta,
}: {
  days: string[];
  week: string;
  setWeek: (f: (w: string) => string) => void;
  people: User[];
  myId: string;
  otherId: string;
  setOtherId: (id: string) => void;
  leftIsMe: boolean;
  backToMe: () => void;
  mine: Side;
  theirs: Side;
  jobs: JobRef[];
  ctx: NewEntryCtx;
  onSaved: () => void;
  onBeta?: () => void;
}) {
  const today = orgToday();
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [week]);
  const theirDays = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of theirs.entries) m.set(e.date, (m.get(e.date) ?? 0) + e.minutes);
    return m;
  }, [theirs.entries]);
  const day =
    picked && days.includes(picked)
      ? picked
      : days.includes(today)
        ? today
        : (days.find((d) => theirDays.get(d)) ?? days[0]);

  const [openMine, setOpenMine] = useState(true);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<Entry | null>(null);
  // The new-entry sheet: from "+ Add" (no job yet) or a tapped row of theirs (copy and edit).
  const [draft, setDraft] = useState<{ from?: Entry; job: { id: string; label: string } | null } | null>(null);

  const byStart = (a: Entry, b: Entry) => a.startTime.localeCompare(b.startTime);
  const myDay = mine.entries.filter((e) => e.date === day).sort(byStart);
  const theirDay = theirs.entries.filter((e) => e.date === day && e.minutes > 0).sort(byStart);
  const sum = (l: Entry[]) => fmtClock(l.reduce((s, e) => s + e.minutes, 0)) || "0:00";
  const otherName = theirs.name || people.find((u) => u.id === otherId)?.name || "Employee";
  const myPay = (jobId: string, costCode: string) =>
    ctx.payFor(jobId, costCode) || (ctx.payTypes.includes(ctx.payHint) ? ctx.payHint : (ctx.payTypes[0] ?? ""));

  async function copy(e: Entry) {
    // Missing a cost code, a note or a stop: the form, so it can be filled in.
    if (!e.costItemId || !e.notes.trim() || e.open || !e.minutes) {
      setDraft({ from: e, job: { id: e.jobId, label: rowLabel(e) } });
      return;
    }
    setBusy((b) => ({ ...b, [e.id]: true }));
    try {
      const r = await logRange(ctx, {
        clientKey: `te-${crypto.randomUUID()}`,
        jobId: e.jobId,
        label: rowLabel(e),
        costItemId: e.costItemId,
        costCode: e.costCode,
        payType: myPay(e.jobId, e.costCode),
        day: e.date,
        start: e.startTime,
        minutes: e.minutes,
        note: e.notes,
      });
      if (r.error) toast(r.error, { tone: "error" });
      else if (r.previewed) toast("Writes are off on this deployment — nothing was sent to JobTread.", { tone: "error" });
      else toast(`Copied ${fmtClock(e.minutes)} to your time`, { description: rowLabel(e) });
    } catch {
      toast("Couldn't reach the server — try Copy again.", { tone: "error" });
    } finally {
      setBusy((b) => ({ ...b, [e.id]: false }));
    }
  }

  const sheetCtx: NewEntryCtx = {
    ...ctx,
    onCreated: (e) => {
      ctx.onCreated(e);
      setDraft(null);
      toast(`Added ${fmtClock(e.minutes)} to your time`, { description: rowLabel(e) });
    },
  };

  return (
    <div className="space-y-3 pad:hidden">
      <div className="flex items-center gap-1">
        <IconButton label="Previous week" onClick={() => setWeek((w) => addDays(w, -7))}>
          ‹
        </IconButton>
        <span className="text-center text-sm font-bold tabular-nums">
          {shortDay(days[0])} – {shortDay(days[6])}
        </span>
        <IconButton label="Next week" onClick={() => setWeek((w) => addDays(w, 7))}>
          ›
        </IconButton>
        {!days.includes(today) && (
          <Button variant="secondary" size="xs" onClick={() => setWeek(() => weekStart(today))}>
            This week
          </Button>
        )}
        {onBeta && (
          <Button variant="ghost" size="xs" className="ml-auto" onClick={onBeta}>
            Beta calendar
          </Button>
        )}
      </div>

      <label className="flex items-center gap-2 text-sm font-semibold text-neutral-500 dark:text-neutral-400">
        Copy from
        <Select
          aria-label="Copy from"
          value={otherId}
          onChange={(ev) => setOtherId(ev.target.value)}
          className="min-h-11 min-w-0 flex-1"
        >
          <option value="">Pick an employee…</option>
          {people
            .filter((u) => u.id !== myId)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
        </Select>
      </label>

      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const on = d === day;
          const min = theirDays.get(d) ?? 0;
          return (
            <Button
              key={d}
              variant={on ? "primary" : "ghost"}
              size="xs"
              aria-pressed={on}
              onClick={() => setPicked(d)}
              className={`min-h-14 flex-col !gap-0 !px-0 text-[11px] leading-tight ${
                on ? "" : d === today ? "!text-accent" : "font-normal"
              }`}
            >
              {weekdayShort(d)}
              <span className="text-sm tabular-nums">{Number(d.slice(8))}</span>
              <span className={`text-[10px] tabular-nums ${on ? "" : "text-accent"}`}>
                {min ? fmtClock(min) : "\u00a0"}
              </span>
            </Button>
          );
        })}
      </div>

      {!leftIsMe ? (
        <Card className="flex items-center gap-2 text-sm">
          <span className="flex-1 text-neutral-500 dark:text-neutral-400">Showing someone else on the left.</span>
          <Button variant="secondary" size="sm" onClick={backToMe}>
            Show your time
          </Button>
        </Card>
      ) : (
        <Card className="space-y-1">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={openMine}
              onClick={() => setOpenMine((o) => !o)}
              className="min-w-0 flex-1 !justify-start !px-0 !text-neutral-900 dark:!text-neutral-100"
            >
              <span aria-hidden className={`text-[9px] transition-transform ${openMine ? "rotate-90" : ""}`}>
                ▶
              </span>
              Your time · {dayName(day)}
            </Button>
            <span className="text-sm font-semibold tabular-nums">{sum(myDay)}</span>
            <Button size="xs" onClick={() => setDraft({ job: null })}>
              + Add
            </Button>
          </div>
          {mine.err && <Banner tone="error">{mine.err}</Banner>}
          {openMine &&
            (mine.loading ? (
              <Loading />
            ) : myDay.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Nothing on your card this day yet.</p>
            ) : (
              <div className="divide-y divide-line-soft">
                {myDay.map((e) => (
                  <div
                    key={e.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => !e.pending && !e.open && setEdit(e)}
                    onKeyDown={(ev) => ev.key === "Enter" && !e.pending && !e.open && setEdit(e)}
                    className="cursor-pointer py-1.5"
                  >
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate font-semibold">{rowLabel(e)}</span>
                      <span className="shrink-0 font-semibold tabular-nums">{fmtClock(e.minutes) || "open"}</span>
                    </div>
                    <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
                      {e.startTime}–{e.endTime || "now"}
                      {e.pending ? " · saving to JobTread…" : e.notes ? ` · ${e.notes}` : ""}
                    </p>
                  </div>
                ))}
              </div>
            ))}
        </Card>
      )}

      {otherId ? (
        <section className="space-y-2">
          <SectionHeading>
            {otherName} · {dayName(day)} · {sum(theirDay)}
          </SectionHeading>
          {theirs.err && <Banner tone="error">{theirs.err}</Banner>}
          {theirs.loading ? (
            <Loading />
          ) : theirDay.length === 0 ? (
            <Card className="text-center text-sm text-neutral-500 dark:text-neutral-400">
              No time logged this day.
            </Card>
          ) : (
            <ListCard className="divide-y divide-line-soft">
              {theirDay.map((e) => {
                const has = leftIsMe && onYours(e, mine.entries);
                return (
                  <div key={e.id} className="flex items-start gap-3 px-4 py-3">
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Copy and edit ${rowLabel(e)}`}
                      onClick={() => leftIsMe && setDraft({ from: e, job: { id: e.jobId, label: rowLabel(e) } })}
                      onKeyDown={(ev) =>
                        ev.key === "Enter" && leftIsMe && setDraft({ from: e, job: { id: e.jobId, label: rowLabel(e) } })
                      }
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{rowLabel(e)}</span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums">
                          {fmtClock(e.minutes) || "open"}
                        </span>
                      </div>
                      <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
                        {e.startTime}
                        {e.endTime ? `–${e.endTime}` : " – still clocked in"}
                        {e.costCode ? ` · ${e.costCode}` : ""}
                      </p>
                      {e.notes && <p className="mt-0.5 line-clamp-2 text-sm">{e.notes}</p>}
                    </div>
                    {leftIsMe && (
                      <div className="flex shrink-0 items-center self-center">
                        {has ? (
                          <Chip tone="success">✓ On yours</Chip>
                        ) : (
                          <Button size="xs" disabled={busy[e.id]} onClick={() => copy(e)}>
                            {busy[e.id] ? "Copying…" : "+ Copy"}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </ListCard>
          )}
        </section>
      ) : (
        <Card className="text-center text-sm text-neutral-500 dark:text-neutral-400">
          Pick an employee to copy time from.
        </Card>
      )}

      <Sheet
        open={!!draft}
        onClose={() => setDraft(null)}
        title={draft?.from ? `Copy to your time · ${dayName(day)}` : `Add time · ${dayName(day)}`}
      >
        {draft && (
          <div className="space-y-3">
            {draft.from ? (
              <p className="text-sm font-semibold">{draft.job?.label}</p>
            ) : (
              <JobPicker
                value={draft.job?.id ?? ""}
                onChange={() => {}}
                onSelect={(j) =>
                  setDraft({
                    job: j ? { id: j.id, label: rowLabel({ customer: j.customer ?? "", jobName: j.name }) } : null,
                  })
                }
                jobs={jobs}
                includeAll={false}
                placeholder={draft.job?.label ?? "Pick a job…"}
              />
            )}
            {draft.job && (
              <NewEntry
                key={`${draft.job.id}-${draft.from?.id ?? ""}-${day}`}
                jobId={draft.job.id}
                label={draft.job.label}
                day={draft.from?.date ?? day}
                open
                ctx={sheetCtx}
                onCancel={() => setDraft(null)}
                prefill={
                  draft.from && {
                    start: draft.from.startTime,
                    hours: fmtClock(draft.from.minutes),
                    note: draft.from.notes,
                    costItemId: draft.from.costItemId,
                  }
                }
              />
            )}
          </div>
        )}
      </Sheet>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit ? `${rowLabel(edit)} · ${dayName(edit.date)}` : undefined}>
        {edit && (
          <EntryEditor
            key={edit.id}
            e={edit}
            label={rowLabel(edit)}
            onSaved={() => {
              setEdit(null);
              onSaved();
              toast("Saved");
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

/** One side's employee. You are listed first, marked "(you)". */
function PersonPicker({
  label,
  value,
  people,
  myId,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  people: User[];
  myId: string;
  placeholder?: string;
  onChange: (id: string) => void;
}) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-11 sm:w-64">
      {placeholder && <option value="">{placeholder}</option>}
      {people.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
          {u.id === myId ? " (you)" : ""}
        </option>
      ))}
    </Select>
  );
}

function WeekSheet({
  title,
  side,
  days,
  extra,
  panel,
}: {
  title: string;
  side: Side;
  days: string[];
  extra?: { key: string; label: string }[];
  panel: (row: GridRow<Entry>, day: string, list: Entry[]) => React.ReactNode;
}) {
  const [sel, setSel] = useState<{ row: string; day: string } | null>(null);
  const grid = useMemo(() => buildGrid(side.entries, days, extra), [side.entries, days, extra]);
  const picked = sel ? grid.rows.find((r) => r.key === sel.row) : undefined;
  const cell = "border-l border-line-soft";

  return (
    <section className="min-w-0 space-y-2">
      <h2 className="text-sm font-bold">{title}</h2>
      {side.err && <Banner tone="error">{side.err}</Banner>}
      <Card pad={false} className="overflow-x-auto">
        {side.loading ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : (
          <table className={`${tableCls.root} min-w-[38rem] tabular-nums`}>
            <thead>
              <tr>
                <th className={tableCls.th}>Customer</th>
                {days.map((d) => (
                  <th key={d} className={`${cell} ${tableCls.thNum}`}>
                    {new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: "UTC", weekday: "short" })}
                    <span className="block font-normal normal-case">{d.slice(5).replace("-", "/")}</span>
                  </th>
                ))}
                <th className={`${cell} ${tableCls.thNum}`}>Total</th>
              </tr>
            </thead>
            <tbody>
              {grid.rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-5 text-center text-neutral-500">
                    No time this week.
                  </td>
                </tr>
              )}
              {grid.rows.map((r) => (
                <tr key={r.key} className={tableCls.tr}>
                  <td
                    className={`${tableCls.td} max-w-[12rem] leading-snug ${
                      r.ghost ? "italic text-neutral-400 dark:text-neutral-500" : ""
                    }`}
                  >
                    {r.label}
                  </td>
                  {days.map((d) => {
                    const list = r.cells.get(d);
                    const min = list?.reduce((s, e) => s + e.minutes, 0) ?? 0;
                    const on = sel?.row === r.key && sel.day === d;
                    return (
                      <td key={d} className={`${cell} p-0`}>
                        <button
                          type="button"
                          onClick={() => setSel(on ? null : { row: r.key, day: d })}
                          className={`h-full min-h-12 w-full px-2 py-2 text-right ${
                            on ? "bg-accent/15 font-bold ring-2 ring-inset ring-accent" : "hover:bg-neutral-100 dark:hover:bg-white/5"
                          }`}
                        >
                          {fmtClock(min)}
                          {list?.some((e) => e.open || e.pending) && <span title="Still clocked in, or still saving"> •</span>}
                        </button>
                      </td>
                    );
                  })}
                  <td className={`${cell} ${tableCls.tdNum} font-semibold`}>{fmtClock(r.minutes)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className={tableCls.foot}>
                <td className={tableCls.td}>Totals</td>
                {days.map((d) => (
                  <td key={d} className={`${cell} ${tableCls.tdNum}`}>
                    {fmtClock(grid.dayMinutes.get(d) ?? 0) || "0:00"}
                  </td>
                ))}
                <td className={`${cell} ${tableCls.tdNum}`}>{fmtClock(grid.total) || "0:00"}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </Card>

      {sel && picked && !side.loading && (
        <Card className="space-y-3">
          <p className="text-xs font-semibold text-neutral-500">
            {picked.label} · {shortDay(sel.day)}
          </p>
          {panel(picked, sel.day, picked.cells.get(sel.day) ?? [])}
        </Card>
      )}
    </section>
  );
}

export function ReadEntry({ e }: { e: Entry }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="text-xs text-neutral-500">
        {e.costCode} · {e.startTime}–{e.endTime || "now"} · {fmtClock(e.minutes) || "open"}
        {e.pending && " · saving to JobTread…"}
      </p>
      <p className="whitespace-pre-wrap">{e.notes || "No note."}</p>
    </div>
  );
}

/** Hours and note for one of your own entries. The start stays; the stop moves. */
export function EntryEditor({ e, label, onSaved }: { e: Entry; label: string; onSaved?: () => void }) {
  const [hours, setHours] = useState(fmtClock(e.minutes));
  const [note, setNote] = useState(e.notes);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function save() {
    const min = parseHours(hours);
    if (min === null) return setMsg("Hours must look like 2:30 or 2.5.");
    if (!note.trim()) return setMsg("A note is required.");
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "edit",
          entryId: e.id,
          jobId: e.jobId,
          jobLabel: label,
          costItemId: e.costItemId,
          costCode: e.costCode,
          startTime: `${e.date}T${e.startTime}`,
          // An untouched hours field keeps the real stop: JobTread's minutes
          // can sit under the span (a break), and saving a note must not
          // quietly stretch the entry back to it.
          endTime: min === e.minutes ? originalEnd(e) : endAfter(e.date, e.startTime, min),
          note: note.trim(),
        }),
      });
      const j = await res.json();
      if (!res.ok || j.ok === false) return setMsg(j.error || "Could not save.");
      if (j.previewed) return setMsg("Writes are off on this deployment — nothing was changed in JobTread.");
      onSaved?.();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  // A delete is final in JobTread; the journal keeps what the entry held.
  async function remove() {
    if (!confirm(`Delete ${fmtClock(e.minutes)} on ${label}? This cannot be undone.`)) return;
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "delete", entryId: e.id }),
      });
      const j = await res.json();
      if (!res.ok || j.ok === false) return setMsg(j.error || "Could not delete.");
      if (j.previewed) return setMsg("Writes are off on this deployment — nothing was deleted in JobTread.");
      onSaved?.();
    } catch {
      setMsg("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  const dirty = hours !== fmtClock(e.minutes) || note !== e.notes;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs text-neutral-500">
        <span className="flex-1">
          {e.costCode} · starts {e.startTime}
          {e.approved && " · approved"}
        </span>
        <QuietInput
          aria-label="Hours"
          inputMode="decimal"
          value={hours}
          onChange={(ev) => setHours(ev.target.value)}
          className="w-20 text-right tabular-nums"
        />
      </div>
      <Textarea aria-label="Note" rows={3} value={note} onChange={(ev) => setNote(ev.target.value)} />
      {msg && <p className="text-xs text-danger">{msg}</p>}
      <div className="flex justify-end gap-2">
        {!e.approved && (
          <Button variant="danger" size="sm" disabled={busy} onClick={remove} className="mr-auto">
            Delete
          </Button>
        )}
        {dirty && (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setHours(fmtClock(e.minutes));
                setNote(e.notes);
                setMsg("");
              }}
            >
              Reset
            </Button>
            <Button size="sm" disabled={busy} onClick={save}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export interface NewEntryCtx {
  myId: string;
  myName: string;
  payTypes: string[];
  /** The rules' pay type for this job + cost code, "" when none applies. */
  payFor: (jobId: string, costCode: string) => string;
  payHint: string;
  /** The office's default cost code NUMBER for you on this job, "" when none. */
  codeFor: (jobId: string) => string;
  costHint: (jobId: string) => string;
  /** Where a new entry on `day` starts by default: after that day's last stop, else 8:00 AM. */
  startHint: (day: string) => string;
  onCreated: (e: Entry) => void;
}

/**
 * The Log-a-range write for one new entry of `ctx.myId`: POST /api/employee-time,
 * then hand the entry to `ctx.onCreated` to show at once (pending). Both the
 * new-entry form and the phone's one-tap Copy save through here.
 */
export async function logRange(
  ctx: NewEntryCtx,
  x: {
    clientKey: string;
    jobId: string;
    label: string;
    costItemId: string;
    costCode: string;
    payType: string;
    day: string;
    start: string;
    minutes: number;
    note: string;
  },
): Promise<{ error?: string; previewed?: boolean }> {
  const endTime = endAfter(x.day, x.start, x.minutes);
  const res = await fetch("/api/employee-time", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientKey: x.clientKey,
      userId: ctx.myId,
      employee: ctx.myName,
      jobId: x.jobId,
      jobLabel: x.label,
      costItemId: x.costItemId,
      costCode: x.costCode,
      payType: x.payType,
      startTime: `${x.day}T${x.start}`,
      endTime,
      note: x.note.trim(),
      photos: [],
    }),
  });
  const j = await res.json();
  if (!res.ok || j.ok === false) return { error: j.error || "Could not save." };
  if (j.previewed) return { previewed: true };
  const [customer, jobName] = x.label.includes(" › ") ? x.label.split(" › ") : ["", x.label];
  ctx.onCreated({
    id: x.clientKey,
    date: x.day,
    startTime: x.start,
    endTime: endTime.slice(11),
    minutes: x.minutes,
    jobId: x.jobId,
    jobName,
    customer,
    open: false,
    costItemId: x.costItemId,
    costCode: x.costCode,
    payType: x.payType,
    notes: x.note.trim(),
    approved: false,
    pending: true,
  });
  return {};
}

// One cost-code read per job per visit, shared by every cell on that row.
const costCache = new Map<string, Promise<CostItem[]>>();
export function loadCosts(jobId: string): Promise<CostItem[]> {
  let p = costCache.get(jobId);
  if (!p) {
    p = fetch(`/api/employee-time?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((j) => (j.ok === false ? [] : (j.costItems ?? [])))
      .catch(() => []);
    costCache.set(jobId, p);
    p.then((items) => items.length || costCache.delete(jobId)); // retry an empty answer next time
  }
  return p;
}

/** A new entry in one cell of your own side — the Log-a-range write, from the grid. */
export function NewEntry({
  jobId,
  label,
  day,
  open: startOpen,
  ctx,
  onCancel,
  prefill,
  startAt,
  onStartTyped,
}: {
  jobId: string;
  label: string;
  day: string;
  open: boolean;
  ctx: NewEntryCtx;
  /** Start the form from another entry (the phone's "copy and edit"). */
  prefill?: { start: string; hours: string; note: string; costItemId: string };
  /** Cancel hands control back to the host instead of folding to "+ Add time". */
  onCancel?: () => void;
  /** A start the host chose (a tapped spot on the calendar); "" = the day's default. */
  startAt?: string;
  /** Told when the start is typed by hand, so the host can keep it. */
  onStartTyped?: (start: string) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const [costs, setCosts] = useState<CostItem[] | null>(null);
  const [costItemId, setCostItemId] = useState(prefill?.costItemId ?? "");
  const [payType, setPayType] = useState(ctx.payTypes.includes(ctx.payHint) ? ctx.payHint : (ctx.payTypes[0] ?? ""));
  // The start follows the day's default (after its last stop) until it is
  // typed by hand. A start handed in (a tapped spot, a copied entry) is kept.
  const pinned = prefill?.start || startAt || "";
  const autoStart = ctx.startHint(day);
  const [start, setStart] = useState(() => pinned || autoStart);
  const [startTyped, setStartTyped] = useState(false);
  useEffect(() => {
    if (!startTyped) setStart(pinned || autoStart);
  }, [pinned, autoStart, startTyped]);
  const [hours, setHours] = useState(prefill?.hours ?? "");
  const [note, setNote] = useState(prefill?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  // One key per logical entry, so a retry after a dropped answer is one row.
  const keyRef = useRef("");

  // The office's rule for this job + cost code picks the pay type; a hand
  // change after that sticks until the cost code changes.
  const rulePay = ctx.payFor(jobId, costs?.find((c) => c.id === costItemId)?.number ?? "");
  useEffect(() => {
    if (rulePay) setPayType(rulePay);
  }, [rulePay, costItemId]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadCosts(jobId).then((items) => {
      if (!alive) return;
      setCosts(items);
      // The office's default code first, then a code already used on this job.
      const code = ctx.codeFor(jobId);
      const byDefault = code ? items.find((c) => c.number === code)?.id : undefined;
      const hint = ctx.costHint(jobId);
      setCostItemId(
        (cur) =>
          cur || byDefault || (items.some((c) => c.id === hint) ? hint : items.length === 1 ? items[0].id : ""),
      );
    });
    return () => {
      alive = false;
    };
    // ctx is rebuilt every render; the hint is read once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, jobId]);

  if (!open) {
    return (
      <button type="button" className="text-xs font-semibold text-accent hover:underline" onClick={() => setOpen(true)}>
        + Add time
      </button>
    );
  }

  async function save() {
    const min = parseHours(hours);
    const cost = costs?.find((c) => c.id === costItemId);
    if (!cost) return setMsg("Pick a cost code.");
    if (!/^\d{2}:\d{2}$/.test(start)) return setMsg("Enter a start time.");
    if (min === null) return setMsg("Hours must look like 2:30 or 2.5.");
    if (!note.trim()) return setMsg("A note is required.");
    setBusy(true);
    setMsg("");
    keyRef.current ||= `te-${crypto.randomUUID()}`;
    try {
      const r = await logRange(ctx, {
        clientKey: keyRef.current,
        jobId,
        label,
        costItemId,
        costCode: cost.number,
        payType,
        day,
        start,
        minutes: min,
        note,
      });
      if (r.error) return setMsg(r.error);
      if (r.previewed) return setMsg("Writes are off on this deployment — logged, but not sent to JobTread.");
      keyRef.current = "";
      setHours("");
      setNote("");
      setStartTyped(false); // the next one stacks after this one
      setOpen(false);
    } catch {
      setMsg("Couldn't reach the server — try Save again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-t border-line-soft pt-3 first:border-t-0 first:pt-0">
      <p className="text-xs font-semibold text-neutral-500">New entry</p>
      <div className="flex flex-wrap gap-2">
        <Select
          aria-label="Cost code"
          value={costItemId}
          onChange={(e) => setCostItemId(e.target.value)}
          className="min-w-0 flex-1 basis-48"
          disabled={!costs}
        >
          <option value="">{costs ? "Cost code…" : "Loading cost codes…"}</option>
          {costs?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.number} — {c.name}
              {c.detail ? ` (${c.detail})` : ""}
            </option>
          ))}
        </Select>
        {ctx.payTypes.length > 1 && (
          <Select
            aria-label="Pay type"
            value={payType}
            onChange={(e) => {
              if (payType && e.target.value !== payType && !confirm(PAY_TYPE_CHANGE_WARNING)) return;
              setPayType(e.target.value);
            }}
            className="w-auto"
          >
            {ctx.payTypes.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        )}
      </div>
      <div className="flex items-center gap-2 text-xs text-neutral-500">
        <label className="flex items-center gap-1.5">
          Start
          <input
            type="time"
            aria-label="Start time"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setStartTyped(true);
              onStartTyped?.(e.target.value);
            }}
            className={`${quietInputCls} w-28 tabular-nums`}
          />
        </label>
        <label className="ml-auto flex items-center gap-1.5">
          Hours
          <QuietInput
            aria-label="Hours"
            inputMode="decimal"
            placeholder="2:30"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className="w-20 text-right tabular-nums"
          />
        </label>
      </div>
      <Textarea aria-label="Note" rows={3} placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
      {msg && <p className="text-xs text-danger">{msg}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={() => (onCancel ? onCancel() : setOpen(false))}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}
