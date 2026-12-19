"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import {
  Banner,
  Button,
  Card,
  Chip,
  ChipScroller,
  FilterChip,
  IconButton,
  ListCard,
  ListRow,
  Loading,
  Segmented,
  Select,
} from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { Sheet } from "@/components/Sheet";
import { Popover } from "@/components/Menu";
import { toast } from "@/components/Toast";
import { addDays, shortDay, weekStart } from "@/lib/timeEntryDates";
import { orgDay } from "@/lib/orgTime";
import { nextManualStartTime } from "@/lib/manualStart";
import { JobPicker, type JobRef } from "@/components/JobPicker";
import {
  defaultCostCode,
  matchPayType,
  type CostCodeDefault,
  type PayTypeRule,
} from "@/lib/payTypeMatch";
import {
  DEFAULT_OTHER,
  EntryEditor,
  NewEntry,
  ReadEntry,
  type Entry,
  type NewEntryCtx,
  type User,
} from "./WeekCompare";
import {
  entrySpan,
  fmtClock,
  hourRange,
  MIN_BLOCK_PX,
  placeBlocks,
  range12,
  rowLabel,
  stackNarrow,
  toMin,
} from "./weekGrid";

/**
 * SPLIT VIEW — CALENDAR MODE (beta). The same weeks Split View reads, drawn on
 * one time-of-day calendar instead of two customer grids. You are always on
 * it; tap other people on to lay their time beside yours. Each day column
 * splits into one lane per person, in that person's colour.
 *
 * Tap an entry to open its details below, the way a Split View cell does. Your
 * own entries edit there (the same `op: "edit"` / `op: "delete"` writes);
 * everyone else's only read. Tap an empty spot in a person's lane, or
 * "+ Add time", to log time there for that person — you or anyone else (this
 * view is admin + office only). Pick the job, and the new entry is Split
 * View's NewEntry — the Log-a-range POST /api/employee-time with that
 * person's `userId`. The server's acting-as rule (src/lib/timeSubject.ts)
 * allows someone else's only for admin and office, and the Time Entries log
 * records who filed it. Other people's time comes through
 * /api/employee-time/history `actingAs`, which the server allows for admin and
 * office only.
 */

interface Side {
  entries: Entry[];
  loading: boolean;
  err: string;
}

// One colour per person, in pick order. Literal class names so Tailwind keeps them.
const HUES = [
  { block: "border-sky-500 bg-sky-500/15", dot: "bg-sky-500" },
  { block: "border-emerald-500 bg-emerald-500/15", dot: "bg-emerald-500" },
  { block: "border-violet-500 bg-violet-500/15", dot: "bg-violet-500" },
  { block: "border-rose-500 bg-rose-500/15", dot: "bg-rose-500" },
  { block: "border-amber-500 bg-amber-500/15", dot: "bg-amber-500" },
  { block: "border-teal-500 bg-teal-500/15", dot: "bg-teal-500" },
] as const;
const MAX_PEOPLE = HUES.length;
const DENSITY = {
  compact: { hourPx: 44, snap: 30, tick: 30 },
  normal: { hourPx: 64, snap: 15, tick: 30 },
  detailed: { hourPx: 88, snap: 15, tick: 15 },
} as const;
/** Entries before 6 AM never pick where the day opens (they stay drawn, above). */
const EARLY_CUTOFF_MIN = 6 * 60;

/** A new entry being placed: whose, the day, the tapped start ("" = after the day's last stop), and its job. */
interface Draft {
  who: string;
  day: string;
  start: string;
  /** The start was typed in the form, so a change of day or person keeps it. */
  startTyped?: boolean;
  job: { id: string; label: string } | null;
  /** Another person's entry being copied onto your time, and the ones queued after it. */
  copy?: Entry;
  queue?: Entry[];
  /** The form is showing. On a phone a tapped spot first shows a dashed box; its + opens the form. */
  open: boolean;
}

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

const orgToday = () => orgDay(new Date().toISOString());
/** An entry with whose it is, for laying several people's time into one column. */
type Tagged = Entry & { who: string };

/** Overlapping entries folded into one block, opened as a list. */
interface Stack {
  key: string;
  day: string;
  items: Tagged[];
  minutes: number;
  /** Whose lane the fold sits in, and where it ends: a new entry starts there. */
  who: string;
  end: string;
}

// Matches the `pad` screen in tailwind.config.ts. False until mounted, so the
// server's render and the first client render agree.
function useMin(px: number) {
  const [pad, setPad] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${px}px)`);
    const on = () => setPad(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [px]);
  return pad;
}
const useIsPad = () => useMin(744);
const useIsXl = () => useMin(1280); // tailwind `xl`

const weekdayShort = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" });

const hourLabel = (h: number) =>
  h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`;

export function WeekCalendar({
  users,
  appUserIds,
  myId,
  jobs,
  orgTypes,
  payRules,
  codeDefaults,
  onExit,
  renderPanel,
  weekdaysOnly = false,
  leading,
}: {
  users: User[];
  appUserIds: string[];
  myId: string;
  /** Every open job — the new entry's job list, same as Split View's. */
  jobs: JobRef[];
  orgTypes: string[];
  /** Your own job + cost code → pay type rules (/labor-rates). Anyone else's load on demand. */
  payRules: PayTypeRule[];
  /** Your own default cost code per job (/labor-rates). */
  codeDefaults: CostCodeDefault[];
  /** Back to the grid Split View. */
  /** Time page only: shows the Beta tag and a way back to Split View. */
  onExit?: () => void;
  /** True → Saturday and Sunday are not drawn (the Labor page). */
  weekdaysOnly?: boolean;
  /** A switch the page owns (Labor's List | Calendar). A phone draws it on the left of the + Add time row; pad and up, above the toolbar. */
  leading?: ReactNode;
  /** Given → a tapped entry opens this panel to the right of the calendar (below it on a narrow screen) instead of the details card. */
  renderPanel?: (a: {
    entry: Entry;
    who: string;
    name: string;
    close: () => void;
    reload: () => void;
    /** Another person's entry: opens the copy form for your own time. */
    onCopyEntry?: () => void;
    /** Another person's entry that is already on your week. */
    onMine?: boolean;
  }) => ReactNode;
}) {
  // Everyone who signs into the app, you first.
  const people = useMemo(() => {
    const app = new Set(appUserIds);
    const rest = users
      .filter((u) => app.has(u.id) && u.id !== myId)
      .sort((a, b) => a.name.localeCompare(b.name));
    const me = users.find((u) => u.id === myId);
    return me ? [me, ...rest] : rest;
  }, [users, appUserIds, myId]);

  const [week, setWeek] = useState(() => weekStart(orgToday()));
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  // The columns drawn. The week is still fetched whole (days[0]..days[6]).
  const cols = useMemo(
    () =>
      weekdaysOnly
        ? days.filter((d) => {
            const w = new Date(d + "T00:00:00Z").getUTCDay();
            return w !== 0 && w !== 6;
          })
        : days,
    [days, weekdaysOnly],
  );
  // A phone shows one day (or three) of the week at a time; `pad` and up, the whole week.
  const isPad = useIsPad();
  const isXl = useIsXl();
  const [mode, setMode] = useState<"day" | "3day">("day");
  // Today's place in this week's columns (Saturday and Sunday fall on Friday when not drawn).
  const todayIndex = () => {
    const t = orgToday();
    const i = Math.round((Date.parse(`${t}T00:00:00Z`) - Date.parse(`${weekStart(t)}T00:00:00Z`)) / 864e5);
    return Math.min(Math.max(0, i), cols.length - 1);
  };
  const [focus, setFocus] = useState(todayIndex);
  const fi = Math.min(focus, cols.length - 1);
  const start3 = Math.max(0, Math.min(fi, cols.length - 3));
  const shownCols = isPad ? cols : mode === "day" ? [cols[fi]] : cols.slice(start3, start3 + 3);
  /** Move the phone's day (or 3 days) by `n`, rolling into the next or last week. */
  function step(n: number) {
    const next = (mode === "day" ? fi : start3) + n;
    if (next < 0) {
      setWeek((w) => addDays(w, -7));
      setFocus(cols.length - 1);
    } else if (next >= cols.length) {
      setWeek((w) => addDays(w, 7));
      setFocus(0);
    } else setFocus(next);
  }
  const swipe = useRef<{ x: number; y: number } | null>(null);
  // How wide one day column draws, so overlaps that would be too thin to read fold up.
  const [colW, setColW] = useState<number | null>(null);
  const ro = useRef<ResizeObserver | null>(null);
  const measureCol = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(([en]) => setColW(en.contentRect.width));
    ro.current.observe(el);
  }, []);
  const [stack, setStack] = useState<Stack | null>(null);
  // How tall an hour draws (px), where a tapped empty spot snaps and where the faint lines fall (minutes).
  const [density, setDensity] = useState<keyof typeof DENSITY>("normal");
  const { hourPx, snap, tick } = DENSITY[density];
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  const [scrollTop, setScrollTop] = useState(0);

  // You, then the default comparison — the same start Split View makes.
  const [others, setOthers] = useState<string[]>(() => {
    const ty = people.find((u) => u.id !== myId && DEFAULT_OTHER.test(u.name));
    return ty ? [ty.id] : [];
  });
  // You can switch yourself off, but one person always stays on.
  const [meOn, setMeOn] = useState(true);
  const shown = useMemo(() => (meOn ? [myId, ...others] : others), [meOn, myId, others]);
  const [sides, setSides] = useState<Record<string, Side>>({});
  const [sel, setSel] = useState<{ who: string; id: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  // Sent, not yet read back from JobTread (the create is detached), per person.
  const [pending, setPending] = useState<{ who: string; e: Entry }[]>([]);
  // Another person's pay-type rules and default cost codes, read when you add time for them.
  const [rulesFor, setRulesFor] = useState<
    Record<string, { rules: PayTypeRule[]; codeDefaults: CostCodeDefault[] }>
  >({});

  const keyOf = useCallback((id: string) => `${id}|${week}`, [week]);

  const load = useCallback(
    async (id: string, quiet = false) => {
      const key = `${id}|${days[0]}`;
      const put = (s: Side) => setSides((m) => ({ ...m, [key]: s }));
      if (!quiet) put({ entries: [], loading: true, err: "" });
      const actingAs = id && id !== myId ? `&actingAs=${encodeURIComponent(id)}` : "";
      try {
        const res = await fetch(
          `/api/employee-time/history?start=${days[0]}&end=${days[6]}${actingAs}`,
          {
            cache: "no-store",
          },
        );
        const j = await res.json();
        if (!res.ok || j.ok === false)
          put({ entries: [], loading: false, err: j.error || "Could not load the week." });
        else put({ entries: j.entries ?? [], loading: false, err: "" });
      } catch {
        put({ entries: [], loading: false, err: "Couldn't reach the server." });
      }
    },
    [days, myId],
  );

  // Load each shown person's week once; adding a person loads only that person.
  useEffect(() => {
    for (const id of shown) if (!sides[keyOf(id)]) load(id);
  }, [shown, sides, keyOf, load]);

  const nameOf = (id: string) =>
    id === myId ? "You" : (users.find((u) => u.id === id)?.name ?? "Employee");
  const hueOf = (id: string) => HUES[Math.max(0, shown.indexOf(id)) % HUES.length];

  const perPerson = shown.map((id) => {
    const side = sides[keyOf(id)];
    let entries = (side?.entries ?? []).filter((e) => days.includes(e.date));
    // A new entry shows at once, then gives way to the real one (job, day, start).
    const real = entries;
    entries = [
      ...real,
      ...pending
        .filter((p) => p.who === id)
        .map((p) => p.e)
        .filter(
          (p) =>
            days.includes(p.date) &&
            !real.some(
              (e) => e.jobId === p.jobId && e.date === p.date && e.startTime === p.startTime,
            ),
        ),
    ];
    return { id, side, entries, total: entries.reduce((s, e) => s + e.minutes, 0) };
  });

  const range = hourRange(perPerson.flatMap((p) => p.entries.map(entrySpan)));
  const hours = Array.from({ length: range.to - range.from }, (_, i) => range.from + i);
  const height = (range.to - range.from) * hourPx;
  const loading = perPerson.some((p) => !p.side || p.side.loading);
  const errors = perPerson.filter((p) => p.side?.err);
  const today = orgToday();

  // Open the calendar 30 minutes before the first entry in view at or after 6 AM (else at 7 AM),
  // once per load and again when the day changes. One middle-of-the-night entry stays drawn
  // above, a scroll away, but never picks where the day opens.
  const firstStart = Math.min(
    ...perPerson.flatMap((p) =>
      p.entries
        .filter((e) => shownCols.includes(e.date))
        .map((e) => entrySpan(e).start)
        .filter((s) => s >= EARLY_CUTOFF_MIN),
    ),
  );
  const scrollTarget = Math.max(
    0,
    (((Number.isFinite(firstStart) ? firstStart - 30 : 7 * 60) - range.from * 60) / 60) * hourPx,
  );
  const shownKey = shownCols.join("|");
  const lastShownKey = useRef(shownKey);
  useEffect(() => {
    if (loading) {
      scrolled.current = false;
      return;
    }
    if (lastShownKey.current !== shownKey) {
      lastShownKey.current = shownKey;
      scrolled.current = false;
    }
    if (scrolled.current || !scrollRef.current) return;
    scrolled.current = true;
    scrollRef.current.scrollTop = scrollTarget;
    setScrollTop(scrollTarget);
  }, [loading, scrollTarget, shownKey]);
  // Entries drawn above the top of what you can see: a quiet pill says so and scrolls up to them.
  const earlierCount = perPerson.reduce(
    (n, p) =>
      n +
      p.entries.filter(
        (e) =>
          shownCols.includes(e.date) &&
          ((entrySpan(e).end - range.from * 60) / 60) * hourPx <= scrollTop,
      ).length,
    0,
  );

  // Each day column's blocks: one lane per person while a lane stays readable,
  // else everyone's time shares the column. Overlaps too thin to read fold up.
  const colPx = colW ?? Infinity;
  const lanePx = colPx / shown.length;
  const merged = shown.length > 1 && lanePx < MIN_BLOCK_PX;
  const lanesFor = (d: string) => {
    const tag = (p: (typeof perPerson)[number]): Tagged[] =>
      p.entries.filter((e) => e.date === d).map((e) => ({ ...e, who: p.id }));
    if (merged)
      return [{ lane: 0, lanes: 1, pieces: stackNarrow(placeBlocks(perPerson.flatMap(tag)), colPx) }];
    return perPerson.map((p, lane) => ({
      lane,
      lanes: shown.length,
      pieces: stackNarrow(placeBlocks(tag(p)), lanePx),
    }));
  };
  const pickFromStack = (e: Tagged) => {
    setStack(null);
    setDraft(null);
    setSel({ who: e.who, id: e.id });
  };
  const stackList = (st: Stack) => (
    <div onClick={(ev) => ev.stopPropagation()}>
      <ListCard>
        {[...st.items]
          .sort((a, b) => a.startTime.localeCompare(b.startTime))
          .map((e) => (
            <ListRow
              key={`${e.who}-${e.id}`}
              onClick={() => pickFromStack(e)}
              icon={<span aria-hidden className={`h-2.5 w-2.5 rounded-full ${hueOf(e.who).dot}`} />}
              label={rowLabel(e)}
              desc={`${nameOf(e.who)} · ${range12(e.startTime, e.endTime)}`}
              trailing={
                <span className="text-sm font-semibold tabular-nums">
                  {fmtClock(e.minutes) || "open"}
                </span>
              }
            />
          ))}
        <ListRow
          onClick={() => {
            setStack(null);
            startDraft(st.who, st.day, st.end);
          }}
          icon={<span aria-hidden className={`h-2.5 w-2.5 rounded-full ${hueOf(st.who).dot}`} />}
          label="Add time here"
          desc={`For ${st.who === myId ? "you" : nameOf(st.who)}, starting after these`}
        />
      </ListCard>
    </div>
  );
  const stackTitle = (st: Stack) =>
    `${shortDay(st.day)} · ${st.items.length} entries · ${fmtClock(st.minutes) || "0:00"}`;

  const picked = sel
    ? perPerson.find((p) => p.id === sel.who)?.entries.find((e) => e.id === sel.id)
    : undefined;

  // Whose time the new entry is: you, or the person whose lane you tapped.
  const subject = draft?.who ?? myId;
  const subjectRules = subject === myId ? { rules: payRules, codeDefaults } : rulesFor[subject];
  useEffect(() => {
    if (!subject || subject === myId || rulesFor[subject]) return;
    let alive = true;
    fetch(`/api/employee-time/pay-rules?actingAs=${encodeURIComponent(subject)}`)
      .then((r) => r.json())
      .then((j) =>
        j.ok === false
          ? { rules: [], codeDefaults: [] }
          : { rules: j.rules ?? [], codeDefaults: j.codeDefaults ?? [] },
      )
      .catch(() => ({ rules: [], codeDefaults: [] }))
      .then((r) => alive && setRulesFor((m) => ({ ...m, [subject]: r })));
    return () => {
      alive = false;
    };
  }, [subject, myId, rulesFor]);

  const entriesOf = (id: string) => perPerson.find((p) => p.id === id)?.entries ?? [];
  const theirs = entriesOf(subject);
  const subjectTypes = users.find((u) => u.id === subject)?.types?.map((t) => t.name) ?? orgTypes;
  const ctx: NewEntryCtx = {
    myId: subject,
    myName: users.find((u) => u.id === subject)?.name ?? "",
    payTypes: subjectTypes,
    payFor: (jobId, costCode) => {
      const t = matchPayType(subjectRules?.rules ?? [], { jtUserId: subject, jobId, costCode });
      return subjectTypes.includes(t) ? t : "";
    },
    payHint: theirs.find((e) => e.payType)?.payType ?? "",
    codeFor: (jobId) =>
      defaultCostCode(subjectRules?.codeDefaults ?? [], { jtUserId: subject, jobId }),
    costHint: (jobId) =>
      perPerson.flatMap((p) => p.entries).find((e) => e.jobId === jobId && e.costItemId)
        ?.costItemId ?? "",
    startHint: (day) => nextManualStartTime(theirs, subject, day),
    onCreated: (e) => {
      const who = subject;
      setPending((p) => [...p, { who, e }]);
      const next = draft?.queue ?? [];
      if (draft?.copy) toast(`Copied ${fmtClock(e.minutes)} to your time`, { description: rowLabel(e) });
      if (next.length) copyEntries(next);
      else {
        setDraft(null);
        setSel({ who, id: e.id });
      }
      // The JobTread write finishes after the answer, so look twice.
      setTimeout(() => load(who, true), 5000);
      setTimeout(() => load(who, true), 15000);
    },
  };

  /** Open a new entry for `who` on `day`. The job starts as the one they were on just before. */
  function startDraft(who: string, day: string, start: string, open = true) {
    const before = entriesOf(who)
      .filter((e) => e.date === day && e.jobId && (!start || e.startTime <= start))
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .pop();
    setSel(null);
    const at = cols.indexOf(day);
    if (at >= 0 && !shownCols.includes(day)) setFocus(at);
    setDraft({
      who,
      day,
      start,
      job: before ? { id: before.jobId, label: rowLabel(before) } : null,
      open,
    });
  }

  /** Open the copy form for the first of `list`; the rest follow one save at a time. */
  function copyEntries(list: Entry[]) {
    const [e, ...queue] = list;
    if (!meOn) setMeOn(true);
    setSel(null);
    const at = cols.indexOf(e.date);
    if (at >= 0 && !shownCols.includes(e.date)) setFocus(at);
    setDraft({
      who: myId,
      day: e.date,
      start: e.startTime,
      startTyped: true,
      job: { id: e.jobId, label: rowLabel(e) },
      copy: e,
      queue,
      open: true,
    });
  }
  /** Already on your week: same day and job, and the same start or the same note. */
  const onMine = (e: Entry) =>
    entriesOf(myId).some(
      (m) =>
        m.date === e.date &&
        m.jobId === e.jobId &&
        (m.startTime === e.startTime || (!!e.notes.trim() && m.notes.trim() === e.notes.trim())),
    );

  /** Copy this entry, or all of that person's day, onto your time. */
  const copyBar = (e: Entry, who: string) => {
    const day = entriesOf(who)
      .filter((x) => x.date === e.date && x.minutes > 0 && !x.open && !x.pending)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    const fresh = day.filter((x) => !onMine(x));
    const list = fresh.length ? fresh : day;
    const mine = onMine(e);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={e.open || !e.minutes} onClick={() => copyEntries([e])}>
          Copy to my time
        </Button>
        {day.length > 1 && (
          <Button variant="secondary" size="sm" onClick={() => copyEntries(list)}>
            Copy day ({list.length})
          </Button>
        )}
        {mine && <Chip>{e.notes.trim() ? "Already copied" : "On yours"}</Chip>}
      </div>
    );
  };

  const draftTitle = (d: Draft) =>
    d.copy ? (d.queue?.length ? `Copying ${d.queue.length + 1} entries` : "Copy to your time") : "New entry";

  const draftForm = (draft: Draft) => (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-neutral-500">
        <span aria-hidden className={`h-2 w-2 rounded-full ${hueOf(draft.who).dot}`} />
        {draft.copy ? (draft.queue?.length ? `Copying ${draft.queue.length + 1} entries to` : "Copy to") : "New entry for"}
        <Select
          aria-label="Employee"
          value={draft.who}
          onChange={(ev) => setDraftWho(ev.target.value)}
          className="w-auto"
        >
          {people
            .filter((u) => shown.includes(u.id) || shown.length < MAX_PEOPLE)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
                {u.id === myId ? " (you)" : ""}
              </option>
            ))}
        </Select>
        on
        <Select
          aria-label="Day"
          value={draft.day}
          onChange={(ev) =>
            setDraft({ ...draft, day: ev.target.value, start: draft.startTyped ? draft.start : "" })
          }
          className="w-auto"
        >
          {cols.map((d) => (
            <option key={d} value={d}>
              {shortDay(d)}
            </option>
          ))}
        </Select>
      </div>
      <div className="max-w-sm">
        <JobPicker
          value={draft.job?.id ?? ""}
          onChange={() => {}}
          onSelect={(j) =>
            setDraft({
              ...draft,
              job: j
                ? { id: j.id, label: rowLabel({ customer: j.customer ?? "", jobName: j.name }) }
                : null,
            })
          }
          jobs={jobs}
          includeAll={false}
          placeholder={draft.job?.label ?? "Pick a job…"}
        />
      </div>
      {draft.job && draft.who !== myId && !subjectRules ? (
        <Loading />
      ) : draft.job ? (
        <NewEntry
          key={`${draft.who}-${draft.job.id}-${draft.copy?.id ?? ""}`}
          jobId={draft.job.id}
          label={draft.job.label}
          day={draft.day}
          open
          ctx={ctx}
          prefill={
            draft.copy && draft.copy.jobId === draft.job.id
              ? {
                  start: draft.copy.startTime,
                  hours: fmtClock(draft.copy.minutes),
                  note: draft.copy.notes,
                  costItemId: draft.copy.costItemId,
                }
              : undefined
          }
          startAt={draft.start}
          onStartTyped={(start) => setDraft((d) => d && { ...d, start, startTyped: true })}
          onCancel={() => setDraft(null)}
        />
      ) : (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      )}
    </>
  );

  /** Change whose entry it is. Someone not on the calendar yet is added, so the new entry shows. */
  function setDraftWho(who: string) {
    if (!draft) return;
    if (!shown.includes(who) && shown.length < MAX_PEOPLE) {
      if (who === myId) setMeOn(true);
      else setOthers((o) => [...o, who]);
    }
    setDraft({ ...draft, who });
  }

  function toggle(id: string) {
    const on = shown.includes(id);
    if (on && shown.length === 1) return;
    if (!on && shown.length >= MAX_PEOPLE) return;
    if (id === myId) setMeOn(!on);
    else setOthers((o) => (on ? o.filter((x) => x !== id) : [...o, id]));
    if (sel?.who === id) setSel(null);
  }

  const detailsCard = sel && picked && !renderPanel && (
    <Card className="space-y-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500">
        <span aria-hidden className={`h-2 w-2 rounded-full ${hueOf(sel.who).dot}`} />
        {nameOf(sel.who)} · {rowLabel(picked)} · {shortDay(picked.date)}
      </p>
      {sel.who === myId && !picked.pending && !picked.open ? (
        <EntryEditor
          key={picked.id}
          e={picked}
          label={rowLabel(picked)}
          onSaved={() => load(myId, true)}
        />
      ) : (
        <ReadEntry e={picked} />
      )}
      {sel.who !== myId && copyBar(picked, sel.who)}
    </Card>
  );

  return (
    <div
      className={`xl:grid xl:items-start xl:gap-4 ${
        renderPanel ? "xl:grid-cols-[minmax(0,1fr)_24rem]" : "xl:grid-cols-[minmax(0,1fr)_22rem]"
      }`}
    >
    <div className="min-w-0 space-y-3">
      {/* pad and up: the page's own switch (Labor's List | Calendar) stays above, as it was. */}
      {isPad && leading}
      <div className="flex flex-wrap items-center gap-2">
        {/* Phone row 1: the page's switch on the left (when it has one), + Add time on the right.
            pad and up: on the right of the week. */}
        <div
          className={`flex w-full items-center gap-2 pad:order-last pad:ml-auto pad:w-auto ${
            leading && !isPad ? "justify-between" : ""
          }`}
        >
          {!isPad && leading}
          <Button
            size="sm"
            onClick={() => startDraft(myId, days.includes(orgToday()) ? orgToday() : days[0], "")}
          >
            + Add time
          </Button>
          {onExit && (
            <Button variant="secondary" size="sm" className="ml-auto" onClick={onExit}>
              Back to Split View
            </Button>
          )}
        </div>
        {/* Phone row 2: the week on the left, Today and Day | 3-Day on the right, never wrapping. */}
        <div className="flex w-full flex-nowrap items-center justify-between gap-2 pad:contents">
          <div className="flex min-w-0 shrink items-center gap-0.5 pad:gap-1">
            <IconButton
              label="Previous week"
              className="!w-8 pad:!w-11"
              onClick={() => setWeek((w) => addDays(w, -7))}
            >
              ‹
            </IconButton>
            <span className="whitespace-nowrap text-center text-sm font-bold tabular-nums pad:min-w-40">
              {shortDay(cols[0])} – {shortDay(cols[cols.length - 1])}
              <span className="hidden pad:inline">, {days[6].slice(0, 4)}</span>
            </span>
            <IconButton
              label="Next week"
              className="!w-8 pad:!w-11"
              onClick={() => setWeek((w) => addDays(w, 7))}
            >
              ›
            </IconButton>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 pad:contents">
            {(isPad || !days.includes(orgToday())) && (
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 whitespace-nowrap !px-2.5 pad:!px-3"
                onClick={() => {
                  setWeek(weekStart(orgToday()));
                  setFocus(todayIndex());
                }}
              >
                <span className="pad:hidden">Today</span>
                <span className="hidden pad:inline">This week</span>
              </Button>
            )}
            <Segmented
              label="Calendar detail"
              className="max-pad:hidden"
              value={density}
              onChange={setDensity}
              options={[
                { value: "compact", label: "Compact" },
                { value: "normal", label: "Normal" },
                { value: "detailed", label: "Detailed" },
              ]}
            />
            <Segmented
              label="Days shown"
              className="pad:hidden"
              value={mode}
              onChange={setMode}
              options={[
                { value: "day", label: "Day" },
                { value: "3day", label: "3-Day" },
              ]}
            />
          </div>
        </div>
      </div>

      <ChipScroller>
        {people.map((u) => {
          const me = u.id === myId;
          const on = shown.includes(u.id);
          const full = !on && shown.length >= MAX_PEOPLE;
          const total = perPerson.find((p) => p.id === u.id)?.total ?? 0;
          return (
            <FilterChip
              key={u.id}
              on={on}
              onClick={() => !full && toggle(u.id)}
              title={full ? `Up to ${MAX_PEOPLE} people at once` : undefined}
            >
              {on && <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${hueOf(u.id).dot}`} />}
              {me ? "You" : u.name}
              {on && <span className="tabular-nums">· {fmtClock(total) || "0:00"}</span>}
            </FilterChip>
          );
        })}
      </ChipScroller>

      {/* Phone: the week's days, one tap to switch. */}
      {!isPad && (
        <div
          className="grid gap-1"
          style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}
        >
          {cols.map((d, i) => {
            const on = shownCols.includes(d);
            const main = i === fi;
            return (
              <Button
                key={d}
                variant={main ? "primary" : "ghost"}
                size="xs"
                aria-pressed={on}
                onClick={() => setFocus(i)}
                className={`min-h-11 flex-col !gap-0 !px-0 text-[11px] leading-tight ${
                  main ? "" : on ? "bg-accent/15 !text-accent" : d === today ? "!text-accent" : "font-normal"
                }`}
              >
                {weekdayShort(d)}
                <span className="text-sm tabular-nums">{Number(d.slice(8))}</span>
              </Button>
            );
          })}
        </div>
      )}

      {errors.map((p) => (
        <Banner key={p.id} tone="error">
          {nameOf(p.id)}: {p.side?.err}
        </Banner>
      ))}

      <Card pad={false} className="relative overflow-hidden">
        {earlierCount > 0 && !loading && (
          <Button
            variant="secondary"
            size="xs"
            onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            className="absolute left-1/2 top-1.5 z-40 -translate-x-1/2 !rounded-pill shadow-sm"
          >
            ↑ {earlierCount} earlier
          </Button>
        )}
        <div
          ref={scrollRef}
          onScroll={(ev) => setScrollTop(ev.currentTarget.scrollTop)}
          className="max-h-[70dvh] overflow-auto pad:max-h-none"
          onTouchStart={(ev) => {
            const t = ev.touches[0];
            swipe.current = isPad ? null : { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={(ev) => {
            const from = swipe.current;
            swipe.current = null;
            if (!from) return;
            const t = ev.changedTouches[0];
            const dx = t.clientX - from.x;
            const dy = t.clientY - from.y;
            // A sideways swipe moves the phone's day; an up-and-down one scrolls the hours.
            if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy))
              step((dx < 0 ? 1 : -1) * (mode === "day" ? 1 : 3));
          }}
        >
        {loading ? (
          <div className="p-4">
            <Loading />
          </div>
        ) : (
          <div
            className="grid"
            style={{
              gridTemplateColumns: isPad
                ? `3.25rem repeat(${shownCols.length}, minmax(${Math.max(6, shown.length * 3)}rem, 1fr))`
                : `3.25rem repeat(${shownCols.length}, minmax(0, 1fr))`,
            }}
          >
            {/* Day headings. A phone on one day has the day strip above instead. */}
            {(isPad || mode !== "day") && (
              <>
                <div className="sticky left-0 top-0 z-30 border-b border-line-soft bg-white dark:bg-ink-raised" />
                {shownCols.map((d) => (
                  <div
                    key={d}
                    className={`sticky top-0 z-20 border-b border-l border-line-soft bg-white px-2 py-1.5 text-center text-xs font-semibold dark:bg-ink-raised ${
                      d === today ? "text-accent" : "text-neutral-500"
                    }`}
                  >
                    {weekdayShort(d)}
                    <span className="block font-normal tabular-nums">
                      {d.slice(5).replace("-", "/")}
                    </span>
                  </div>
                ))}
              </>
            )}
            {/* A phone on one day with a lane per person: name each lane, so an empty one reads as nobody's time. */}
            {!isPad && mode === "day" && !merged && shown.length > 1 && (
              <>
                <div className="sticky left-0 top-0 z-30 border-b border-line-soft bg-white dark:bg-ink-raised" />
                <div className="sticky top-0 z-20 flex border-b border-l border-line-soft bg-white dark:bg-ink-raised">
                  {shown.map((id) => (
                    <span
                      key={id}
                      className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-1 py-1.5 text-xs font-semibold text-neutral-500 dark:text-neutral-400"
                    >
                      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${hueOf(id).dot}`} />
                      <span className="truncate">{id === myId ? "You" : nameOf(id).split(" ")[0]}</span>
                    </span>
                  ))}
                </div>
              </>
            )}

            {/* Hour gutter. */}
            <div className="sticky left-0 z-10 bg-white dark:bg-ink-raised" style={{ height }}>
              {hours.map((h) => (
                <div
                  key={h}
                  className="pr-1.5 text-right text-[10px] text-neutral-500 tabular-nums"
                  style={{ height: hourPx }}
                >
                  {hourLabel(h)}
                </div>
              ))}
            </div>

            {shownCols.map((d, ci) => (
              <div
                key={d}
                ref={ci === 0 ? measureCol : undefined}
                className="relative cursor-cell border-l border-line-soft"
                style={{ height }}
                title="Tap to add time here"
                onClick={(ev) => {
                  // An empty spot: a new entry for the person whose lane you tapped,
                  // starting where you tapped. A shared column starts with you.
                  const box = ev.currentTarget.getBoundingClientRect();
                  const lane = Math.min(
                    shown.length - 1,
                    Math.max(0, Math.floor(((ev.clientX - box.left) / box.width) * shown.length)),
                  );
                  const min =
                    range.from * 60 +
                    Math.floor((((ev.clientY - box.top) / hourPx) * 60) / snap) * snap;
                  startDraft(
                    merged ? shown[0] : shown[lane],
                    d,
                    hhmm(Math.min(Math.max(min, 0), 24 * 60 - snap)),
                    isPad,
                  );
                }}
              >
                {draft?.day === d && (
                  <div
                    aria-hidden={draft.open}
                    className={`absolute flex items-center justify-center rounded-chip border-2 border-dashed border-accent ${
                      draft.open ? "pointer-events-none" : "z-10"
                    }`}
                    style={{
                      top: ((toMin(draft.start || ctx.startHint(d)) - range.from * 60) / 60) * hourPx,
                      height: hourPx,
                      left: merged
                        ? "1px"
                        : `calc(${(Math.max(0, shown.indexOf(draft.who)) * 100) / shown.length}% + 1px)`,
                      width: merged ? "calc(100% - 2px)" : `calc(${100 / shown.length}% - 2px)`,
                    }}
                  >
                    {!draft.open && (
                      <IconButton
                        label="Add time here"
                        className="bg-accent text-2xl font-semibold leading-none !text-accent-fg shadow"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setDraft({ ...draft, open: true });
                        }}
                      >
                        +
                      </IconButton>
                    )}
                  </div>
                )}
                {hours.map((h) => (
                  <div
                    key={h}
                    aria-hidden
                    className="absolute inset-x-0 border-t border-line-soft"
                    style={{ top: (h - range.from) * hourPx }}
                  />
                ))}
                {tick > 0 &&
                  hours.flatMap((h) =>
                    Array.from({ length: 60 / tick - 1 }, (_, i) => (
                      <div
                        key={`${h}-${i}`}
                        aria-hidden
                        className="absolute inset-x-0 border-t border-dashed border-line-soft opacity-50"
                        style={{ top: (h - range.from) * hourPx + ((i + 1) * tick * hourPx) / 60 }}
                      />
                    )),
                  )}
                {lanesFor(d).map(({ lane, lanes, pieces }) =>
                  pieces.map((pc) => {
                    const laneW = 100 / lanes;
                    const top = (m: number) => ((m - range.from * 60) / 60) * hourPx;
                    const tall = (a: number, z: number) => Math.max(((z - a) / 60) * hourPx - 1, 18);
                    // One button draws both kinds: a single entry, or a fold of overlapping ones.
                    let key: string;
                    let title: string;
                    let on: boolean;
                    let tone: string;
                    let style: React.CSSProperties;
                    let onTap: () => void;
                    let body: ReactNode;
                    let st: Stack | null = null;
                    if (pc.kind === "stack") {
                      key = `${d}|${lane}|${pc.key}`;
                      const s: Stack = {
                        key,
                        day: d,
                        items: pc.items,
                        minutes: pc.minutes,
                        who: merged ? shown[0] : shown[lane],
                        end: hhmm(Math.min(pc.end, 24 * 60 - snap)),
                      };
                      st = s;
                      on = stack?.key === key;
                      title = stackTitle(s);
                      tone = "border-line-strong bg-neutral-100 text-neutral-900 dark:bg-ink-overlay dark:text-neutral-100";
                      style = {
                        top: top(pc.start),
                        height: tall(pc.start, pc.end),
                        left: `calc(${lane * laneW}% + 1px)`,
                        width: `calc(${laneW}% - 2px)`,
                      };
                      const wasOn = on;
                      onTap = () => !isPad && setStack(wasOn ? null : s);
                      body = (
                        <>
                          <span className="flex gap-0.5 py-0.5">
                            {[...new Set(pc.items.map((e) => e.who))].map((w) => (
                              <span key={w} aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${hueOf(w).dot}`} />
                            ))}
                          </span>
                          <span className="line-clamp-2 font-semibold tabular-nums">
                            {pc.items.length} entries · {fmtClock(pc.minutes) || "0:00"}
                          </span>
                        </>
                      );
                    } else {
                      const b = pc.b;
                      const who = b.e.who;
                      key = `${who}-${b.e.id}`;
                      on = sel?.who === who && sel.id === b.e.id;
                      const label = rowLabel(b.e);
                      title = `${nameOf(who)} · ${label} · ${b.e.startTime}–${b.e.endTime || "now"} · ${fmtClock(b.e.minutes) || "open"}`;
                      tone = hueOf(who).block;
                      style = {
                        top: top(b.start),
                        height: tall(b.start, b.end),
                        left: `calc(${lane * laneW + (b.col * laneW) / b.cols}% + 1px)`,
                        width: `calc(${laneW / b.cols}% - 2px)`,
                      };
                      const wasOn = on;
                      onTap = () => setSel(wasOn ? null : { who, id: b.e.id });
                      const mark = (b.e.open || b.e.pending) && " •";
                      // A half hour or less has room for one line: hours and job together.
                      body =
                        b.end - b.start <= 30 ? (
                          <span className="block truncate py-0.5 leading-tight">
                            <span className="font-semibold tabular-nums">
                              {fmtClock(b.e.minutes) || "open"}
                              {mark}
                            </span>{" "}
                            · {label}
                          </span>
                        ) : (
                          <>
                            <span className="block truncate font-semibold tabular-nums">
                              {fmtClock(b.e.minutes) || "open"}
                              {mark}
                            </span>
                            <span className="line-clamp-2">{label}</span>
                          </>
                        );
                    }
                    const el = (
                      <button
                        key={key}
                        type="button"
                        aria-label={st ? title : undefined}
                        title={title}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setDraft(null);
                          onTap();
                        }}
                        className={`absolute flex flex-col justify-start overflow-hidden rounded-chip border-l-[3px] px-1 py-0.5 text-left text-[10px] leading-tight ${tone} ${
                          on ? "z-10 ring-2 ring-accent" : "hover:brightness-95"
                        }`}
                        style={style}
                      >
                        {body}
                      </button>
                    );
                    if (!st || !isPad) return el;
                    const s = st;
                    // pad and up: the fold opens a list beside it instead of a sheet.
                    return (
                      <Popover
                        key={key}
                        open={on}
                        onOpenChange={(o) => setStack(o ? s : null)}
                        label={title}
                        className="w-80 space-y-2"
                        trigger={el}
                      >
                        <p
                          className="text-xs font-semibold text-neutral-500 dark:text-neutral-400"
                          onClick={(ev) => ev.stopPropagation()}
                        >
                          {title}
                        </p>
                        {stackList(s)}
                      </Popover>
                    );
                  }),
                )}
              </div>
            ))}
          </div>
        )}
        </div>
      </Card>

      <Sheet
        open={!isPad && !!stack}
        onClose={() => setStack(null)}
        title={stack ? stackTitle(stack) : undefined}
        label="Overlapping entries"
        expandable={false}
      >
        {stack && stackList(stack)}
      </Sheet>

      {!isXl && detailsCard}
      {isPad && !!draft?.open && (
        <Dialog onClose={() => setDraft(null)} title={draftTitle(draft)}>
          <div className="space-y-3">{draftForm(draft)}</div>
        </Dialog>
      )}
      <Sheet
        open={!isPad && !!draft?.open}
        onClose={() => setDraft(null)}
        title={draft ? draftTitle(draft) : "New entry"}
        expandable={false}
      >
        {draft && <div className="space-y-3">{draftForm(draft)}</div>}
      </Sheet>
    </div>
    {!renderPanel && isXl && (
      <aside className="sticky top-4">
        {detailsCard || (
          <Card>
            <p className="text-sm font-semibold">Details</p>
            <p className="mt-1 text-xs text-neutral-500">Select a time entry to see it here.</p>
          </Card>
        )}
      </aside>
    )}
    {renderPanel && (
      <aside className="mt-3 xl:sticky xl:top-4 xl:mt-0">
        {sel && picked ? (
          renderPanel({
            entry: picked,
            who: sel.who,
            name: nameOf(sel.who),
            close: () => setSel(null),
            reload: () => load(sel.who, true),
            onCopyEntry: sel.who !== myId ? () => copyEntries([picked]) : undefined,
            onMine: sel.who !== myId ? onMine(picked) : undefined,
          })
        ) : (
          <Card className="hidden xl:block">
            <p className="text-sm font-semibold">Details</p>
            <p className="mt-1 text-xs text-neutral-500">Select a time entry to see and edit it here.</p>
          </Card>
        )}
      </aside>
    )}
    </div>
  );
}
