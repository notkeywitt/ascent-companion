"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import { WeekCalendar } from "./WeekCalendar";
import { WeekCompare } from "./WeekCompare";
import { TimeCard } from "./TimeCard";
import {
  defaultCostCode,
  defaultPayType,
  itemName,
  matchPayType,
  type CostCodeDefault,
  type PayTypeRule,
} from "@/lib/payTypeMatch";
import { setUrlParam } from "@/lib/urlParam";
import { fmtHM } from "@/lib/leaveFormat";
import { endAfter } from "./weekGrid";
import { manualStopTime, nextManualStartTime, type ManualStartEntry } from "@/lib/manualStart";
import { flushNoteSave } from "@/lib/clockNoteSync";
import { Banner, Button, Notice, PageHeader, Segmented, Textarea } from "@/components/ui";
import {
  LS_CLOCK_VIEW,
  LS_JT_USER,
  fmtDuration,
  fmtElapsed,
  nowLocal,
  nowLocalSeconds,
  readLastPick,
  type CostItem,
  type DoneSummary,
  type HistoryEntry,
  type LastUsed,
  type Me,
  type OpenEntry,
  type PayType,
  type Photo,
  type SheetId,
  type SubmitResult,
  type UserRef,
} from "./employeeTimeModel";
import { CostSheet, JobSheet, OptionRow, Sheet, SwitchSheet, employeeTimeTitle } from "./EmployeeTimeParts";
import { useClockSync } from "./useClockSync";
import { useClockActions } from "./useClockActions";
import { useEntryEditor, useTimesheetHistory } from "./useTimesheets";
import { ClockOutSheet, ClockPanel, DoneScreen, LogRangeSheet } from "./ClockPanel";
import { EditEntrySheets, TimesheetsPanel } from "./Timesheets";

/**
 * /employee-time — the field crew's time clock, laid out like the phone
 * time-tracking apps the crew already knows (QuickBooks Workforce): two tabs,
 * a stack of tap-through field rows, and one big docked action button.
 *
 *  - TIME CLOCK (default): the big "Clocked out / Clocked in" state, the start
 *    time as tappable Today + time chips, then Job → Item →
 *    Note as rows that each open a bottom sheet picker. The docked pill clocks
 *    in; while running it becomes Clock out and the elapsed time counts up.
 *    Clock-in creates an OPEN JobTread time entry (startedAt only); clock-out
 *    sets its endedAt + the required note (updateTimeEntry). The Clock out
 *    sheet can also CORRECT the start time — "I started at 7, I clocked in at
 *    9" — and only a corrected one is written back. The note is mirrored to
 *    this device as it is typed, so leaving the screen mid-shift and coming
 *    back does not lose it. The running clock
 *    is resumed FROM JOBTREAD on load (GET /api/employee-time/clock returns the
 *    open entry), so opening the page anywhere — a new phone, a cleared
 *    browser, the office desktop — shows Clock out with the real start time and
 *    job/cost code. It's also mirrored to localStorage (like /mileage-tracker's
 *    start/end trip) as the offline fallback and to carry the one thing
 *    JobTread doesn't hold (the log's idempotency key); JobTread wins on any
 *    disagreement.
 *  - BREAK + SWITCH, both only while the clock runs, and both the same move:
 *    close the running entry now, open a new one when work resumes. The yellow
 *    pause button beside the docked pill starts a break (the pill then turns
 *    yellow and reads End Break). The Item row switches to a new item
 *    mid-shift. The blue Switch button beside the pause (JobTread's Switch)
 *    takes a note, then a new job and item. A break is therefore the GAP BETWEEN TWO ENTRIES, which
 *    is how JobTread models one — its own "add break" takes a start and a
 *    duration and SPLITS the entry. A first build deducted the minutes instead
 *    (`endNow: { breakDuration }`) and JobTread kept the full span; don't.
 *  - TIMESHEETS: the signed-in employee's own JobTread entries for a bi-monthly
 *    pay period (1st–15th / 16th–end), grouped by day with the day's total and
 *    its JobTread approval state, each row linking to JobTread.
 *  - The "+" beside the docked pill opens "Log a range" — the one-shot form for
 *    time already worked (job + cost code + start/stop + note + photos).
 *
 * The signed-in user is resolved to their linked JobTread user (via the
 * Employee roster) and times default to now. Every write is gated by
 * COMPANION_WRITES_ENABLED (default preview); the Time Entries sheet record +
 * photos are saved either way.
 *
 * There is NO location capture here: the nearest-job GPS pre-fill was removed
 * 2026-08-26 (unused, and it cost a permission prompt plus a fix on every load).
 */

export function EmployeeTimeClient({
  initialJobs,
  compareJobs,
  initialMe,
  initialJtUsers,
  initialOrgTypes,
  initialOpenEntry,
  identityResolved,
  lastUsed,
  canActAs = false,
  canCompare = false,
  appUserIds = [],
  initialPayRules = [],
  initialCodeDefaults = [],
}: {
  initialJobs: JobRef[];
  /** Every open job, for Split View (office/admin). The clock's own list is
   *  narrowed to the person's jobs; this one is not. */
  compareJobs: JobRef[];
  initialMe: Me | null;
  initialJtUsers: UserRef[];
  initialOrgTypes: string[];
  /** The shell's answer — first paint only; it can be old (see the mount effect). */
  initialOpenEntry: OpenEntry | null;
  identityResolved: boolean;
  lastUsed: LastUsed | null;
  /** Admin + office: may open this page as another employee. The server enforces it. */
  canActAs?: boolean;
  /** Admin + office: the week-compare tab and the Timesheets tab's "Email time
   *  entries" button. The history and email routes enforce it. */
  canCompare?: boolean;
  /** JobTread ids of people who sign into this app — Split View's employee list. */
  appUserIds?: string[];
  /** The signed-in person's pay-type rules (job + cost code → pay type), from /labor-rates. */
  initialPayRules?: PayTypeRule[];
  /** The signed-in person's default cost code per job, from /labor-rates. */
  initialCodeDefaults?: CostCodeDefault[];
}) {
  const [tab, setTabState] = useState<"clock" | "sheets" | "compare">("clock");
  // Split View's calendar mode (beta) — several people on one week calendar.
  const [calendarBeta, setCalendarBetaState] = useState(false);
  /* The tab and the calendar mode live in the address bar, so a notice or a
     pasted link can open a view: /employee-time?tab=compare&view=calendar.
     Read once on load; every switch rewrites the address in place. Split View
     needs canCompare, so a link to it opens the clock for anyone else. */
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("tab");
    if (t === "sheets") setTabState("sheets");
    if (t === "compare" && canCompare) {
      setTabState("compare");
      if (q.get("view") === "calendar") setCalendarBetaState(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setTab = (t: "clock" | "sheets" | "compare") => {
    setTabState(t);
    setUrlParam("tab", t === "clock" ? "" : t);
    if (t !== "compare") setUrlParam("view", "");
    else if (calendarBeta) setUrlParam("view", "calendar");
  };
  const setCalendarBeta = (on: boolean) => {
    setCalendarBetaState(on);
    setUrlParam("view", on ? "calendar" : "");
  };
  /* The Time Clock tab's two views on a desktop: the clock, or the TSheets-
     style week time card (./TimeCard.tsx). Remembered per device. The card
     needs the width, so a phone or tablet always gets the clock. */
  const [clockView, setClockView] = useState<"clock" | "card">("clock");
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setDesktop(mq.matches);
    on();
    mq.addEventListener("change", on);
    try {
      if (localStorage.getItem(LS_CLOCK_VIEW) === "card") setClockView("card");
    } catch {}
    return () => mq.removeEventListener("change", on);
  }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  /* ── VIEWING SOMEONE ELSE (admin + office) ─────────────────────────────────
     The JobTread user whose time this screen is showing, "" for your own. An
     admin or the office picks a person and the whole page follows: their
     running clock, their timesheet, and any edit saved from it.

     It is NOT remembered anywhere. It lives for this visit only, so nobody
     can come back tomorrow and file their own hours onto somebody else
     without noticing — closing the page is how you put it down.

     `canActAs` only draws the control. Every route re-decides it server-side
     from the session (src/lib/timeSubject.ts), so this state cannot grant
     anything on its own. */
  const [actingAsId, setActingAsId] = useState("");
  const [actingName, setActingName] = useState("");
  const acting = canActAs && !!actingAsId;
  // Appended to every /api/employee-time* call while acting. One place, so a
  // new call site cannot quietly read the admin's own time instead.
  const actingParam = acting ? `actingAs=${encodeURIComponent(actingAsId)}` : "";
  const actingBody = acting ? { userId: actingAsId } : {};

  // Reference data — all of it preloaded by the server shell (page.tsx), so the
  // screen paints complete. The fetches below are the COLD path only: they run
  // when the shell could not resolve who you are (first sign-in, expired link).
  const [me, setMe] = useState<Me | null>(initialMe);
  const [jtUsers, setJtUsers] = useState<UserRef[]>(initialJtUsers);
  const [orgTypes, setOrgTypes] = useState<string[]>(initialOrgTypes);
  const [jobs, setJobs] = useState<JobRef[]>(initialJobs);
  // The signed-in user's PTO/sick balances, for the summary strip + link to
  // /time-off. Best-effort — a failure just hides the chips.
  const [leaveBal, setLeaveBal] = useState<{ leaveType: string; balance: number }[]>([]);

  // Who's logging — the roster link, or a one-time manual pick when unlinked.
  const [pickedUserId, setPickedUserId] = useState("");

  // Shared job/cost/pay-type context — used by the clock and by Log a range.
  const [jobId, setJobId] = useState("");
  const [costItems, setCostItems] = useState<CostItem[]>([]);
  const [loadingCosts, setLoadingCosts] = useState(false);
  const [costItemId, setCostItemId] = useState("");

  // The clock's own start time. Follows the wall clock until the crew member
  // edits a chip (startTouched) — that's the "I forgot to clock in at 7" case.
  const [startAt, setStartAt] = useState(nowLocal());
  const [startTouched, setStartTouched] = useState(false);

  // Log-a-range-only fields.
  const [startTime, setStartTime] = useState(nowLocal());
  const [endTime, setEndTime] = useState(nowLocal());
  // The Duration field's text while it is being typed ("2:30", "2.5"). null
  // means show the length of the Start-to-Stop range instead.
  const [durText, setDurText] = useState<string | null>(null);
  // Log a range starts after the day's last logged stop (8:00 AM on an empty
  // day) until the start time is changed by hand. Ranges logged here this
  // visit count too, so a day typed in one entry after another stacks.
  const [manualStartTyped, setManualStartTyped] = useState(false);
  const [loggedHere, setLoggedHere] = useState<ManualStartEntry[]>([]);

  // Shared note/photos — used by Log a range (upfront) and the clock (the note
  // can be written before clocking in; it's required to clock out).
  const [photos, setPhotos] = useState<Photo[]>([]);

  // Which bottom sheet is open, if any — and which one to fall back to when it
  // closes. A picker opened from inside "Log a range" replaces that sheet, so
  // it has to hand the screen back rather than dumping you on the page.
  const [sheet, setSheet] = useState<SheetId>(null);
  const [returnSheet, setReturnSheet] = useState<SheetId>(null);

  const clock = useClockSync({
    identityResolved,
    initialOpenEntry,
    acting,
    actingAsId,
    canActAs,
    busy,
    setErr,
    setMe,
    setJtUsers,
    setOrgTypes,
    setLeaveBal,
  });
  const { note, setNote, activeClock, setActiveClock, nowMs, clockNote, setClockNote } = clock;
  const { resolving, checkingClock, clockUnknown, setClockUnknown, closedHereRef, seedNoteFromJobTread } = clock;
  // The end time used when clocking out. It follows the wall clock until you
  // change it — that is the "we forgot to clock out at 3" case.
  const [endAt, setEndAt] = useState(nowLocal());
  const [endTouched, setEndTouched] = useState(false);
  // The START time, correctable on the way out — the "I actually started at 7,
  // I only clocked in at 9" case. Seeded from the running clock every time the
  // Clock out sheet opens; an untouched value is never written back.
  const [outStartAt, setOutStartAt] = useState(nowLocal());
  const [outStartTouched, setOutStartTouched] = useState(false);

  // Log-a-range idempotency key — one per logical submission, held here so a
  // retry after a dropped response reuses it (backend dedupes on it). Cleared on
  // success so "Log another" starts a new one.
  const manualKeyRef = useRef("");

  const [done, setDone] = useState<{ result: SubmitResult; summary: DoneSummary } | null>(null);

  const history = useTimesheetHistory({ tab, done, actingParam });
  const { historyEntries, loadHistory } = history;

  // Remembered JobTread-user pick (only used when the roster link is missing).
  useEffect(() => {
    if (!me || me.jtUserId) return;
    try {
      const saved = localStorage.getItem(LS_JT_USER + (me.email || ""));
      if (saved) setPickedUserId(saved);
    } catch {}
  }, [me]);

  // Acting wins: it is the whole point of the picker, and it is what every
  // write body already sends as `userId`, so nothing else has to know.
  const effectiveUserId = (acting ? actingAsId : me?.jtUserId || pickedUserId || "").trim();
  const effectiveUser = useMemo(
    () => jtUsers.find((u) => u.id === effectiveUserId) ?? null,
    [jtUsers, effectiveUserId],
  );
  // The indicator in the page title. It describes THIS sign-in, not the person
  // being viewed — an admin acting as somebody else is still linked or not on
  // their own account.
  const linkState: "checking" | "linked" | "unlinked" = resolving
    ? "checking"
    : me?.jtUserId
      ? "linked"
      : "unlinked";
  const linkTitle = employeeTimeTitle(linkState, me?.jtUserName || me?.name || me?.email || "");

  const effectiveName = acting
    ? actingName || effectiveUser?.name || ""
    : me?.name || me?.jtUserName || effectiveUser?.name || "";

  // Open a sheet, optionally remembering the one it covered.
  function openSheet(id: SheetId, from: SheetId = null) {
    setReturnSheet(from);
    setSheet(id);
  }
  // Close the open sheet, reopening whatever it covered.
  function closeSheet() {
    setSheet(returnSheet);
    setReturnSheet(null);
  }

  function pickUser(id: string) {
    setPickedUserId(id);
    closeSheet();
    try {
      if (me?.email) localStorage.setItem(LS_JT_USER + me.email, id);
    } catch {}
  }

  // Start on what you used last: this device's remembered pick first, else the
  // job/cost/pay of your newest JobTread entry (which the shell read for us). A
  // crew member on the same job all week taps Clock in and nothing else.
  // The cost code is applied further down — it can only be set once the picked
  // job's cost codes have loaded.
  const wantedRef = useRef<LastUsed | null>(null);
  useEffect(() => {
    const pick = readLastPick(me?.email) ?? lastUsed;
    if (!pick?.jobId) return;
    wantedRef.current = pick;
    setJobId((cur) => cur || pick.jobId);
  }, [me, lastUsed]);

  // The default-code lookup the cost load below reads. A ref, so the load keys
  // on the job alone and still sees the latest person and table.
  const codeDefaultRef = useRef<(jid: string) => string>(() => "");
  // A job's cost codes (its budget cost items). Reload on job change.
  useEffect(() => {
    setCostItemId("");
    setCostItems([]);
    if (!jobId) return;
    setLoadingCosts(true);
    fetch(`/api/employee-time?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((j) => {
        const items: CostItem[] = j.ok === false ? [] : (j.costItems ?? []);
        setCostItems(items);
        // Re-select the remembered cost code, but only on the job it belongs to
        // and only if that job still carries it. Otherwise start on the office's
        // default code for this person on this job (/labor-rates), if any.
        const want = wantedRef.current;
        if (want && want.jobId === jobId && want.costItemId && items.some((c) => c.id === want.costItemId)) {
          setCostItemId(want.costItemId);
        } else {
          const code = codeDefaultRef.current(jobId);
          const hit = code ? items.find((c) => c.number === code) : undefined;
          if (hit) setCostItemId(hit.id);
        }
      })
      .catch(() => setCostItems([]))
      .finally(() => setLoadingCosts(false));
  }, [jobId]);

  // Pay type: there is no picker. Every entry files Regular Pay (lib/payTypeMatch
  // defaultPayType), checked against the resolved user's OWN set when the grant
  // can read it. The org-wide list is not a person's set, so it is not used.
  const perMemberTypes = effectiveUser?.types;
  const payTypes: PayType[] = useMemo(() => perMemberTypes ?? [], [perMemberTypes]);

  /* ── PAY TYPE FROM THE RULES ──────────────────────────────────────────────
     The office's table on /labor-rates says which pay type this person gets on
     a job and cost code, and the Labor Rates Map adds their pay type at each
     job + code's map rate (lib/payTypeRules listClockPayTypeRules). A
     combination either knows files that pay type; everything else files
     Regular Pay. */
  const [payRules, setPayRules] = useState<PayTypeRule[]>(initialPayRules);
  const [codeDefaults, setCodeDefaults] = useState<CostCodeDefault[]>(initialCodeDefaults);
  useEffect(() => {
    // The shell loaded your own; reload for whoever the page is about.
    if (!acting) {
      setPayRules(initialPayRules);
      setCodeDefaults(initialCodeDefaults);
      return;
    }
    let alive = true;
    fetch(`/api/employee-time/pay-rules?${actingParam}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        setPayRules(j.ok === false ? [] : (j.rules ?? []));
        setCodeDefaults(j.ok === false ? [] : (j.codeDefaults ?? []));
      })
      .catch(() => {
        if (alive) setPayRules([]);
        if (alive) setCodeDefaults([]);
      });
    return () => {
      alive = false;
    };
    // initialPayRules is the server's first answer and does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acting, actingParam]);
  const rulePayType = (jid: string, code: string) => {
    const t = matchPayType(payRules, { jtUserId: effectiveUserId, jobId: jid, costCode: code });
    // Only a pay type this person actually has; a stale rule is ignored. When
    // their set cannot be read, the rule stands.
    return t && (!perMemberTypes || perMemberTypes.some((p) => p.name === t)) ? t : "";
  };
  codeDefaultRef.current = (jid) => defaultCostCode(codeDefaults, { jtUserId: effectiveUserId, jobId: jid });
  const regularPay = defaultPayType(payTypes.map((p) => p.name));
  /** The pay type to file for a job and cost code: the office's rule, else Regular Pay. */
  const payTypeFor = (jid: string, code: string) => rulePayType(jid, code) || regularPay;
  const payType = payTypeFor(jobId, costItems.find((c) => c.id === costItemId)?.number ?? "");

  // The job list: only the jobs this person is added to in JobTread, in a
  // phase that takes time (lib/timeClockJobs). The shell preloads your own;
  // this reloads it for whoever the page is about, and retries a failed or
  // identity-less preload.
  const [jobsReady, setJobsReady] = useState(initialJobs.length > 0 && !!initialMe?.jtUserId);
  useEffect(() => {
    if (!acting && initialJobs.length && initialMe?.jtUserId) {
      setJobs(initialJobs);
      setJobsReady(true);
      return;
    }
    let alive = true;
    setJobsReady(false);
    fetch(`/api/employee-time/jobs?${actingParam}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive || j.ok === false) return;
        setJobs(j.jobs ?? []);
        setJobsReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // initialJobs/initialMe are the server's first answer and do not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acting, actingParam, me?.jtUserId]);

  // A remembered job this person is no longer on is not a pick: clear it, so
  // the clock cannot start on a job the list does not offer. A running clock
  // keeps its job — it was valid when it started.
  useEffect(() => {
    if (!jobsReady || activeClock || !jobId) return;
    if (!jobs.some((j) => j.id === jobId)) setJobId("");
  }, [jobsReady, jobs, jobId, activeClock]);

  const selectedJob = useMemo(() => jobs.find((j) => j.id === jobId) ?? null, [jobs, jobId]);
  const jobLabelText = selectedJob ? jobRefLabel(selectedJob) : "";
  const selectedCost = costItems.find((c) => c.id === costItemId) ?? null;
  const costLabelText = selectedCost
    ? itemName(selectedCost)
      ? `${itemName(selectedCost)} · ${selectedCost.number}`
      : selectedCost.number
    : "";
  const duration = fmtDuration(startTime, endTime);

  // The idle start-time chips follow the wall clock until they're edited.
  useEffect(() => {
    if (activeClock || startTouched) return;
    const id = setInterval(() => setStartAt(nowLocal()), 20000);
    return () => clearInterval(id);
  }, [activeClock, startTouched]);

  // The clock-out time follows the wall clock until it is edited.
  useEffect(() => {
    if (endTouched) return;
    const id = setInterval(() => setEndAt(nowLocal()), 20000);
    return () => clearInterval(id);
  }, [endTouched]);

  const elapsed = activeClock
    ? fmtElapsed(nowMs - new Date(activeClock.startedAt).getTime())
    : "0:00:00";

  // Today's total hours, shown at the top of the Time Clock tab: today's closed
  // entries (from the history route) plus the running entry's elapsed time.
  const [todayClosedMin, setTodayClosedMin] = useState(0);
  const activeEntryId = activeClock?.entryId ?? "";
  useEffect(() => {
    if (tab !== "clock") return;
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    let stale = false;
    fetch(`/api/employee-time/history?start=${today}&end=${today}${actingParam ? `&${actingParam}` : ""}`)
      .then((r) => r.json())
      .then((j) => {
        if (!stale && j.ok !== false) setTodayClosedMin(j.totalMinutes ?? 0);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
    // A clock-in or clock-out changes the entry id, so the total reloads then.
  }, [tab, actingParam, activeEntryId]);
  // Recent jobs for the one-tap chips: the last two weeks of this person's
  // entries, read from the same history route the hours total uses.
  const [recentJobIds, setRecentJobIds] = useState<string[]>([]);
  const [recentEntries, setRecentEntries] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    if (tab !== "clock") return;
    const p = (n: number) => String(n).padStart(2, "0");
    const ymd = (d: Date) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 14);
    let stale = false;
    fetch(`/api/employee-time/history?start=${ymd(start)}&end=${ymd(end)}${actingParam ? `&${actingParam}` : ""}`)
      .then((r) => r.json())
      .then((j) => {
        if (stale || j.ok === false) return;
        const list: HistoryEntry[] = Array.isArray(j.entries) ? j.entries : [];
        setRecentEntries(list);
        const sorted = [...list].sort((x, y) =>
          `${y.date} ${y.startTime}`.localeCompare(`${x.date} ${x.startTime}`),
        );
        const ids: string[] = [];
        for (const e of sorted) if (e.jobId && !ids.includes(e.jobId)) ids.push(e.jobId);
        setRecentJobIds(ids);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [tab, actingParam, activeEntryId]);

  /* ---- Log a range's default start ----
     After the latest stop already logged that day, so a day typed in entry by
     entry stacks end to end; 8:00 AM on a day with nothing yet. The live Clock
     in button is not this: it starts at the current time. */
  const knownEntries = useMemo(
    () => [...recentEntries, ...historyEntries, ...loggedHere],
    [recentEntries, historyEntries, loggedHere],
  );
  const manualDay = startTime.slice(0, 10);
  const manualAuto = nextManualStartTime(knownEntries, effectiveUserId, manualDay);

  /** Put the start at `day` `time` and move the stop with it, keeping the length. */
  function placeManualStart(day: string, time: string, clamp: boolean) {
    const ms = new Date(endTime).getTime() - new Date(startTime).getTime();
    const keep = Number.isFinite(ms) && ms > 0 ? Math.round(ms / 60000) : 0;
    setStartTime(`${day}T${time}`);
    setEndTime(clamp ? `${day}T${manualStopTime(time, keep)}` : endAfter(day, time, keep));
    setDurText(null);
  }

  // Entries that load after the form opened (or a switch of whose time it is)
  // move an untouched start to the new default.
  useEffect(() => {
    if (sheet !== "manual" || manualStartTyped || !manualDay) return;
    if (startTime.slice(11, 16) !== manualAuto) placeManualStart(manualDay, manualAuto, true);
    // placeManualStart reads the current start and stop; only these should re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, manualStartTyped, manualDay, manualAuto]);

  function openManual() {
    setErr("");
    const day = nowLocal().slice(0, 10);
    const at = `${day}T${nextManualStartTime(knownEntries, effectiveUserId, day)}`;
    setStartTime(at);
    setEndTime(at);
    setDurText(null);
    setManualStartTyped(false);
    openSheet("manual");
  }

  /** A new date: an untouched start moves to that day's default. */
  function changeManualDate(day: string) {
    if (manualStartTyped) placeManualStart(day, startTime.slice(11, 16), false);
    else placeManualStart(day, nextManualStartTime(knownEntries, effectiveUserId, day), true);
  }
  // Only jobs the clock offers, newest first, at most three.
  const recentJobs = useMemo(
    () =>
      recentJobIds
        .map((id) => jobs.find((j) => j.id === id))
        .filter((j): j is JobRef => !!j)
        .slice(0, 3),
    [recentJobIds, jobs],
  );
  const todayRunningMin =
    activeClock && nowMs ? Math.max(0, Math.floor((nowMs - new Date(activeClock.startedAt).getTime()) / 60000)) : 0;
  const todayTotalMin = todayClosedMin + todayRunningMin;


  // A clock RESUMED from JobTread (a new phone, the office desktop) leaves the
  // picker's job unset, so the running job's cost codes were never fetched — and
  // "switch cost code" would open an empty list. Adopt the running job.
  const runningJobId = activeClock?.jobId ?? "";
  useEffect(() => {
    if (!runningJobId) return;
    setJobId((cur) => cur || runningJobId);
  }, [runningJobId]);
  /** The switch list is only honest when the loaded codes belong to the running job. */
  const canSwitchCode = !!activeClock && jobId === runningJobId && costItems.length > 0;

  const bankedBreak = activeClock?.breakMinutes ?? 0;
  const onBreakSince = activeClock?.breakStartedAt ?? null;
  const runningBreakMs = onBreakSince ? Math.max(0, nowMs - new Date(onBreakSince).getTime()) : 0;


  // The start and stop times the clock-out will send, and how long that makes
  // the shift. An untouched start stays exactly as the clock-in recorded it
  // (seconds included); a touched one is used as typed, to the minute.
  const clockOutStart = activeClock
    ? outStartTouched
      ? `${outStartAt}:00`
      : activeClock.startedAt
    : "";
  const clockOutEnd = endTouched ? `${endAt}:00` : "";
  const clockOutDuration = activeClock
    ? fmtDuration(clockOutStart, clockOutEnd || nowLocalSeconds())
    : "";

  /** Open the Clock out sheet: the docked Clock out pill, and the field Home's
      Clock out button (?clock=out, below). */
  function openClockOut() {
    // Always open on "now"; an earlier stop is a deliberate edit.
    setEndAt(nowLocal());
    setEndTouched(false);
    // The start opens on the clock's own time — correcting it is the
    // deliberate edit here.
    setOutStartAt((activeClock?.startedAt || nowLocal()).slice(0, 16));
    setOutStartTouched(false);
    setErr("");
    openSheet("out");
  }

  // The field Home's Clock out button lands here with ?clock=out: once the
  // fresh JobTread read has answered, open the Clock out sheet over the clock.
  // A clock that turned out not to be running (or on a break) just shows the
  // clock screen, whose button then says what to do.
  const clockLinkHandled = useRef(false);
  useEffect(() => {
    if (clockLinkHandled.current || checkingClock || resolving) return;
    clockLinkHandled.current = true;
    if (new URLSearchParams(window.location.search).get("clock") !== "out") return;
    setUrlParam("clock", "");
    if (activeClock && !activeClock.breakStartedAt) openClockOut();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkingClock, resolving]);

  const {
    startBreak,
    endBreak,
    addPhotos,
    removePhoto,
    clockIn,
    confirmClockOut,
    cancelClockIn,
    switchCostCode,
    submit,
    logAnother,
  } = useClockActions({
    me,
    acting,
    actingBody,
    effectiveUserId,
    effectiveName,
    busy,
    setBusy,
    setErr,
    activeClock,
    setActiveClock,
    closedHereRef,
    setClockNote,
    setClockUnknown,
    seedNoteFromJobTread,
    onBreakSince,
    bankedBreak,
    note,
    setNote,
    photos,
    setPhotos,
    jobId,
    setJobId,
    jobLabelText,
    costItemId,
    selectedCost,
    payType,
    payTypeFor,
    wantedRef,
    startAt,
    setStartAt,
    startTouched,
    setStartTouched,
    endAt,
    setEndAt,
    endTouched,
    setEndTouched,
    setOutStartAt,
    outStartTouched,
    setOutStartTouched,
    clockOutStart,
    startTime,
    endTime,
    setLoggedHere,
    manualKeyRef,
    setDone,
    setSheet,
    openSheet,
    closeSheet,
  });

  const editor = useEntryEditor({
    jobs,
    actingBody,
    effectiveUserId,
    effectiveName,
    payTypeFor,
    loadHistory,
    openSheet,
    setSheet,
    setReturnSheet,
  });

  // ---------------------------------------------------------------- DONE ------
  if (done) return <DoneScreen {...{ done, linkTitle, effectiveName, logAnother }} />;


  const needsUserPick = !!me && !me.jtUserId;
  const running = !!activeClock;
  // The week time card replaces the clock on this tab (desktop, own time, linked).
  const showCard = tab === "clock" && clockView === "card" && desktop && !acting && !!me?.jtUserId;

  return (
    <main className={`w-full ${tab === "compare" || showCard ? "max-w-7xl" : "max-w-2xl lg:max-w-6xl"} px-4 pad:px-7 pb-28 pt-4`}>
      {/* A bare <h1>: no peak mark on this page, and a description only
          while an admin is acting as someone else. */}
      {/* On a phone the header bar already says "Time", so the heading hides
          there unless an admin is acting as someone else (owner, 2026-11-15). */}
      <PageHeader
        className={acting ? "" : "max-pad:hidden"}
        titleSlot={<h1 className="text-xl font-bold tracking-tight">{linkTitle}</h1>}
        description={
          acting
            ? "You are viewing another employee's time. Everything you save is saved as them."
            : undefined
        }
      />

      {/* ADMIN + OFFICE: open the page as somebody else. The whole screen
          follows — their running clock, their timesheet, and any edit saved
          from it. Re-decided server-side on every request, so hiding
          this control is the courtesy, not the gate. */}
      {/* Phone: the link hides (owner, 2026-11-10); the banner stays, so a
          person acting as someone else can still get back. */}
      {canActAs && (acting || tab !== "compare") && (
        <div className={`mb-3 ${acting ? "" : "max-pad:hidden"}`}>
          {acting ? (
            <Banner tone="warning" className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Viewing <strong>{effectiveName || "another employee"}</strong>. Anything you log or
                edit is filed as them, and recorded as you.
              </span>
              <button
                type="button"
                className="shrink-0 font-semibold underline underline-offset-2"
                onClick={() => {
                  setActingAsId("");
                  setActingName("");
                }}
              >
                Back to my time
              </button>
            </Banner>
          ) : (
            <button
              type="button"
              className="text-xs font-medium text-accent underline-offset-2 hover:underline"
              onClick={() => openSheet("acting")}
            >
              View another employee&apos;s time →
            </button>
          )}
        </div>
      )}

      {/* Desktop: the view switch stays compact, with who + PTO beside it. */}
      <div className="lg:mb-3 lg:flex lg:items-center lg:justify-between lg:gap-4">
      {/* Time clock | Timesheets — the app's two halves, one tap apart. */}
      <Segmented
        label="Time view"
        size="md"
        fill
        className="mb-3 lg:mb-0 lg:max-w-md"
        value={tab}
        onChange={setTab}
        options={[
          { value: "clock" as const, label: "Time clock" },
          { value: "sheets" as const, label: "Timesheets" },
          ...(canCompare ? [{ value: "compare" as const, label: "Split View" }] : []),
        ]}
      />

      {/* Who + PTO/sick, on one thin line so the clock screen stays clean.
          Hidden on a phone (owner, 2026-11-10); Time Off is in the ☰ menu. */}
      {tab !== "compare" && (
      <div className="mb-3 flex max-pad:hidden flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-neutral-500 lg:mb-0 lg:min-w-0 lg:flex-1 lg:justify-end">
        <span className="truncate">
          {effectiveName ? (
            <>
              <span className="font-semibold text-neutral-700 dark:text-neutral-200">{effectiveName}</span>
              {/* The balances belong to whoever is signed in, so they are not
                  shown beside another employee's name — they would read as
                  that person's. */}
              {!acting &&
                leaveBal.length > 0 &&
                (["sick", "pto"] as const).map((t) => {
                  const b = leaveBal.find((x) => x.leaveType === t);
                  return b ? (
                    <span key={t} className="ml-3 tabular-nums">
                      {t === "sick" ? "Sick" : "PTO"} {fmtHM(b.balance)}
                    </span>
                  ) : null;
                })}
            </>
          ) : (
            "Time off"
          )}
        </span>
        <Link href="/time-off" className="shrink-0 font-semibold text-accent hover:underline dark:text-accent-soft">
          Time off →
        </Link>
      </div>
      )}
      </div>

      {err && (
        <Banner tone="error" className="mb-3">
          {err}
        </Banner>
      )}

      {/* We couldn't match the login to a JobTread user — one tap fixes it.
          Once picked, the choice is locked: a field login must not be able to
          reopen this and re-file time as a different employee. Only an admin or
          the office (who have the separate, gated "acting as" control) can
          still change it here. Re-linking otherwise requires the Employees page. */}
      {needsUserPick &&
        (effectiveUser && !canActAs ? (
          <Notice className="mb-3">Logging as {effectiveUser.name}.</Notice>
        ) : (
          <Notice
            className="mb-3"
            action={{ label: effectiveUser ? "Change" : "Pick", onClick: () => openSheet("user") }}
          >
            {effectiveUser ? `Logging as ${effectiveUser.name}.` : "Pick who you are in JobTread."}
          </Notice>
        ))}

      {/* Desktop: the clock, or the week time card. Your own time only — the
          card's writes are the own-entry ones, so it hides while acting. */}
      {tab === "clock" && desktop && !acting && !!me?.jtUserId && (
        <Segmented
          label="Time Clock view"
          value={clockView}
          onChange={(v) => {
            setClockView(v);
            try {
              localStorage.setItem(LS_CLOCK_VIEW, v);
            } catch {}
          }}
          options={[
            { value: "clock", label: "Clock" },
            { value: "card", label: "Time card" },
          ]}
          className="mb-3"
        />
      )}
      {showCard && (
        <TimeCard
          myId={me?.jtUserId ?? ""}
          myName={effectiveName}
          jobs={jobs}
          payTypes={payTypes.map((p) => p.name)}
          payRules={initialPayRules}
          codeDefaults={initialCodeDefaults}
        />
      )}

      {/* ========================================================= TIME CLOCK */}
      {tab === "clock" && !showCard && (
        <ClockPanel
          {...{ todayTotalMin, clockNote, clockUnknown, activeClock, running, onBreakSince, runningBreakMs }}
          {...{ elapsed, bankedBreak, acting, canSwitchCode, openSheet, note, startAt, setStartAt }}
          {...{ setStartTouched, jobLabelText, selectedJob, jobId, setJobId, recentJobs, costLabelText }}
          {...{ loadingCosts, costItems, busy, resolving, checkingClock, setErr, cancelClockIn, startBreak }}
          {...{ endBreak, openClockOut, clockIn, openManual }}
        />
      )}


      {/* ========================================================= TIMESHEETS */}
      {tab === "compare" && canCompare && calendarBeta && (
        <WeekCalendar
          users={jtUsers}
          appUserIds={appUserIds}
          myId={me?.jtUserId ?? ""}
          jobs={compareJobs}
          orgTypes={orgTypes}
          payRules={initialPayRules}
          codeDefaults={initialCodeDefaults}
          onExit={() => setCalendarBeta(false)}
        />
      )}
      {tab === "compare" && canCompare && !calendarBeta && (
        <div className="space-y-3">
          <div className="hidden justify-end pad:flex">
            <Button variant="secondary" size="xs" onClick={() => setCalendarBeta(true)}>
              Try Beta calendar mode
            </Button>
          </div>
          <WeekCompare
            users={jtUsers}
            appUserIds={appUserIds}
            myId={me?.jtUserId ?? ""}
            jobs={compareJobs}
            orgTypes={orgTypes}
            payRules={initialPayRules}
            codeDefaults={initialCodeDefaults}
            onBeta={() => setCalendarBeta(true)}
          />
        </div>
      )}

      {tab === "sheets" && (
        <TimesheetsPanel {...history} canCompare={canCompare} openManual={openManual} openEdit={editor.openEdit} />
      )}


      {/* ============================================================= SHEETS */}

      {/* ADMIN: whose time to view. Separate from the sheet below on purpose —
          that one asks who YOU are, this one asks who you are looking at, and
          conflating them is how an admin would accidentally re-label themselves. */}
      {canActAs && (
        <Sheet open={sheet === "acting"} title="Whose time?" onClose={closeSheet}>
          <p className="pb-2 text-xs text-neutral-500">
            Admin and office only. What you save is filed as that employee and recorded as you.
          </p>
          <ul className="pb-2">
            <OptionRow
              selected={!actingAsId}
              label="My own time"
              onClick={() => {
                setActingAsId("");
                setActingName("");
                closeSheet();
              }}
            />
            {jtUsers
              .filter((u) => u.id !== (me?.jtUserId ?? ""))
              .map((u) => (
                <OptionRow
                  key={u.id}
                  selected={u.id === actingAsId}
                  label={(u.isInternal ? "★ " : "") + u.name}
                  onClick={() => {
                    setActingAsId(u.id);
                    setActingName(u.name);
                    closeSheet();
                  }}
                />
              ))}
          </ul>
        </Sheet>
      )}

      {/* Who you are in JobTread. */}
      <Sheet open={sheet === "user"} title="Who are you in JobTread?" onClose={closeSheet}>
        <p className="pb-2 text-xs text-neutral-500">
          Pick yourself once — it&apos;s remembered on this device. (An admin can link you on the
          Employees page to skip this.)
        </p>
        <ul className="pb-2">
          {jtUsers.map((u) => (
            <OptionRow
              key={u.id}
              selected={u.id === effectiveUserId}
              label={(u.isInternal ? "★ " : "") + u.name}
              onClick={() => pickUser(u.id)}
            />
          ))}
        </ul>
      </Sheet>

      {/* Job. */}
      <JobSheet
        open={sheet === "job"}
        jobs={jobs}
        selectedId={jobId}
        onPick={(j) => {
          setJobId(j.id);
          closeSheet();
        }}
        onClose={closeSheet}
      />

      {/* Cost code. */}
      <CostSheet
        open={sheet === "cost"}
        items={costItems}
        selectedId={costItemId}
        onPick={(c) => {
          setCostItemId(c.id);
          closeSheet();
        }}
        onClose={closeSheet}
      />

      {/* Switch cost code without clocking out — splits the running entry. */}
      <CostSheet
        open={sheet === "switch"}
        items={costItems}
        selectedId={activeClock?.costItemId ?? ""}
        onPick={(c) => switchCostCode(c)}
        onClose={closeSheet}
      />

      {/* The blue Switch button — note, then the next job and item. */}
      {activeClock && (
        <SwitchSheet
          open={sheet === "jobswitch"}
          jobs={jobs}
          current={activeClock}
          note={note}
          onNote={setNote}
          onNoteBlur={flushNoteSave}
          defaultCode={(jid) => codeDefaultRef.current(jid)}
          busy={busy}
          err={err}
          onSwitch={(c, to) => switchCostCode(c, to)}
          onClose={closeSheet}
        />
      )}


      {/* Note (written before clocking in, or while on the clock). */}
      <Sheet
        open={sheet === "note"}
        title="Note"
        onClose={closeSheet}
        footer={
          <button
            type="button"
            onClick={closeSheet}
            className="w-full rounded-pill bg-accent px-4 py-3.5 text-base font-bold text-accent-fg transition hover:bg-accent-hover"
          >
            Save note
          </button>
        }
      >
        <Textarea
          autoFocus
          rows={4}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={flushNoteSave}
          placeholder="What did you work on?"
        />
        <p className="mt-2 text-xs text-neutral-500">JobTread requires a note on every time entry.</p>
      </Sheet>

      {/* Clock out — the note is required, photos are optional. */}
      <ClockOutSheet
        {...{ sheet, closeSheet, confirmClockOut, busy, err, clockOutDuration, elapsed, activeClock }}
        {...{ outStartAt, setOutStartAt, outStartTouched, setOutStartTouched, endAt, setEndAt, setEndTouched }}
        {...{ note, setNote, photos, addPhotos, removePhoto }}
      />

      {/* Log a range — time already worked, entered in one shot. */}
      <LogRangeSheet
        {...{ sheet, setSheet, setReturnSheet, openSheet, submit, busy, err, jobLabelText, selectedJob }}
        {...{ jobId, setJobId, costLabelText, loadingCosts, costItems, startTime, setStartTime }}
        {...{ changeManualDate, setManualStartTyped, endTime, setEndTime, durText, setDurText, duration }}
        {...{ note, setNote, photos, addPhotos, removePhoto }}
      />

      <EditEntrySheets {...editor} sheet={sheet} jobs={jobs} openSheet={openSheet} closeSheet={closeSheet} />
    </main>
  );
}
