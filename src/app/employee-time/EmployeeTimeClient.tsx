"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

import { jobAddress, jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import { JtLink } from "@/components/JtLink";
import { WeekCalendar } from "./WeekCalendar";
import { WeekCompare } from "./WeekCompare";
import { TimeCard } from "./TimeCard";
import { TimeEntriesEmailButton } from "./TimeEntriesEmailButton";
import {
  defaultCostCode,
  defaultPayType,
  itemName,
  matchPayType,
  type CostCodeDefault,
  type PayTypeRule,
} from "@/lib/payTypeMatch";
import { jtTimeUrl } from "@/lib/jtLinks";
import { setUrlParam } from "@/lib/urlParam";
import { fmtHM } from "@/lib/leaveFormat";
import { endAfter, parseHours, splitForBreak } from "./weekGrid";
import { manualStopTime, nextManualStartTime, type ManualStartEntry } from "@/lib/manualStart";
import { fmtMiles, useNearestJobs } from "@/lib/nearestJob";
import {
  LS_CLOCK,
  NOTE_TTL_MS,
  announceClock,
  announceNote,
  clearSavedNote,
  onClockChange,
  onNoteChange,
  readSavedNote,
  recentlyClosed,
  saveNote,
  showTimeBug,
} from "@/lib/timeClockShared";
import {
  dropNoteSave,
  flushNoteSave,
  markNoteSynced,
  mergeRemoteNote,
  queueNoteSave,
  syncedNoteFor,
} from "@/lib/clockNoteSync";
import {
  Banner,
  Button,
  Card,
  Chip,
  ChipScroller,
  EmptyState,
  FilterChip,
  IconButton,
  Input,
  Label,
  Loading,
  Notice,
  PageHeader,
  Select,
  Segmented,
  Textarea,
} from "@/components/ui";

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

interface Me {
  name: string;
  email: string;
  jtUserId: string;
  jtUserName: string;
}
interface PayType {
  name: string;
  hourlyRate?: number;
}
interface UserRef {
  id: string;
  name: string;
  isInternal: boolean;
  types?: PayType[];
}
interface CostItem {
  id: string;
  number: string;
  /** The cost CODE's name — identical across every line under that code. */
  name: string;
  /** This LINE's own name ("Wood Decking - Labor"). The only thing that tells
   *  two lines under one code apart, which is why it is shown. */
  detail?: string;
  /** Labor / Materials / Subcontractor / Other. */
  costType?: string;
}
interface Photo {
  base64: string; // data URL
  mimeType: string;
  name: string;
}
interface SubmitResult {
  ok?: boolean;
  error?: string;
  /** The server took the entry and is finishing it in the background — see the
   *  "detached" note in api/employee-time/route.ts. The push outcome is no
   *  longer known in this same second, and deliberately so. */
  accepted?: boolean;
  previewed?: boolean;
  wrote?: boolean;
  jtStatus?: string;
  jtError?: string;
  entryId?: string;
  photoCount?: number;
}
interface ActiveClock {
  entryId: string;
  logKey: string; // idempotency key for the clock-out log — reused on every retry
  previewed: boolean;
  jtStatus: string;
  startedAt: string; // local "YYYY-MM-DDTHH:MM" sent at clock-in
  jobId: string;
  jobLabel: string;
  costItemId: string;
  costCode: string;
  costItemName: string;
  payType: string;
  employee: string;
  resumed?: boolean; // rebuilt from JobTread, not from this device's clock-in
  /** Minutes already banked on break during THIS entry. */
  breakMinutes?: number;
  /** When the break running right now started ("YYYY-MM-DDTHH:MM:SS"), else null. */
  breakStartedAt?: string | null;
}
// GET /api/employee-time/clock — the running clock as JobTread has it.
interface OpenEntry {
  entryId: string;
  startedAt: string; // org-local wall clock
  jobId: string;
  jobLabel: string;
  costItemId: string;
  costCode: string;
  costItemName: string;
  payType: string;
  employee: string;
  notes?: string; // the JobTread description, when one was typed there
}
interface DoneSummary {
  jobLabel: string;
  costLabel: string;
  payType: string;
  startTime: string;
  endTime: string;
  note: string;
}
interface HistoryEntry {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  minutes: number;
  jobId: string;
  jobName: string;
  customer: string;
  costItemId: string;
  costCode: string;
  costItemName: string;
  payType: string;
  notes: string;
  approved: boolean;
  open: boolean;
  jtUrl: string;
}
/** The bottom sheets this page can show; null = none open. */
type SheetId =
  | "job"
  | "cost"
  | "note"
  | "out"
  | "manual"
  | "user"
  // Admin: whose time this screen is showing. Distinct from "user", which asks
  // who YOU are — see the two sheets at the bottom of this file.
  | "acting"
  | "edit"
  | "editjob"
  | "editcost"
  // Change cost code without clocking out — splits the running entry.
  | "switch"
  // The blue Switch button: note, then the next job and item.
  | "jobswitch"
  | null;

/** One day of the timesheet: its entries, its total, and its approval state. */
interface DayGroup {
  date: string;
  entries: HistoryEntry[];
  minutes: number;
  approved: boolean;
  anyOpen: boolean;
}

const MAX_PHOTOS = 8;
const LS_JT_USER = "employeeTime.jtUser."; // + email → remembered JobTread user id
const LS_LAST_PICK = "employeeTime.lastPick."; // + email → last job/cost/pay used
const LS_CLOCK_VIEW = "employeeTime.clockView"; // "card" = the desktop time card

/** The entry id of this device's clock record, without parsing the rest of it. */
function readClockEntryId(): string {
  try {
    const raw = localStorage.getItem(LS_CLOCK);
    if (!raw) return "";
    const c = JSON.parse(raw) as Partial<ActiveClock>;
    return c?.entryId ?? "";
  } catch {
    return "";
  }
}

// The last job, cost code and pay type this person logged ON THIS DEVICE. It is
// the first default; JobTread's own last entry (the `lastUsed` prop) is the
// fallback that follows a person to a new phone.
function readLastPick(email: string | undefined): LastUsed | null {
  if (!email) return null;
  try {
    const raw = localStorage.getItem(LS_LAST_PICK + email);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<LastUsed>;
    return p?.jobId
      ? {
          jobId: p.jobId,
          costItemId: p.costItemId ?? "",
          costCode: p.costCode ?? "",
          payType: p.payType ?? "",
        }
      : null;
  } catch {
    return null;
  }
}

function saveLastPick(email: string | undefined, pick: LastUsed) {
  if (!email || !pick.jobId) return;
  try {
    localStorage.setItem(LS_LAST_PICK + email, JSON.stringify(pick));
  } catch {}
}

// A fresh idempotency key for one logical time entry. The same key rides every
// retry of that entry (bad service drops the response, not the server's work),
// so the backend reconciles a retry to the same row instead of duplicating it.
const newLogKey = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? `te-${crypto.randomUUID()}`
    : `te-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** The job/cost/pay a person used last, read off their newest JobTread entry. */
interface LastUsed {
  jobId: string;
  costItemId: string;
  costCode: string;
  payType: string;
}

// JobTread's open entry → the page's clock record. `resumed` marks a clock this
// device never started (a new phone, or the office computer). The log key is
// DERIVED FROM THE ENTRY ID, not random, so two devices clocking out of the
// same entry write ONE Time Entries row.
function clockFromOpenEntry(e: OpenEntry, resumed: boolean): ActiveClock {
  return {
    entryId: e.entryId,
    logKey: `te-jt-${e.entryId}`,
    previewed: false, // it exists in JobTread by definition
    jtStatus: "pushed",
    startedAt: e.startedAt,
    jobId: e.jobId,
    jobLabel: e.jobLabel,
    costItemId: e.costItemId,
    costCode: e.costCode,
    costItemName: e.costItemName,
    payType: e.payType,
    employee: e.employee,
    resumed,
  };
}

// Mirror the running clock to this device. Not the source of truth (JobTread is
// — see the resume effect), but it keeps the clock alive offline and holds the
// one thing JobTread never sees: the log's idempotency key.
function saveClock(c: ActiveClock) {
  try {
    localStorage.setItem(LS_CLOCK, JSON.stringify(c));
  } catch {}
}

// Current local time as the "YYYY-MM-DDTHH:MM" an <input type="datetime-local">
// wants — today + now, by default. Also used for clock-in/out timestamps: a
// bare date-time string like this parses as LOCAL time in the browser (per the
// ECMA-262 Date spec — only date-ONLY strings parse as UTC), so start/end
// arithmetic below is safe without any timezone conversion.
function nowLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Same, but to the SECOND — used for clock in/out. JobTread rejects an entry
// whose end isn't strictly after its start ("The end time must be after the
// start time"), so minute precision would 400 on any clock-in/out inside the
// same minute. Seconds keep short sessions valid and record real duration.
function nowLocalSeconds(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${nowLocal()}:${p(d.getSeconds())}`;
}

// "YYYY-MM-DD" → the local Date at noon: midday, so a DST shift can never pull
// the date back over a day boundary when it's only being used for its label.
function ymdToDate(ymd: string): Date | null {
  const m = (ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
}

// "13:23" → "1:23 pm" — the timesheet/chip time format the crew reads.
function fmt12h(hhmm: string): string {
  const m = (hhmm || "").match(/^(\d{2}):(\d{2})/);
  if (!m) return hhmm || "";
  const h = Number(m[1]);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

// The date chip's face: Today / Yesterday / "Aug 12" for anything older.
function dayChipLabel(ymd: string): string {
  const d = ymdToDate(ymd);
  if (!d) return ymd;
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
  if (diff === 0) return "Today";
  if (diff === -1) return "Yesterday";
  if (diff === 1) return "Tomorrow";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// "2026-07-03" → "Fri, Jul 03" — the timesheet day heading.
function dayHeading(ymd: string): string {
  const d = ymdToDate(ymd);
  return d
    ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "2-digit" })
    : ymd;
}

// Trim a "…THH:MM[:SS]" stamp to a friendly "MM/DD/YYYY h:mm am" for display.
function displayStamp(s: string): string {
  const m = (s || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]} ${fmt12h(`${m[4]}:${m[5]}`)}` : (s || "").slice(0, 16).replace("T", " ");
}

function fmtMinutes(min: number): string {
  if (!Number.isFinite(min) || min < 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function fmtDuration(startLocal: string, endLocal: string): string {
  const s = new Date(startLocal).getTime();
  const e = new Date(endLocal).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return "";
  return fmtMinutes(Math.round((e - s) / 60000));
}

// The Duration field's face: the Start-to-Stop length as H:MM, or "".
function durationField(startLocal: string, endLocal: string): string {
  const s = new Date(startLocal).getTime();
  const e = new Date(endLocal).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return "";
  const min = Math.round((e - s) / 60000);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

// The running clock's face — H:MM:SS, counting seconds so it visibly moves.
function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// Today's YYYY-MM (for the pay-period month picker default).
function defaultMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
// Which half of the month today falls in.
function defaultHalf(): "a" | "b" {
  return new Date().getDate() <= 15 ? "a" : "b";
}
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}
// "2026-07" + half → the inclusive YYYY-MM-DD range for that bi-monthly period.
function periodBounds(month: string, half: "a" | "b"): { start: string; end: string } {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) return { start: "", end: "" };
  if (half === "a") return { start: `${m[1]}-${m[2]}-01`, end: `${m[1]}-${m[2]}-15` };
  const last = String(daysInMonth(Number(m[1]), Number(m[2]))).padStart(2, "0");
  return { start: `${m[1]}-${m[2]}-16`, end: `${m[1]}-${m[2]}-${last}` };
}
// "2026-07" ± n months, staying a valid "YYYY-MM".
function shiftMonth(month: string, delta: number): string {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) return month;
  const d = new Date(Number(m[1]), Number(m[2]) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(month: string): string {
  const d = ymdToDate(`${month}-01`);
  return d ? d.toLocaleDateString("en-US", { month: "long", year: "numeric" }) : month;
}

// The months the timesheet's month picker offers: this month back through two
// years, newest first. The arrows can step outside that window, so the month in
// hand is always in the list — a select cannot show a value it has no option for.
const MONTH_CHOICE_COUNT = 24;
function monthChoices(selected: string): string[] {
  const now = defaultMonth();
  const list: string[] = [];
  for (let i = 0; i < MONTH_CHOICE_COUNT; i++) list.push(shiftMonth(now, -i));
  if (selected && !list.includes(selected)) {
    list.push(selected);
    list.sort().reverse();
  }
  return list;
}

// Downscale a picked image to a JPEG data URL (max 1600px, quality 0.85) so a
// handful of phone photos stay a reasonable payload.
function downscale(file: File): Promise<Photo> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const max = 1600;
      let { width, height } = img;
      if (width > max || height > max) {
        const scale = Math.min(max / width, max / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Couldn't process the image."));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve({
        base64: canvas.toDataURL("image/jpeg", 0.85),
        mimeType: "image/jpeg",
        name: (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg",
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That file isn't a readable image."));
    };
    img.src = url;
  });
}

/**
 * Header title plus the one fact a crew member cannot work out for themselves:
 * is this sign-in attached to a JobTread user?
 *
 * Unattached, the page still works — you can pick a name and log time — but the
 * app had to be TOLD who you are every time, and the timesheet reads back from
 * whatever was picked. The old "Beta" tag sat here saying nothing that changed
 * from one person to the next; this says something different per person, which
 * is what the space is worth.
 *
 * Three states, because "we don't know yet" is not "no": the cold path resolves
 * the link in the background (see the identityResolved effect), so the chip
 * says Checking until that answers.
 */
function employeeTimeTitle(state: "checking" | "linked" | "unlinked", who: string) {
  return (
    <span className="flex items-center gap-3">
      Time
      {state === "checking" ? (
        <Chip tone="neutral" title="Looking up your JobTread account…">
          Checking
        </Chip>
      ) : state === "linked" ? (
        <Chip
          tone="success"
          title={who ? `Signed in as ${who} in JobTread` : "This sign-in is attached to JobTread"}
        >
          ✓ JobTread
        </Chip>
      ) : (
        <Chip
          tone="warning"
          title="Your sign-in is not attached to a JobTread user — pick your name below, and ask the office to link the account."
        >
          Not linked
        </Chip>
      )}
    </span>
  );
}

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
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);

  // Which bottom sheet is open, if any — and which one to fall back to when it
  // closes. A picker opened from inside "Log a range" replaces that sheet, so
  // it has to hand the screen back rather than dumping you on the page.
  const [sheet, setSheet] = useState<SheetId>(null);
  const [returnSheet, setReturnSheet] = useState<SheetId>(null);

  // Clock in/out. The server shell already asked JobTread, so a running clock is
  // on screen in the first paint — there is no "checking…" gate to sit through.
  const [activeClock, setActiveClock] = useState<ActiveClock | null>(
    initialOpenEntry ? clockFromOpenEntry(initialOpenEntry, false) : null,
  );
  const [nowMs, setNowMs] = useState(0);
  const [clockNote, setClockNote] = useState("");
  // True only while the COLD path is still asking who you are. The clock button
  // stays off until it answers, so a mis-tap cannot start a second entry.
  const [resolving, setResolving] = useState(!identityResolved);
  // True until this page has asked JobTread for the running clock ITSELF. The
  // shell's answer may be hours old (see the mount effect), so the clock button
  // waits for a fresh one — a single JobTread read.
  const [checkingClock, setCheckingClock] = useState(true);
  // The last check of JobTread for a running clock failed. Clock in is still
  // safe — the server checks again and refuses a second clock — but the screen
  // cannot say whether you are on the clock, so it says that instead.
  const [clockUnknown, setClockUnknown] = useState(false);
  // Entries this page clocked out. The clock-out finishes on the server a few
  // seconds later, so JobTread can still show one running; these are never
  // picked back up, and the clock-in guard lets JobTread close them.
  const closedHereRef = useRef<Set<string>>(new Set());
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

  // Timesheets.
  const [historyMonth, setHistoryMonth] = useState(defaultMonth());
  const [historyHalf, setHistoryHalf] = useState<"a" | "b">(defaultHalf());
  const [openOnly, setOpenOnly] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [historyTotalMin, setHistoryTotalMin] = useState(0);
  const [historyOpenCount, setHistoryOpenCount] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyErr, setHistoryErr] = useState("");

  const [done, setDone] = useState<{ result: SubmitResult; summary: DoneSummary } | null>(null);

  // --- Editing an existing timesheet entry -----------------------------------
  // Tapping a (closed) row in the Timesheets tab opens the same editor the rest
  // of the page uses — job / cost code / start / stop / note — pre-filled with
  // that entry, and saves an updateTimeEntry in place. Its own state, kept apart
  // from the clock/Log-a-range fields so opening an edit never disturbs a clock
  // that's mid-setup on the other tab.
  const [editEntry, setEditEntry] = useState<HistoryEntry | null>(null);
  const [editJobId, setEditJobId] = useState("");
  const [editCostItems, setEditCostItems] = useState<CostItem[]>([]);
  const [editLoadingCosts, setEditLoadingCosts] = useState(false);
  const [editCostItemId, setEditCostItemId] = useState("");
  const [editStart, setEditStart] = useState(""); // "YYYY-MM-DDTHH:MM"
  const [editEnd, setEditEnd] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  // Insert break: when it starts ("HH:MM") and how many minutes it lasts.
  const [breakAt, setBreakAt] = useState("");
  const [breakMin, setBreakMin] = useState("30");
  const breakKeyRef = useRef(""); // one create key per break, so a retry never adds a second piece
  const [editErr, setEditErr] = useState("");
  const [editMsg, setEditMsg] = useState(""); // e.g. the writes-off preview notice
  // The cost code the entry already sits on is re-selected once the picked job's
  // cost items land — but only on the entry's original job, and only while the
  // user hasn't changed the pick themselves.
  const editWantCostRef = useRef<{ jobId: string; costItemId: string } | null>(null);

  /* JobTread's answer, read JUST NOW, applied to the clock on screen. JobTread
     wins: a clock it holds is shown, and a clock it has closed is cleared. Only
     a clock JobTread could have seen is ever cleared — one on break or a preview
     clock carries no entry id — and never one this page just clocked out, whose
     update can still be on its way. Used on load and when the page comes back
     to the foreground; never fed the server shell's answer, which can be old. */
  const activeClockRef = useRef(activeClock);
  activeClockRef.current = activeClock;
  const busyRef = useRef(false);
  busyRef.current = busy || resolving || checkingClock;
  const actingRef = useRef(acting);
  actingRef.current = acting;
  /* A note JobTread holds (typed on another device, or on JobTread itself)
     fills an EMPTY note box. The clock-out writes the box over the entry's
     notes, so an empty box would make the crew member retype it. Used for the
     server shell's answer, which can be hours old, and for someone else's
     clock while acting — neither is merged or saved back. */
  function seedNoteFromJobTread(e: OpenEntry | null) {
    const jt = e?.notes ?? "";
    if (!jt.trim()) return;
    setNote((prev) => (prev.trim() ? prev : jt));
  }

  /* JobTread's note for YOUR running clock, read just now, merged into the box
     (lib/clockNoteSync): a note typed on another device comes in, and nothing
     typed here is lost. A merge that differs from JobTread is saved back. */
  const noteRef = useRef(note);
  noteRef.current = note;
  function takeRemoteNote(e: OpenEntry) {
    const remote = e.notes ?? "";
    const merged = mergeRemoteNote(noteRef.current, syncedNoteFor(e.entryId), remote);
    markNoteSynced(e.entryId, remote);
    if (merged !== noteRef.current) {
      noteRef.current = merged;
      setNote(merged);
    }
    queueNoteSave(e.entryId, merged);
  }

  function applyFreshClock(fresh: OpenEntry | null, linked: boolean) {
    // Your own clock only: an admin who opened someone else meanwhile is
    // looking at THEIR clock, which the acting effect reads.
    if (actingRef.current) return;
    const cur = activeClockRef.current;
    const remote = fresh && !closedHereRef.current.has(fresh.entryId) ? fresh : null;
    if (remote) {
      if (cur?.entryId === remote.entryId) {
        // Same clock. Keep what only this device knows (the log key, a banked
        // break) and take JobTread's copy of the rest — it carries office edits.
        const merged: ActiveClock = {
          ...cur,
          startedAt: remote.startedAt || cur.startedAt,
          jobId: remote.jobId || cur.jobId,
          jobLabel: remote.jobLabel || cur.jobLabel,
          costItemId: remote.costItemId || cur.costItemId,
          costCode: remote.costCode || cur.costCode,
          costItemName: remote.costItemName || cur.costItemName,
          payType: remote.payType || cur.payType,
        };
        setActiveClock(merged);
        saveClock(merged);
        takeRemoteNote(remote);
        return;
      }
      const resumed = clockFromOpenEntry(remote, true);
      setActiveClock(resumed);
      saveClock(resumed);
      takeRemoteNote(remote);
      setClockNote("Picked up from JobTread — you were already clocked in.");
      return;
    }
    if (cur?.entryId && linked && !fresh) {
      try {
        localStorage.removeItem(LS_CLOCK);
      } catch {}
      // The note belonged to that closed clock, so it goes with it.
      const saved = readSavedNote();
      if (saved && saved.entryId === cur.entryId) {
        clearSavedNote();
        setNote("");
      }
      setActiveClock(null);
      setClockNote("That clock-in is already closed in JobTread — starting fresh.");
    }
  }

  // --- Mount: reconcile the local clock, then fill any gap the shell left. ---
  //
  // The server shell already carries the identity, the reference data, the jobs
  // and JobTread's answer on the running clock, so there is nothing to wait for
  // in the normal case. This effect does three things:
  //   1. merges the phone's own record of the clock with JobTread's,
  //   2. runs the COLD path when the shell could not resolve who you are,
  //   3. loads the leave balances (a separate, slower system — never blocking).
  useEffect(() => {
    // Clocked out a moment ago on the time bug: JobTread may still show it.
    for (const id of recentlyClosed()) closedHereRef.current.add(id);
    // The phone's mirror. It is the only record when writes are off or the
    // network is down, and it holds the log's idempotency key.
    let local: ActiveClock | null = null;
    try {
      const raw = localStorage.getItem(LS_CLOCK);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && c.startedAt && c.jobId && c.costItemId) {
          if (!c.logKey) c.logKey = newLogKey(); // clock-in from before this key existed
          local = c as ActiveClock;
        }
      }
    } catch {}

    // JobTread is the source of truth for "am I on the clock" — an OPEN entry
    // (no endedAt) IS the running clock — so a clock resumes on ANY device.
    // Deliberately does NOT touch jobId/costItemId/payType: the clocked-in
    // context is rendered read-only from the resolved record itself.
    //
    // This paints from the SHELL's answer, and it may resume a clock but never
    // clear one. Next.js replays a page it already fetched when you go Back to
    // it, props and all, so that answer can be hours old. On 2026-10-05 a copy
    // rendered at 7:57, just before a crew member clocked in, came back at 12:31
    // and again at 12:39 still saying "no clock running". This page believed it:
    // it wiped the phone's record of the running clock, said the clock-in was
    // already closed, and offered Clock in. Only the fresh read below may clear.
    function reconcile(remote: OpenEntry | null) {
      if (remote) {
        if (local && local.entryId === remote.entryId) {
          // Same clock, seen from the device that started it. Keep what only
          // this device knows (the log's idempotency key), but let JobTread's
          // copy win on everything it owns — it reflects any edit the office
          // made to the entry since clock-in.
          const merged: ActiveClock = {
            ...local,
            startedAt: remote.startedAt || local.startedAt,
            jobId: remote.jobId || local.jobId,
            jobLabel: remote.jobLabel || local.jobLabel,
            costItemId: remote.costItemId || local.costItemId,
            costCode: remote.costCode || local.costCode,
            costItemName: remote.costItemName || local.costItemName,
            payType: remote.payType || local.payType,
          };
          setActiveClock(merged);
          saveClock(merged);
          return;
        }
        // A clock this device has never seen (new phone, cleared browser, or
        // clocked in somewhere else). Rebuild it from JobTread. The log key is
        // DERIVED FROM THE ENTRY ID, not random, so if two devices both clock
        // out of the same entry the Time Entries log dedupes to one row.
        const resumed = clockFromOpenEntry(remote, true);
        setActiveClock(resumed);
        saveClock(resumed);
        setClockNote("Picked up from JobTread — you were already clocked in.");
        return;
      }

      if (local) setActiveClock(local);
    }

    // The fresh read. It decides, and the clock button waits for it.
    function confirmClock() {
      fetch("/api/employee-time/clock", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: { ok?: boolean; linked?: boolean; openEntry?: OpenEntry | null }) => {
          if (j.ok === false) {
            setClockUnknown(true); // can't tell — leave the clock on screen alone
            return;
          }
          setClockUnknown(false);
          applyFreshClock(j.openEntry ?? null, !!j.linked);
        })
        .catch(() => {
          /* offline: the localStorage record stands */
          setClockUnknown(true);
        })
        .finally(() => {
          setResolving(false);
          setCheckingClock(false);
        });
    }

    if (identityResolved) {
      reconcile(initialOpenEntry);
    } else {
      // COLD path: the roster link was not cached, so the shell could not name
      // you. Show the screen anyway (the local clock stands) and resolve in the
      // background — /api/employee-time writes the link, so this happens once.
      if (local) setActiveClock(local);
      fetch("/api/employee-time")
        .then((r) => r.json())
        .then((j) => {
          if (j.ok === false) {
            setErr(j.error || "Couldn't load the page.");
            return;
          }
          setMe(j.me ?? null);
          setJtUsers(j.jtUsers ?? []);
          setOrgTypes(j.orgTypes ?? []);
        })
        .catch(() => setErr("Couldn't reach the server."));
    }
    confirmClock();


    // Own PTO/sick balances for the summary strip (own-balance view).
    fetch("/api/time-off/me")
      .then((r) => r.json())
      .then((j) => {
        if (j.ok !== false) setLeaveBal(j.balances ?? []);
      })
      .catch(() => {});
    // Mount-only: every prop above is a render-time constant from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- The note in progress -------------------------------------------------
  // Restore it on mount, then mirror every keystroke to this device. It comes
  // back for the clock it was typed on (that clock can run overnight), and
  // otherwise only while it is fresh. Restoring in an effect, not in the
  // useState initializer, keeps the first paint identical to the server's.
  const noteRestoredRef = useRef(false);
  useEffect(() => {
    const saved = readSavedNote();
    if (saved) {
      const openId = initialOpenEntry?.entryId || readClockEntryId();
      const onThisClock = !!saved.entryId && saved.entryId === openId;
      if (onThisClock || Date.now() - saved.savedAt < NOTE_TTL_MS) setNote(saved.note);
      else clearSavedNote();
    }
    seedNoteFromJobTread(initialOpenEntry);
    noteRestoredRef.current = true;
    // Mount-only: initialOpenEntry is a render-time constant from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clockEntryId = activeClock?.entryId ?? "";
  useEffect(() => {
    // Never before the restore above, or the empty first value erases the note.
    if (!noteRestoredRef.current) return;
    saveNote(note, clockEntryId);
    if (!acting) {
      announceNote("page", note);
      // To JobTread 2 s after typing stops, so the note follows you to another
      // device. Never while acting: that box is someone else's clock.
      queueNoteSave(clockEntryId, note);
    }
  }, [note, clockEntryId, acting]);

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

  // Elapsed time since clock-in, ticking every second while active.
  useEffect(() => {
    if (!activeClock) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeClock]);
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

  /* ------------------------------------------------------------------ BREAK --
     A break is a GAP BETWEEN TWO ENTRIES, which is how JobTread itself models
     one: its "add break" control takes a start and a duration and SPLITS the
     entry in two. So going on break CLOSES the running entry at that moment,
     and coming back CLOCKS IN again — two entries, the break between them.

     (A break was first built as a deduction on one entry, with JobTread's
     `endNow: { breakDuration }`. JobTread kept the full span — the minutes were
     never deducted. Don't go back to it.)

     The break's own start is mirrored on the clock record, so a phone that
     sleeps or reloads mid-break comes back on break: JobTread has no open entry
     then, and the reconcile above keeps a local clock that carries no entry id. */
  const patchClock = useCallback(
    (patch: Partial<ActiveClock>) => {
      setActiveClock((cur) => {
        if (!cur) return cur;
        const next = { ...cur, ...patch };
        // Same rule as clock-in: an admin viewing someone else never writes
        // that person's clock onto their own device.
        if (!acting) saveClock(next);
        return next;
      });
    },
    [acting],
  );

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

  /** Go on break: close the running entry now. The next entry starts when the
      break ends, and the gap between them is the break. */
  async function startBreak() {
    if (!activeClock || onBreakSince || busy) return;
    const at = nowLocalSeconds();
    setErr("");
    setBusy(true);
    dropNoteSave(activeClock.entryId); // this call carries the note itself
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "pause",
          entryId: activeClock.entryId,
          userId: effectiveUserId,
          jobId: activeClock.jobId,
          startTime: at,
          note: note.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not start your break.");
        return;
      }
      // No entry id while on break — there is no open entry in JobTread to
      // hold one, and that is what stops the reconcile clearing this clock.
      patchClock({ entryId: "", breakStartedAt: at });
      announceClock({ source: "page" });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not start your break.");
    } finally {
      setBusy(false);
    }
  }

  /** Back to work: a fresh entry, starting now, on the same job and code. */
  async function endBreak() {
    if (!activeClock || !onBreakSince || busy) return;
    const at = nowLocalSeconds();
    const minutes = Math.max(0, Math.round((Date.now() - new Date(onBreakSince).getTime()) / 60000));
    setErr("");
    setBusy(true);
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "in",
          userId: effectiveUserId,
          jobId: activeClock.jobId,
          costItemId: activeClock.costItemId,
          payType: activeClock.payType,
          startTime: at,
          justClosed: Array.from(closedHereRef.current),
        }),
      });
      const json = await res.json();
      // Clocked in somewhere else during the break: that clock is the real one.
      if (json.alreadyRunning && json.openEntry) {
        adoptRunning(json.openEntry);
        return;
      }
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not end your break.");
        return;
      }
      if (json.entryId) markNoteSynced(json.entryId, ""); // a new entry starts with no note
      patchClock({
        entryId: json.entryId || "",
        // A new entry is a new clock-out, so a new idempotency key.
        logKey: newLogKey(),
        previewed: !!json.previewed,
        jtStatus: json.jtStatus || "",
        startedAt: at,
        breakStartedAt: null,
        breakMinutes: bankedBreak + minutes,
        resumed: false,
      });
      announceClock({ source: "page" });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not end your break.");
    } finally {
      setBusy(false);
    }
  }

  async function addPhotos(list: FileList | null) {
    if (!list || !list.length) return;
    setErr("");
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      setErr(`Up to ${MAX_PHOTOS} photos.`);
      return;
    }
    const picked = Array.from(list).slice(0, room);
    const out: Photo[] = [];
    for (const f of picked) {
      try {
        out.push(await downscale(f));
      } catch {
        /* skip an unreadable file */
      }
    }
    if (out.length) setPhotos((prev) => [...prev, ...out]);
  }

  function removePhoto(i: number) {
    setPhotos((prev) => prev.filter((_, idx) => idx !== i));
  }

  function resetStart() {
    setStartAt(nowLocal());
    setStartTouched(false);
  }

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

  /** The server refused a second clock because JobTread already had one
      running (see lib/employeeClock.ts). That clock is the real one: show it. */
  function adoptRunning(e: OpenEntry) {
    const c = clockFromOpenEntry(e, true);
    setActiveClock(c);
    if (!acting) saveClock(c);
    seedNoteFromJobTread(e);
    setErr("");
    setClockUnknown(false);
    const day = dayChipLabel(e.startedAt.slice(0, 10));
    const at = fmt12h(e.startedAt.slice(11, 16));
    const since = day === "Today" ? at : `${day === "Yesterday" ? "yesterday" : day} at ${at}`;
    setClockNote(`You were already clocked in, since ${since}. No second clock was started. This is your running clock.`);
  }

  // ------------------------------------------------------------- Clock in/out
  async function clockIn() {
    setErr("");
    if (!effectiveUserId) {
      setErr("Pick who you are in JobTread first.");
      openSheet("user");
      return;
    }
    if (!jobId) {
      setErr("Pick a job.");
      return;
    }
    if (!costItemId) {
      setErr("Pick the item.");
      return;
    }
    // An edited start time is used as typed (to the minute); an untouched one is
    // "right now", to the second — JobTread rejects end <= start, so a same-
    // minute clock-in/out needs the seconds.
    const startedAt = startTouched ? `${startAt}:00` : nowLocalSeconds();
    if (new Date(startedAt).getTime() > Date.now() + 60000) {
      setErr("That start time is in the future.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "in",
          userId: effectiveUserId,
          jobId,
          costItemId,
          payType,
          startTime: startedAt,
          justClosed: Array.from(closedHereRef.current),
        }),
      });
      const json = await res.json();
      if (json.alreadyRunning && json.openEntry) {
        adoptRunning(json.openEntry);
        return;
      }
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not clock in.");
        return;
      }
      if (json.entryId) markNoteSynced(json.entryId, ""); // a new entry starts with no note
      const clock: ActiveClock = {
        entryId: json.entryId || "",
        logKey: newLogKey(), // reused on every clock-out retry for idempotency
        previewed: !!json.previewed,
        jtStatus: json.jtStatus || "",
        startedAt,
        jobId,
        jobLabel: jobLabelText,
        costItemId,
        costCode: selectedCost?.number ?? "",
        costItemName: selectedCost?.name ?? "",
        payType,
        employee: effectiveName,
      };
      setActiveClock(clock);
      setClockNote("");
      // The phone's mirror belongs to whoever is signed in. While acting as
      // someone else the clock is read from JobTread every time instead, so
      // an admin's device never starts believing it is holding Dan's clock.
      if (!acting) saveClock(clock);
      // Remembered for next time — but only for your OWN clock-in. Acting as
      // someone else must not overwrite the admin's own last job and code.
      if (!acting) {
        saveLastPick(me?.email, {
          jobId,
          costItemId,
          costCode: selectedCost?.number ?? "",
          payType,
        });
        // On a desktop the time bug opens with the clock (components/TimeBug).
        showTimeBug();
        announceClock({ source: "page" });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not clock in.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmClockOut() {
    if (!activeClock) return;
    if (!note.trim()) {
      setErr("A note is required.");
      return;
    }
    // An edited stop time is used as typed (to the minute); an untouched one is
    // "right now", to the second.
    const endedAt = endTouched ? `${endAt}:00` : nowLocalSeconds();
    const startedAt = clockOutStart;
    if (!startedAt) {
      setErr("Missing the clock-in time.");
      return;
    }
    if (new Date(startedAt).getTime() > Date.now() + 60000) {
      setErr("That start time is in the future.");
      return;
    }
    if (new Date(endedAt).getTime() > Date.now() + 60000) {
      setErr("That stop time is in the future.");
      return;
    }
    // JobTread requires end > start strictly; a sub-second session would 400.
    // That's a mis-tap, not real work — point at Cancel instead.
    if (endedAt <= startedAt) {
      setErr(
        endTouched || outStartTouched
          ? "The stop time must be after the start time."
          : "You've been clocked in less than a second — use “Cancel this clock-in” instead.",
      );
      return;
    }
    setErr("");
    setBusy(true);
    dropNoteSave(activeClock.entryId); // this call carries the note itself
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "out",
          clientKey: activeClock.logKey,
          entryId: activeClock.entryId,
          userId: effectiveUserId,
          employee: activeClock.employee,
          jobId: activeClock.jobId,
          jobLabel: activeClock.jobLabel,
          costItemId: activeClock.costItemId,
          costCode: activeClock.costCode,
          payType: activeClock.payType,
          startTime: startedAt,
          // Only a corrected start is written back to JobTread — an untouched
          // one is already the entry's own startedAt.
          startEdited: outStartTouched,
          endTime: endedAt,
          note: note.trim(),
          photos,
        }),
      });
      const json: SubmitResult = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not clock out.");
        return;
      }
      setDone({
        result: json,
        summary: {
          jobLabel: activeClock.jobLabel,
          costLabel: [activeClock.costCode, activeClock.costItemName].filter(Boolean).join(" — "),
          payType: activeClock.payType,
          startTime: startedAt,
          endTime: endedAt,
          note: note.trim(),
        },
      });
      // The JobTread update lands a few seconds after this answer.
      if (activeClock.entryId) closedHereRef.current.add(activeClock.entryId);
      announceClock({ source: "page", closed: activeClock.entryId ? [activeClock.entryId] : [] });
      try {
        localStorage.removeItem(LS_CLOCK);
      } catch {}
      setActiveClock(null);
      setSheet(null);
      setClockNote("");
      setNote("");
      setPhotos([]);
      resetStart();
      setEndAt(nowLocal());
      setEndTouched(false);
      setOutStartAt(nowLocal());
      setOutStartTouched(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not clock out.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelClockIn() {
    if (!activeClock) return;
    setBusy(true);
    dropNoteSave(activeClock.entryId); // the entry is going away
    try {
      await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "cancel", ...actingBody, entryId: activeClock.entryId }),
      });
    } catch {}
    try {
      localStorage.removeItem(LS_CLOCK);
    } catch {}
    announceClock({ source: "page", closed: activeClock.entryId ? [activeClock.entryId] : [] });
    setActiveClock(null);
    setSheet(null);
    setClockNote("");
    setErr("");
    resetStart();
    setBusy(false);
  }

  // ------------------------------------------------------- switch cost code
  // Different work, same shift. The running entry is CLOSED now on the old cost
  // code and a new one OPENS on the new one (the server does both), so the
  // morning's hours stay costed to the morning's work. Any break taken so far
  // goes out with the entry it was taken on; the new one starts clean.
  //
  // The blue Switch button does the same onto any job (JobTread's own Switch):
  // its sheet takes the note for the entry closing now, then the next job and
  // item. That note goes out with the closed entry, so the new one starts blank.
  async function switchCostCode(c: CostItem, to?: { jobId: string; jobLabel: string }) {
    if (!activeClock) return;
    const target = to ?? { jobId: activeClock.jobId, jobLabel: activeClock.jobLabel };
    const jobChanged = target.jobId !== activeClock.jobId;
    // The new job and item may carry their own pay type in the office's table.
    const switchPay = payTypeFor(target.jobId, c.number);
    const at = nowLocalSeconds();
    const fromCode = activeClock.costCode;
    setErr("");
    setBusy(true);
    dropNoteSave(activeClock.entryId); // this call carries the note itself
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "switch",
          entryId: activeClock.entryId,
          userId: effectiveUserId,
          jobId: target.jobId,
          costItemId: c.id,
          payType: switchPay,
          startTime: at,
          note: note.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not switch the work.");
        // The old entry closed but the new one never started — the crew member
        // is genuinely off the clock now, so stop drawing one.
        if (json.closed) {
          try {
            localStorage.removeItem(LS_CLOCK);
          } catch {}
          setActiveClock(null);
          closeSheet();
        }
        return;
      }
      if (json.entryId) markNoteSynced(json.entryId, ""); // a new entry starts with no note
      const next: ActiveClock = {
        ...activeClock,
        entryId: json.entryId || "",
        // A new entry is a new clock-out, so a new idempotency key.
        logKey: newLogKey(),
        previewed: !!json.previewed,
        jtStatus: json.jtStatus || "",
        startedAt: json.startedAt || at,
        jobId: target.jobId,
        jobLabel: target.jobLabel,
        costItemId: c.id,
        costCode: c.number,
        costItemName: c.name,
        payType: switchPay,
        resumed: false,
      };
      setActiveClock(next);
      if (!acting) saveClock(next);
      announceClock({ source: "page" });
      if (to) {
        // The note went out with the closed entry; the new one starts blank.
        clearSavedNote();
        setNote("");
      }
      if (jobChanged) {
        // The Item row's switch list follows the running job.
        wantedRef.current = { jobId: target.jobId, costItemId: c.id, costCode: c.number, payType: switchPay };
        setJobId(target.jobId);
      }
      setClockNote(
        `Now on ${jobChanged ? `${target.jobLabel} · ` : ""}${c.number}${c.name ? ` — ${c.name}` : ""}. The hours before ${fmt12h(at.slice(11, 16))} stay on ${fromCode || "the old code"}.`,
      );
      closeSheet();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not switch the work.");
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------- Log a range
  const submit = useCallback(async () => {
    setErr("");
    if (!effectiveUserId) {
      setErr("Pick who you are in JobTread first.");
      return;
    }
    if (!jobId) {
      setErr("Pick a job.");
      return;
    }
    if (!costItemId) {
      setErr("Pick the item.");
      return;
    }
    if (!note.trim()) {
      setErr("A note is required.");
      return;
    }
    if (!startTime || !endTime) {
      setErr("Enter a start and stop time.");
      return;
    }
    if (new Date(endTime).getTime() <= new Date(startTime).getTime()) {
      setErr("Stop time must be after the start time.");
      return;
    }

    // Reuse the same key across retries of THIS submission; a new one starts
    // only after a clean success (cleared below / in logAnother).
    if (!manualKeyRef.current) manualKeyRef.current = newLogKey();

    setBusy(true);
    try {
      const res = await fetch("/api/employee-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientKey: manualKeyRef.current,
          userId: effectiveUserId,
          employee: effectiveName,
          jobId,
          jobLabel: jobLabelText,
          costItemId,
          costCode: selectedCost?.number ?? "",
          payType,
          startTime,
          endTime,
          note: note.trim(),
          photos,
        }),
      });
      const json: SubmitResult = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not save the time entry.");
        return;
      }
      manualKeyRef.current = ""; // clean success → next submission gets a new key
      setLoggedHere((l) => [
        ...l,
        { userId: effectiveUserId, date: startTime.slice(0, 10), startTime: startTime.slice(11, 16), endTime: endTime.slice(11, 16) },
      ]);
      // Remembered for next time — but only for your OWN clock-in. Acting as
      // someone else must not overwrite the admin's own last job and code.
      if (!acting) {
        saveLastPick(me?.email, {
          jobId,
          costItemId,
          costCode: selectedCost?.number ?? "",
          payType,
        });
      }
      setSheet(null);
      setDone({
        result: json,
        summary: {
          jobLabel: jobLabelText,
          costLabel: selectedCost ? `${selectedCost.number} ${selectedCost.name}`.trim() : "",
          payType,
          startTime,
          endTime,
          note: note.trim(),
        },
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the time entry.");
    } finally {
      setBusy(false);
    }
  }, [
    effectiveUserId,
    effectiveName,
    jobId,
    jobLabelText,
    costItemId,
    selectedCost,
    payType,
    startTime,
    endTime,
    note,
    photos,
    me,
    // Whether this is somebody else's time decides where the record is filed
    // and whether the pick is remembered, so a stale value here would file it
    // the last person's way.
    acting,
  ]);

  function logAnother() {
    setDone(null);
    setNote("");
    setPhotos([]);
    setErr("");
    resetStart();
  }

  /* Switching who you are viewing rebuilds the clock from JobTread.

     It skips its FIRST run, which is the initial "" — the mount effect above
     has already reconciled the signed-in person's clock, and re-running that
     here would race it. Afterwards every change re-reads, including the change
     back to yourself, so putting someone down restores your own clock. */
  const actingSettled = useRef(false);
  useEffect(() => {
    if (!canActAs) return;
    if (!actingSettled.current) {
      actingSettled.current = true;
      return;
    }
    let alive = true;
    setActiveClock(null);
    setErr("");
    setClockNote("");
    const qs = actingAsId ? `?actingAs=${encodeURIComponent(actingAsId)}` : "";
    fetch(`/api/employee-time/clock${qs}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; error?: string; openEntry?: OpenEntry | null }) => {
        if (!alive) return;
        if (j.ok === false) {
          setErr(j.error || "Couldn't read that person's clock.");
          return;
        }
        // Always `resumed: true`: this device did not start the clock, so the
        // log key is derived from the entry id rather than invented.
        setActiveClock(j.openEntry ? clockFromOpenEntry(j.openEntry, true) : null);
        seedNoteFromJobTread(j.openEntry ?? null);
      })
      .catch(() => {
        if (alive) setErr("Couldn't reach the server.");
      });
    return () => {
      alive = false;
    };
  }, [actingAsId, canActAs]);

  /* The time bug changed the clock (components/TimeBug.tsx floats over this
     page on a desktop). Take its note, then re-read JobTread: a page still
     holding the entry the bug switched away from would clock out of the
     wrong one. */
  useEffect(() => {
    if (acting) return;
    const offNote = onNoteChange((source, text) => {
      if (source === "bug") setNote(text);
    });
    const offClock = onClockChange((c) => {
      if (c.source !== "bug") return;
      for (const id of c.closed ?? []) closedHereRef.current.add(id);
      setNote(readSavedNote()?.note ?? "");
      fetch("/api/employee-time/clock", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: { ok?: boolean; linked?: boolean; openEntry?: OpenEntry | null }) => {
          if (j.ok === false) {
            setClockUnknown(true);
            return;
          }
          setClockUnknown(false);
          applyFreshClock(j.openEntry ?? null, !!j.linked);
          setClockNote(c.message ?? "");
        })
        .catch(() => setClockUnknown(true));
    });
    return () => {
      offNote();
      offClock();
    };
    // applyFreshClock reads the clock through refs, so the first one is current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acting]);

  /* Back on the page — the phone woke, or the crew member came back from
     another app. Ask JobTread again. A page left open keeps what it last
     showed, so one opened before a clock-in elsewhere (another tab, the
     JobTread app) went on offering Clock in, and a second clock-in makes
     JobTread close the real one. Same rules as the mount reconcile: JobTread
     wins, and only a clock JobTread could have seen is cleared. An admin's
     view of someone else re-reads through the effect above instead. */
  useEffect(() => {
    if (acting) return;
    let inFlight = false;
    function recheck() {
      if (document.visibilityState !== "visible" || inFlight || busyRef.current) return;
      inFlight = true;
      fetch("/api/employee-time/clock", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: { ok?: boolean; linked?: boolean; openEntry?: OpenEntry | null }) => {
          if (j.ok === false) {
            setClockUnknown(true);
            return;
          }
          setClockUnknown(false);
          // Something started on this screen meanwhile; its own answer wins.
          if (busyRef.current) return;
          applyFreshClock(j.openEntry ?? null, !!j.linked);
        })
        .catch(() => setClockUnknown(true))
        .finally(() => {
          inFlight = false;
        });
    }
    function onPageShow(e: PageTransitionEvent) {
      if (e.persisted) recheck(); // restored from the back/forward cache
    }
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("pageshow", onPageShow);
    };
    // applyFreshClock reads the clock through refs, so the first one is current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acting]);

  // --------------------------------------------------------------- Timesheets
  const loadHistory = useCallback(async () => {
    const { start, end } = periodBounds(historyMonth, historyHalf);
    if (!start || !end) return;
    setHistoryLoading(true);
    setHistoryErr("");
    try {
      const res = await fetch(
        `/api/employee-time/history?start=${start}&end=${end}${actingParam ? `&${actingParam}` : ""}`,
      );
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setHistoryErr(json.error || "Could not load your time.");
        setHistoryEntries([]);
        return;
      }
      setHistoryEntries(json.entries ?? []);
      setHistoryTotalMin(json.totalMinutes ?? 0);
      setHistoryOpenCount(json.openCount ?? 0);
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "Could not load your time.");
    } finally {
      setHistoryLoading(false);
    }
    // `actingParam` is a dependency, not a detail: without it the Timesheets
    // tab would keep showing the previous person's hours after a switch.
  }, [historyMonth, historyHalf, actingParam]);

  useEffect(() => {
    if (tab === "sheets") loadHistory();
  }, [tab, loadHistory]);
  // A range logged from the Timesheets tab shows up in the list straight away.
  useEffect(() => {
    if (done && tab === "sheets") loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);

  // The month picker's options, recomputed only when the month steps outside them.
  const monthPicks = useMemo(() => monthChoices(historyMonth), [historyMonth]);

  // The period's entries as day groups — newest day first, the API's own order.
  const dayGroups: DayGroup[] = useMemo(() => {
    // The filter counts only while its pill shows (something is open), so a
    // clock stopped with the filter on cannot strand an empty list.
    const shown = openOnly && historyOpenCount > 0 ? historyEntries.filter((e) => e.open) : historyEntries;
    const byDay = new Map<string, HistoryEntry[]>();
    for (const e of shown) {
      const list = byDay.get(e.date);
      if (list) list.push(e);
      else byDay.set(e.date, [e]);
    }
    return [...byDay.entries()].map(([date, entries]) => ({
      date,
      entries,
      minutes: entries.reduce((s, e) => s + e.minutes, 0),
      approved: entries.every((e) => e.approved),
      anyOpen: entries.some((e) => e.open),
    }));
  }, [historyEntries, openOnly, historyOpenCount]);

  // The edit sheet's cost codes — the picked job's budget cost items, reloaded
  // whenever the edited entry's job changes. Mirrors the clock form's own cost
  // effect but on the edit-only job state, so the two never cross.
  useEffect(() => {
    if (!editEntry) return; // only while the edit sheet is live
    setEditCostItemId("");
    setEditCostItems([]);
    if (!editJobId) return;
    setEditLoadingCosts(true);
    fetch(`/api/employee-time?jobId=${encodeURIComponent(editJobId)}`)
      .then((r) => r.json())
      .then((j) => {
        const items: CostItem[] = j.ok === false ? [] : (j.costItems ?? []);
        setEditCostItems(items);
        const want = editWantCostRef.current;
        if (want && want.jobId === editJobId && want.costItemId) {
          if (items.some((c) => c.id === want.costItemId)) setEditCostItemId(want.costItemId);
        }
      })
      .catch(() => setEditCostItems([]))
      .finally(() => setEditLoadingCosts(false));
    // editEntry is only read to gate the fetch; the job id is the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editJobId]);

  // Open the editor on one entry, pre-filled. Running entries aren't editable
  // here (they're closed out from the Time clock tab), so this is only wired to
  // closed rows.
  function openEdit(e: HistoryEntry) {
    setEditEntry(e);
    setEditErr("");
    setEditMsg("");
    setEditNote(e.notes ?? "");
    setBreakAt("");
    setBreakMin("30");
    breakKeyRef.current = "";
    setEditStart(`${e.date}T${e.startTime || "00:00"}`);
    setEditEnd(`${e.date}T${e.endTime || "00:00"}`);
    editWantCostRef.current = { jobId: e.jobId, costItemId: e.costItemId };
    // Set the cost item directly too: the load effect only re-runs when the job
    // id actually changes, so reopening a different entry on the SAME job would
    // otherwise keep the previous row's cost code selected.
    setEditCostItemId(e.costItemId);
    setEditJobId(e.jobId); // triggers the cost-items load + cost-code re-select
    openSheet("edit");
  }

  function closeEdit() {
    setSheet(null);
    setReturnSheet(null);
    setEditEntry(null);
  }

  const editSelectedJob = useMemo(
    () => jobs.find((j) => j.id === editJobId) ?? null,
    [jobs, editJobId],
  );
  // The picked job's label. Falls back to the entry's own job name when the job
  // isn't in the loaded list (and hasn't been changed), so a valid entry never
  // reads "Select a job".
  const editJobLabelText = editSelectedJob
    ? jobRefLabel(editSelectedJob)
    : editEntry && editEntry.jobId === editJobId
      ? editEntry.jobName
      : "";
  const editSelectedCost = editCostItems.find((c) => c.id === editCostItemId) ?? null;
  const editCostLabelText = editSelectedCost
    ? itemName(editSelectedCost)
      ? `${itemName(editSelectedCost)} · ${editSelectedCost.number}`
      : editSelectedCost.number
    : "";
  const editDuration = fmtDuration(editStart, editEnd);

  // Save the edit — an updateTimeEntry on the entry's own id. Re-times, re-jobs
  // and re-codes it in one write; the note is required, same as everywhere else.
  async function saveEdit() {
    if (!editEntry) return;
    setEditErr("");
    setEditMsg("");
    if (!editJobId) {
      setEditErr("Pick a job.");
      return;
    }
    if (!editCostItemId) {
      setEditErr("Pick the item.");
      return;
    }
    if (!editNote.trim()) {
      setEditErr("A note is required.");
      return;
    }
    if (!editStart || !editEnd) {
      setEditErr("Enter a start and stop time.");
      return;
    }
    if (new Date(editEnd).getTime() <= new Date(editStart).getTime()) {
      setEditErr("Stop time must be after the start time.");
      return;
    }
    setEditBusy(true);
    try {
      const res = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "edit",
          ...actingBody,
          entryId: editEntry.id,
          jobId: editJobId,
          jobLabel: editJobLabelText,
          costItemId: editCostItemId,
          costCode: editSelectedCost?.number ?? "",
          startTime: editStart,
          endTime: editEnd,
          note: editNote.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setEditErr(json.error || "Could not save your changes.");
        return;
      }
      if (json.previewed) {
        // Writes are off on this deployment — nothing changed in JobTread, so a
        // reload would just show the old figures. Say so and leave the sheet up.
        setEditMsg("Writes are off on this deployment — nothing was changed in JobTread.");
        return;
      }
      closeEdit();
      await loadHistory(); // re-pull so the row shows the new time/job/code
    } catch (e) {
      setEditErr(e instanceof Error ? e.message : "Could not save your changes.");
    } finally {
      setEditBusy(false);
    }
  }

  // Insert break — JobTread has no break on an entry, only a gap between two.
  // So: FIRST add the second piece (break end → stop) with the same job, item,
  // pay type and note through Log a range's own create; THEN shorten this entry
  // to stop at the break with the edit call. A failed create changes nothing.
  const editBreak = splitForBreak(editStart, editEnd, breakAt, Number(breakMin));
  async function insertBreak() {
    if (!editEntry) return;
    setEditErr("");
    setEditMsg("");
    if (!editBreak) {
      setEditErr("The break has to fit inside the start and stop times.");
      return;
    }
    if (!editJobId || !editCostItemId || !editNote.trim()) {
      setEditErr("Pick a job and item and add a note first.");
      return;
    }
    if (!breakKeyRef.current) breakKeyRef.current = newLogKey();
    setEditBusy(true);
    try {
      const res = await fetch("/api/employee-time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientKey: breakKeyRef.current,
          userId: effectiveUserId,
          employee: effectiveName,
          jobId: editJobId,
          jobLabel: editJobLabelText,
          costItemId: editCostItemId,
          costCode: editSelectedCost?.number ?? "",
          // The entry's own pay type (a name, as JobTread stores it); the clock's rule only if it has none.
          payType: editEntry.payType || payTypeFor(editJobId, editSelectedCost?.number ?? ""),
          startTime: editBreak.breakEnd,
          endTime: editEnd,
          note: editNote.trim(),
          photos: [],
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setEditErr(json.error || "Could not add the break. Nothing was changed.");
        return;
      }
      const res2 = await fetch("/api/employee-time/clock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "edit",
          ...actingBody,
          entryId: editEntry.id,
          jobId: editJobId,
          jobLabel: editJobLabelText,
          costItemId: editCostItemId,
          costCode: editSelectedCost?.number ?? "",
          startTime: editStart,
          endTime: editBreak.breakStart,
          note: editNote.trim(),
        }),
      });
      const json2 = await res2.json().catch(() => ({}));
      if (!res2.ok || json2.ok === false) {
        setEditErr(
          `The time after the break was added, but this entry was not shortened (${json2.error || "save failed"}). Tap Insert break again to retry.`,
        );
        return;
      }
      if (json2.previewed) {
        setEditMsg("Writes are off on this deployment — nothing was changed in JobTread.");
        return;
      }
      closeEdit();
      await loadHistory();
    } catch (e) {
      setEditErr(e instanceof Error ? e.message : "Could not add the break.");
    } finally {
      setEditBusy(false);
    }
  }

  // ---------------------------------------------------------------- DONE ------
  if (done) {
    const dur = fmtDuration(done.summary.startTime, done.summary.endTime);
    return (
      <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
        {/* A bare <h1>: no peak mark and no description on this page. */}
        <PageHeader titleSlot={<h1 className="text-xl font-bold tracking-tight">{linkTitle}</h1>} />
        <div className="space-y-4">
          <Card className="text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Time logged
            </p>
            <div className="mt-1 text-3xl font-bold tabular-nums">{dur || "—"}</div>
            {done.summary.jobLabel && <p className="mt-1 text-sm text-neutral-500">{done.summary.jobLabel}</p>}
          </Card>

          {done.result.previewed ? (
            <Banner tone="warning">
              Sent to the Time Entries record. JobTread push is OFF
              (COMPANION_WRITES_ENABLED not set) — nothing will be written to JobTread.
            </Banner>
          ) : done.result.accepted ? (
            /* The server has the entry and is finishing it — the photos, the
               record, then the JobTread push. Saying "sent" rather than
               "pushed" is the honest word for what is known at this point; the
               entry itself shows up under Timesheets. */
            <Banner tone="success">
              Sent. Your time is being filed and pushed to JobTread — you can close the app.
              It appears under Timesheets once JobTread has it.
            </Banner>
          ) : done.result.wrote ? (
            <Banner tone="success">Pushed to JobTread and saved to the record.</Banner>
          ) : (
            <Banner tone="warning">
              Saved to the record, but the JobTread push failed
              {done.result.jtError ? `: ${done.result.jtError}` : ""}. The office can retry it.
            </Banner>
          )}

          <Card className="space-y-2 text-sm">
            {effectiveName && <Row label="Who" value={effectiveName} />}
            {done.summary.costLabel && <Row label="Cost" value={done.summary.costLabel} />}
            {done.summary.payType && <Row label="Type" value={done.summary.payType} />}
            <Row label="Start" value={displayStamp(done.summary.startTime)} />
            <Row label="Stop" value={displayStamp(done.summary.endTime)} />
            {done.summary.note && <Row label="Note" value={done.summary.note} />}
            {done.result.photoCount ? (
              <Row
                label="Photos"
                value={`${done.result.photoCount} ${done.result.accepted ? "sent" : "saved"}`}
              />
            ) : null}
          </Card>

          <button
            type="button"
            onClick={logAnother}
            className="w-full rounded-pill bg-accent px-4 py-5 text-base font-bold text-accent-fg shadow-sm transition hover:bg-accent-hover"
          >
            Done
          </button>
        </div>
      </main>
    );
  }

  const needsUserPick = !!me && !me.jtUserId;
  const running = !!activeClock;
  // The week time card replaces the clock on this tab (desktop, own time, linked).
  const showCard = tab === "clock" && clockView === "card" && desktop && !acting && !!me?.jtUserId;

  return (
    <main className={`w-full ${tab === "compare" || showCard ? "max-w-7xl" : "max-w-2xl"} px-4 pad:px-7 pb-28 pt-4`}>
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
      {canActAs && (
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

      {/* Time clock | Timesheets — the app's two halves, one tap apart. */}
      <Segmented
        label="Time view"
        size="md"
        fill
        className="mb-3"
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
      <div className="mb-3 flex max-pad:hidden flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-neutral-500">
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
        <>
          <div className="mb-3 flex items-baseline justify-between rounded-card bg-neutral-100 px-3 py-2 dark:bg-neutral-800/60">
            <span className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">Today&apos;s hours</span>
            <span className="text-xl font-bold tabular-nums">{fmtMinutes(todayTotalMin) || "0m"}</span>
          </div>
          {clockNote && (
            <p className="mb-3 rounded-card bg-neutral-100 px-3 py-2 text-xs text-neutral-600 dark:bg-neutral-800/60 dark:text-neutral-300">
              {clockNote}
            </p>
          )}

          {clockUnknown && !activeClock && (
            <Banner tone="warning" className="mb-3">
              Couldn&apos;t check JobTread for a running clock, so this screen may be out of date. Reopen the
              page in a minute.
            </Banner>
          )}

          {/* The state, big — the one thing a crew member checks at a glance. */}
          <div className="pb-4 pt-2 text-center">
            <h2 className="flex items-center justify-center gap-2 text-2xl font-bold">
              <span
                className={`inline-block h-3 w-3 rounded-full ${
                  !running ? "bg-neutral-400" : onBreakSince ? "bg-amber-400" : "bg-ok"
                }`}
                aria-hidden
              />
              {running ? (onBreakSince ? "On break" : "Clocked in") : "Clocked out"}
            </h2>
            {running && (
              <>
                {/* On break the big figure is the BREAK, because the shift
                    entry is closed — the hours before it are already filed. */}
                <div className="mt-1 flex items-center justify-center gap-2">
                  <span
                    className={`inline-block h-2.5 w-2.5 animate-pulse rounded-full ${
                      onBreakSince ? "bg-amber-400" : "bg-accent"
                    }`}
                    aria-hidden
                  />
                  <span className="text-4xl font-bold tabular-nums">
                    {onBreakSince ? fmtElapsed(runningBreakMs) : elapsed}
                  </span>
                </div>
                {onBreakSince ? (
                  <p className="mt-1 text-xs font-semibold text-warn">
                    Your hours up to {fmt12h(onBreakSince.slice(11, 16))} are filed. End the break to
                    start the next entry.
                  </p>
                ) : bankedBreak ? (
                  <p className="mt-1 text-xs text-neutral-500">
                    {fmtMinutes(bankedBreak)} on break today — this entry started after it.
                  </p>
                ) : null}
                {activeClock?.previewed && (
                  <p className="mt-1 text-xs text-warn">
                    JobTread push is OFF — this clock is local-only until writes are enabled.
                  </p>
                )}
                {/* Desktop only: brings back the floating clock if it was closed. */}
                {!acting && !onBreakSince && (
                  <button
                    type="button"
                    onClick={showTimeBug}
                    className="mt-2 hidden text-xs font-semibold text-accent hover:underline dark:text-accent-soft lg:inline-block"
                  >
                    Show time bug
                  </button>
                )}
              </>
            )}
          </div>

          <Card pad={false} className="overflow-hidden">
            {running && activeClock ? (
              <>
                <FieldRow label="Started" value={displayStamp(activeClock.startedAt)} static />
                <FieldRow label="Job" value={activeClock.jobLabel || "—"} static />
                {/* Tappable while the clock runs: changing work mid-shift splits
                    the entry rather than re-coding the hours already worked. */}
                <FieldRow
                  label="Item"
                  value={[activeClock.costCode, activeClock.costItemName].filter(Boolean).join(" — ") || "—"}
                  sub={canSwitchCode ? "Tap to switch — the hours so far stay put" : undefined}
                  onClick={canSwitchCode && !onBreakSince ? () => openSheet("switch") : undefined}
                  static={!canSwitchCode || !!onBreakSince}
                />
                {activeClock.payType && <FieldRow label="Pay type" value={activeClock.payType} static />}
                <FieldRow
                  label="Note"
                  value={note.trim() || "Add a note"}
                  placeholder={!note.trim()}
                  sub={note.trim() ? undefined : "Required to clock out"}
                  onClick={() => openSheet("note")}
                />
              </>
            ) : (
              <>
                {/* Start time — "now" unless you say otherwise. */}
                <div className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
                  <span className="text-[13px] text-neutral-500">Start time</span>
                  <span className="flex items-center gap-2">
                    <ChipInput
                      type="date"
                      value={startAt.slice(0, 10)}
                      display={dayChipLabel(startAt.slice(0, 10))}
                      ariaLabel="Start date"
                      onChange={(v) => {
                        if (!v) return;
                        setStartTouched(true);
                        setStartAt(`${v}T${startAt.slice(11, 16)}`);
                      }}
                    />
                    <ChipInput
                      type="time"
                      value={startAt.slice(11, 16)}
                      display={fmt12h(startAt.slice(11, 16))}
                      ariaLabel="Start time"
                      onChange={(v) => {
                        if (!v) return;
                        setStartTouched(true);
                        setStartAt(`${startAt.slice(0, 10)}T${v.slice(0, 5)}`);
                      }}
                    />
                  </span>
                </div>

                <FieldRow
                  label="Job"
                  value={jobLabelText || "Select a job"}
                  placeholder={!jobLabelText}
                  sub={selectedJob ? jobAddress(selectedJob) || undefined : undefined}
                  onClick={() => openSheet("job")}
                  onClear={jobId ? () => setJobId("") : undefined}
                />
                {/* Recent jobs: one tap to pick, same as the full list. Kept
                    visible after a pick so switching is still one tap. */}
                {recentJobs.length > 0 && (
                  <div className="border-b border-line-soft px-3 py-2">
                    <ChipScroller bleed="0.75rem">
                      {recentJobs.map((j) => (
                        <FilterChip key={j.id} on={j.id === jobId} onClick={() => setJobId(j.id)}>
                          {jobRefLabel(j)}
                        </FilterChip>
                      ))}
                    </ChipScroller>
                  </div>
                )}

                <FieldRow
                  label="Item"
                  value={
                    costLabelText ||
                    (!jobId
                      ? "Pick a job first"
                      : loadingCosts
                        ? "Loading…"
                        : costItems.length
                          ? "Select an item"
                          : "No labor line on this job — ask the office")
                  }
                  placeholder={!costLabelText}
                  onClick={jobId && costItems.length ? () => openSheet("cost") : undefined}
                />

                <FieldRow
                  label="Note"
                  value={note.trim() || "Add a note"}
                  placeholder={!note.trim()}
                  sub={note.trim() ? undefined : "Required when you clock out"}
                  onClick={() => openSheet("note")}
                />
              </>
            )}
          </Card>

          {/* The running entry, in JobTread. Only once it HAS one — a preview
              clock (writes off) exists on this phone and nowhere else. */}
          {running && activeClock?.entryId && (
            <div className="mt-4 text-center">
              <JtLink
                href={jtTimeUrl({ entryId: activeClock.entryId })}
                title="Open this time entry in JobTread"
                className="text-xs font-semibold text-neutral-500 underline-offset-2 hover:text-accent hover:underline"
              >
                View in JobTread ↗
              </JtLink>
            </div>
          )}

          {running && (
            <button
              type="button"
              onClick={cancelClockIn}
              disabled={busy}
              className="mx-auto mt-4 block text-xs text-neutral-500 underline-offset-2 hover:text-danger hover:underline disabled:opacity-40"
            >
              Cancel this clock-in
            </button>
          )}

          {/* The one big action, docked above the tab bar, plus "log a range". */}
          <Dock>
            {/* Pause — a break, started from where the thumb already is. Hidden
                while one runs: the pill below IS the way back from a break, so
                two controls for one state would be two answers to one question. */}
            {running && !onBreakSince && (
              <button
                type="button"
                onClick={startBreak}
                disabled={busy || checkingClock || !activeClock?.entryId}
                aria-label="Start a break"
                title="Start a break — closes this entry and opens a new one when you come back"
                className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-amber-400 text-black shadow-lg transition hover:bg-amber-500 active:scale-95 disabled:opacity-40"
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor" aria-hidden>
                  <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
                  <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
                </svg>
              </button>
            )}
            {/* Switch — JobTread's own: close this entry and start the next
                job and item at the same moment. Not on a break: End Break
                starts the next entry. */}
            {running && !onBreakSince && (
              <button
                type="button"
                onClick={() => {
                  setErr("");
                  openSheet("jobswitch");
                }}
                disabled={busy || checkingClock || !activeClock?.entryId}
                aria-label="Switch job or item"
                title="Switch — close this entry and start the next job and item now"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg transition hover:bg-blue-700 active:scale-95 disabled:opacity-40"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M4 8h13l-3.5-3.5" />
                  <path d="M20 16H7l3.5 3.5" />
                </svg>
              </button>
            )}
            <button
              type="button"
              onClick={
                onBreakSince
                  ? endBreak
                  : running
                    ? openClockOut
                    : clockIn
              }
              disabled={busy || resolving || checkingClock}
              // The screen's one primary action, in the app's button shape
              // (DESIGN.md): square-cornered where the skin is, not an oval.
              className={`min-w-0 flex-1 px-4 ${running ? "sm:max-w-[260px]" : ""} h-12 rounded-control text-lg font-bold shadow-lg transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
                onBreakSince
                  ? "bg-amber-400 text-black hover:bg-amber-500"
                  : running
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "bg-accent text-accent-fg hover:bg-accent-hover"
              }`}
            >
              {busy
                ? "Working…"
                : resolving || checkingClock
                  ? "Checking…"
                  : onBreakSince
                    ? "End Break"
                    : running
                      ? "Clock out"
                      : "Clock in"}
            </button>
            <button
              type="button"
              aria-label="Log a range of time"
              title="Log a range"
              onClick={openManual}
              // A bordered button beside Clock in, the same height and corners,
              // with a word: a round "+" read as a second Add button.
              className="flex h-12 shrink-0 items-center justify-center gap-1 rounded-control border border-line-strong bg-white px-4 text-sm font-semibold text-accent shadow-lg transition active:scale-[0.98] dark:bg-ink-raised dark:text-accent-soft"
            >
              <span aria-hidden className="text-lg leading-none">+</span> Log
            </button>
          </Dock>
        </>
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
        <div className="space-y-3">
          <Button
            className="w-full"
            onClick={openManual}
          >
            Add timesheet
          </Button>
          {/* Pay period: pick the month (arrows step it), then the two halves
              + an open filter. */}
          <div className="flex items-center gap-2">
            <IconButton label="Previous month" onClick={() => setHistoryMonth((m) => shiftMonth(m, -1))}>
              ‹
            </IconButton>
            <Select
              aria-label="Month"
              value={historyMonth}
              onChange={(e) => setHistoryMonth(e.target.value)}
              className="min-h-11 flex-1 text-center text-sm font-bold"
            >
              {monthPicks.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Select>
            <IconButton label="Next month" onClick={() => setHistoryMonth((m) => shiftMonth(m, 1))}>
              ›
            </IconButton>
          </div>
          <div className="flex flex-wrap gap-2">
            <PillTab active={historyHalf === "a"} onClick={() => setHistoryHalf("a")}>
              1–15
            </PillTab>
            <PillTab active={historyHalf === "b"} onClick={() => setHistoryHalf("b")}>
              16–end
            </PillTab>
            {/* Only while this period holds a running entry: a filter with
                nothing to find is a button that does nothing. */}
            {historyOpenCount > 0 && (
              <PillTab active={openOnly} onClick={() => setOpenOnly((v) => !v)} className="ml-auto">
                Still clocked in{historyOpenCount ? ` (${historyOpenCount})` : ""}
              </PillTab>
            )}
          </div>

          {/* Admin + office: the pay period's email to the bookkeeper. It covers
              every employee, whoever this tab is showing. */}
          {canCompare && (
            <TimeEntriesEmailButton key={`${historyMonth}-${historyHalf}`} ym={historyMonth} half={historyHalf} />
          )}

          <Card className="flex items-baseline justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Period total
            </span>
            <span className="text-2xl font-bold tabular-nums">{fmtMinutes(historyTotalMin) || "0m"}</span>
          </Card>

          {historyErr && <Banner tone="error">{historyErr}</Banner>}

          {historyLoading ? (
            <Loading label="Loading your time…" />
          ) : dayGroups.length === 0 ? (
            <EmptyState>
              {openOnly && historyOpenCount > 0 ? "Nothing is running right now." : "No time logged for this period."}
            </EmptyState>
          ) : (
            dayGroups.map((g) => <DaySection key={g.date} group={g} onEdit={openEdit} />)
          )}
        </div>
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
      <Sheet
        open={sheet === "out"}
        title="Clock out"
        onClose={closeSheet}
        footer={
          <button
            type="button"
            onClick={confirmClockOut}
            disabled={busy}
            className="w-full rounded-pill bg-red-600 px-4 py-3.5 text-base font-bold text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Saving…" : `Clock out — ${clockOutDuration || elapsed}`}
          </button>
        }
      >
        {activeClock && (
          <p className="pb-3 text-sm text-neutral-500">
            {activeClock.jobLabel}
            {activeClock.costCode ? ` · ${activeClock.costCode}` : ""}
          </p>
        )}
        {err && (
          <Banner tone="error" className="mb-3">
            {err}
          </Banner>
        )}
        {/* Stop time — "now" unless you say otherwise. This is the fix for a
            clock-out nobody remembered at 3 o'clock. */}
        <Card pad={false} className="mb-4 overflow-hidden">
          {/* Start time — the clock's own, correctable here. This is the fix for
              a crew member who started at 7 and only clocked in at 9. */}
          {activeClock && (
            <div className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line-soft px-3 py-2.5">
              <span className="text-[13px] text-neutral-500">
                Start time
                {outStartTouched ? (
                  <span className="ml-2 text-warn">edited</span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <ChipInput
                  type="date"
                  value={outStartAt.slice(0, 10)}
                  display={dayChipLabel(outStartAt.slice(0, 10))}
                  ariaLabel="Start date"
                  onChange={(v) => {
                    if (!v) return;
                    setOutStartTouched(true);
                    setOutStartAt(`${v}T${outStartAt.slice(11, 16)}`);
                  }}
                />
                <ChipInput
                  type="time"
                  value={outStartAt.slice(11, 16)}
                  display={fmt12h(outStartAt.slice(11, 16))}
                  ariaLabel="Start time"
                  onChange={(v) => {
                    if (!v) return;
                    setOutStartTouched(true);
                    setOutStartAt(`${outStartAt.slice(0, 10)}T${v.slice(0, 5)}`);
                  }}
                />
              </span>
            </div>
          )}
          <div className="flex min-h-[56px] items-center justify-between gap-3 px-3 py-2.5">
            <span className="text-[13px] text-neutral-500">
              Stop time
              {clockOutDuration ? (
                <span className="ml-2 text-neutral-400">{clockOutDuration}</span>
              ) : null}
            </span>
            <span className="flex items-center gap-2">
              <ChipInput
                type="date"
                value={endAt.slice(0, 10)}
                display={dayChipLabel(endAt.slice(0, 10))}
                ariaLabel="Stop date"
                onChange={(v) => {
                  if (!v) return;
                  setEndTouched(true);
                  setEndAt(`${v}T${endAt.slice(11, 16)}`);
                }}
              />
              <ChipInput
                type="time"
                value={endAt.slice(11, 16)}
                display={fmt12h(endAt.slice(11, 16))}
                ariaLabel="Stop time"
                onChange={(v) => {
                  if (!v) return;
                  setEndTouched(true);
                  setEndAt(`${endAt.slice(0, 10)}T${v.slice(0, 5)}`);
                }}
              />
            </span>
          </div>
        </Card>

        <Label htmlFor="et-clockout-note">Note (required)</Label>
        <Textarea
          id="et-clockout-note"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={flushNoteSave}
          placeholder="What did you work on?"
        />
        <div className="mt-4">
          <PhotoPicker photos={photos} onAdd={addPhotos} onRemove={removePhoto} />
        </div>
      </Sheet>

      {/* Log a range — time already worked, entered in one shot. */}
      <Sheet
        open={sheet === "manual"}
        title="Log a range"
        tall
        onClose={() => {
          setSheet(null);
          setReturnSheet(null);
        }}
        footer={
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="w-full rounded-pill bg-accent px-4 py-3.5 text-base font-bold text-accent-fg transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Saving…" : "Log time"}
          </button>
        }
      >
        {err && (
          <Banner tone="error" className="mb-3">
            {err}
          </Banner>
        )}
        <Card pad={false} className="overflow-hidden">
          <FieldRow
            label="Job"
            value={jobLabelText || "Select a job"}
            placeholder={!jobLabelText}
            sub={selectedJob ? jobAddress(selectedJob) || undefined : undefined}
            onClick={() => openSheet("job", "manual")}
            onClear={jobId ? () => setJobId("") : undefined}
          />
          <FieldRow
            label="Item"
            value={
              costLabelText ||
              (!jobId
                ? "Pick a job first"
                : loadingCosts
                  ? "Loading…"
                  : costItems.length
                    ? "Select an item"
                    : "No labor line on this job — ask the office")
            }
            placeholder={!costLabelText}
            onClick={jobId && costItems.length ? () => openSheet("cost", "manual") : undefined}
          />
        </Card>

        <Card pad={false} className="mt-3 overflow-hidden">
          <div className="flex min-h-[56px] items-center justify-between gap-3 px-3 py-2.5">
            <span className="text-[13px] text-neutral-500">
              Start
            </span>
            <span className="flex items-center gap-2">
              <ChipInput
                type="date"
                value={startTime.slice(0, 10)}
                display={dayChipLabel(startTime.slice(0, 10))}
                ariaLabel="Start date"
                onChange={(d) => d && changeManualDate(d)}
              />
              <ChipInput
                type="time"
                value={startTime.slice(11, 16)}
                display={fmt12h(startTime.slice(11, 16))}
                ariaLabel="Start time"
                onChange={(t) => {
                  if (!t) return;
                  setManualStartTyped(true);
                  setStartTime(`${startTime.slice(0, 10)}T${t.slice(0, 5)}`);
                }}
              />
            </span>
          </div>
          <div className="flex min-h-[56px] items-center justify-between gap-3 border-t border-line-soft px-3 py-2.5">
            <span className="text-[13px] text-neutral-500">Duration</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Duration in hours"
              placeholder="2:30 or 2.5"
              value={durText ?? durationField(startTime, endTime)}
              onChange={(e) => {
                const v = e.target.value;
                setDurText(v);
                const m = parseHours(v);
                if (m && startTime) setEndTime(endAfter(startTime.slice(0, 10), startTime.slice(11, 16), m));
              }}
              onBlur={() => setDurText(null)}
              className="w-28 rounded-pill border border-line-soft bg-transparent px-3 py-1.5 text-right text-sm"
            />
          </div>
          <div className="flex min-h-[56px] items-center justify-between gap-3 border-t border-line-soft px-3 py-2.5">
            <span className="text-[13px] text-neutral-500">
              Stop
              {duration ? <span className="ml-2 text-neutral-400">{duration}</span> : null}
            </span>
            <span className="flex items-center gap-2">
              <ChipInput
                type="date"
                value={endTime.slice(0, 10)}
                display={dayChipLabel(endTime.slice(0, 10))}
                ariaLabel="Stop date"
                onChange={(d) => d && setEndTime(`${d}T${endTime.slice(11, 16)}`)}
              />
              <ChipInput
                type="time"
                value={endTime.slice(11, 16)}
                display={fmt12h(endTime.slice(11, 16))}
                ariaLabel="Stop time"
                onChange={(t) => t && setEndTime(`${endTime.slice(0, 10)}T${t.slice(0, 5)}`)}
              />
            </span>
          </div>
        </Card>

        <div className="mt-3">
          <Label htmlFor="et-note">Note (required)</Label>
          <Textarea
            id="et-note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={flushNoteSave}
            placeholder="What did you work on?"
          />
        </div>

        <div className="mt-4 pb-2">
          <PhotoPicker photos={photos} onAdd={addPhotos} onRemove={removePhoto} />
        </div>
      </Sheet>

      {/* Edit a timesheet entry — the same editor, pointed at an existing entry.
          Updates it in place (updateTimeEntry) instead of creating a new one. */}
      <Sheet
        open={sheet === "edit"}
        title="Edit time"
        tall
        onClose={closeEdit}
        footer={
          <button
            type="button"
            onClick={saveEdit}
            disabled={editBusy}
            className="w-full rounded-pill bg-accent px-4 py-3.5 text-base font-bold text-accent-fg transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {editBusy ? "Saving…" : "Save changes"}
          </button>
        }
      >
        {editErr && (
          <Banner tone="error" className="mb-3">
            {editErr}
          </Banner>
        )}
        {editMsg && (
          <Banner tone="warning" className="mb-3">
            {editMsg}
          </Banner>
        )}
        {editEntry?.approved && (
          <Notice className="mb-3">
            This entry is already approved — saving a change re-opens it for the office to review.
          </Notice>
        )}

        <Card pad={false} className="overflow-hidden">
          <FieldRow
            label="Job"
            value={editJobLabelText || "Select a job"}
            placeholder={!editJobLabelText}
            sub={editSelectedJob ? jobAddress(editSelectedJob) || undefined : undefined}
            onClick={() => openSheet("editjob", "edit")}
          />
          <FieldRow
            label="Item"
            value={
              editCostLabelText ||
              (!editJobId
                ? "Pick a job first"
                : editLoadingCosts
                  ? "Loading…"
                  : editCostItems.length
                    ? "Select an item"
                    : "No labor line on this job — ask the office")
            }
            placeholder={!editCostLabelText}
            onClick={editJobId && editCostItems.length ? () => openSheet("editcost", "edit") : undefined}
          />
          {editEntry?.payType && <FieldRow label="Pay type" value={editEntry.payType} static />}
        </Card>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="et-edit-start">Start</Label>
            <Input
              id="et-edit-start"
              type="datetime-local"
              value={editStart}
              onChange={(e) => setEditStart(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="et-edit-end">Stop</Label>
            <Input
              id="et-edit-end"
              type="datetime-local"
              value={editEnd}
              onChange={(e) => setEditEnd(e.target.value)}
            />
          </div>
        </div>
        {editDuration && (
          <p className="mt-1 text-xs text-neutral-500">
            {editDuration} — changing the times updates the hours (and the entry&apos;s cost).
          </p>
        )}

        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="et-break-at">Break starts</Label>
            <Input id="et-break-at" type="time" value={breakAt} onChange={(e) => setBreakAt(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="et-break-min">Break minutes</Label>
            <Input
              id="et-break-min"
              type="number"
              inputMode="numeric"
              min={1}
              value={breakMin}
              onChange={(e) => setBreakMin(e.target.value)}
            />
          </div>
        </div>
        {breakAt && (
          <p className="mt-1 text-xs text-neutral-500">
            {editBreak
              ? `Splits this into two entries: ${fmt12h(editStart.slice(11))}–${fmt12h(editBreak.breakStart.slice(11))} and ${fmt12h(editBreak.breakEnd.slice(11))}–${fmt12h(editEnd.slice(11))}.`
              : "The break has to fit inside the start and stop times."}
          </p>
        )}
        <Button
          variant="secondary"
          className="mt-2 w-full"
          onClick={insertBreak}
          disabled={editBusy || !editBreak}
        >
          Insert break
        </Button>

        <div className="mt-3">
          <Label htmlFor="et-edit-note">Note (required)</Label>
          <Textarea
            id="et-edit-note"
            rows={3}
            value={editNote}
            onChange={(e) => setEditNote(e.target.value)}
            placeholder="What did you work on?"
          />
        </div>

        {editEntry && (
          <p className="mt-4 pb-2 text-center">
            <JtLink href={editEntry.jtUrl} className="text-xs font-semibold text-neutral-400 hover:text-accent">
              View in JobTread ↗
            </JtLink>
          </p>
        )}
      </Sheet>

      {/* Edit's own job picker — sets the edit-only job state, then hands the
          screen back to the edit sheet. */}
      <JobSheet
        open={sheet === "editjob"}
        jobs={jobs}
        selectedId={editJobId}
        onPick={(j) => {
          setEditJobId(j.id);
          closeSheet();
        }}
        onClose={closeSheet}
      />

      {/* Edit's own cost-code picker. */}
      <CostSheet
        open={sheet === "editcost"}
        items={editCostItems}
        selectedId={editCostItemId}
        onPick={(c) => {
          setEditCostItemId(c.id);
          closeSheet();
        }}
        onClose={closeSheet}
      />
    </main>
  );
}

/* ------------------------------------------------------------------ pieces */

/** A pay-period / filter pill (the timesheet's own filter chips). */
function PillTab({
  active,
  onClick,
  children,
  className = "",
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-11 rounded-pill border px-4 text-[13px] font-semibold transition ${
        active
          ? "border-accent bg-accent text-accent-fg"
          : "border-line bg-white text-neutral-500 hover:border-accent dark:bg-ink-raised dark:text-neutral-400"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * One tap-through row of the clock form: its label above the value, a clear
 * button when there's something to clear, and a chevron when it opens a sheet.
 * `static` renders the same row as read-only (the clocked-in context).
 */
function FieldRow({
  label,
  value,
  sub,
  placeholder = false,
  onClick,
  onClear,
  static: isStatic = false,
}: {
  label: string;
  value: string;
  sub?: string;
  placeholder?: boolean;
  onClick?: () => void;
  onClear?: () => void;
  static?: boolean;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-neutral-500">{label}</span>
        <span
          className={`block truncate text-[15px] ${
            placeholder ? "text-neutral-400" : "font-semibold"
          }`}
        >
          {value}
        </span>
        {sub && <span className="block truncate text-xs text-neutral-400">{sub}</span>}
      </span>
      {!isStatic && (
        <span aria-hidden className="shrink-0 text-neutral-400">
          ›
        </span>
      )}
    </>
  );

  if (isStatic || !onClick) {
    return (
      <div className="flex min-h-[56px] items-center gap-2 border-b border-line-soft px-3 py-2.5 last:border-b-0">
        {body}
      </div>
    );
  }

  return (
    <div className="flex min-h-[56px] items-center border-b border-line-soft last:border-b-0">
      <button
        type="button"
        onClick={onClick}
        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left transition active:bg-accent/10"
      >
        {body}
      </button>
      {onClear && (
        <IconButton label={`Clear ${label.toLowerCase()}`} onClick={onClear} className="mr-1">
          <span aria-hidden className="text-lg">
            ⊗
          </span>
        </IconButton>
      )}
    </div>
  );
}

/**
 * A date/time value shown as a tappable chip. The native picker is the input
 * itself, laid transparently over the chip — that's what keeps the phone's own
 * date/time wheel while the face reads "Today · 1:23 pm" instead of a browser's
 * default field.
 */
function ChipInput({
  type,
  value,
  display,
  ariaLabel,
  onChange,
}: {
  type: "date" | "time";
  value: string;
  display: string;
  ariaLabel: string;
  onChange: (v: string) => void;
}) {
  // Time is a list, not a keyboard: a native select gives the phone its own
  // wheel and the desktop a dropdown, so nobody types "7:0" into a shift.
  const options = type === "time" ? quarterHours(value) : null;
  return (
    <span className="relative inline-flex min-h-11 items-center rounded-card bg-neutral-200/80 px-3.5 text-sm font-semibold dark:bg-white/10">
      {display}
      {options ? (
        /* Raw select: invisible overlay on a styled label. */
        <select
          value={value}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {options.map((t) => (
            <option key={t} value={t}>
              {fmt12h(t)}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={type}
          value={value}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      )}
    </span>
  );
}

/** Every quarter hour of the day, plus `value` itself when it sits off the grid
 *  (an old entry at 7:07 stays selectable instead of snapping to 7:00). */
function quarterHours(value: string): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += 15) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  const v = (value || "").slice(0, 5);
  if (/^\d{2}:\d{2}$/.test(v) && !out.includes(v)) {
    out.push(v);
    out.sort();
  }
  return out;
}

/** A bottom sheet — the app's picker/confirm surface, dismissed by tap or Esc. */
function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
  tall = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  tall?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div
        className={`relative flex flex-col rounded-t-3xl border-t border-line bg-page shadow-2xl dark:bg-ink-overlay ${
          tall ? "max-h-[92vh]" : "max-h-[85vh]"
        }`}
      >
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <span className="text-base font-bold">{title}</span>
          <IconButton label="Close" onClick={onClose}>
            <span aria-hidden className="text-lg">
              ✕
            </span>
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && (
          <div
            className="border-t border-line px-4 pt-3"
            style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/** One selectable row inside a sheet. */
function OptionRow({
  selected,
  label,
  sub,
  right,
  onClick,
}: {
  selected: boolean;
  label: string;
  sub?: string;
  /** A quiet figure on the right — the job sheet's distance from here. */
  right?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-[52px] w-full items-center gap-3 border-b border-line-soft px-1 py-2.5 text-left last:border-b-0"
      >
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] ${selected ? "font-bold text-accent dark:text-accent-soft" : ""}`}>
            {label}
          </span>
          {sub && <span className="block truncate text-xs text-neutral-500">{sub}</span>}
        </span>
        {right && (
          <span className="shrink-0 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
            {right}
          </span>
        )}
        {selected && (
          <span aria-hidden className="shrink-0 text-accent dark:text-accent-soft">
            ✓
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * The job picker sheet — searchable, because the org has a lot of jobs, and
 * location-aware, because the job a crew member wants is nearly always the one
 * they are standing on. The sheet asks for the device's location when it OPENS
 * (never on page load) and lifts the nearest job above the list; the field's
 * default is still the last job logged, which the screen sets on its own.
 */
function JobSheet({
  open,
  jobs,
  selectedId,
  onPick,
  onClose,
}: {
  open: boolean;
  jobs: JobRef[];
  selectedId: string;
  onPick: (j: JobRef) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const { status: geoStatus, milesById, nearest, nearestMiles } = useNearestJobs(jobs, open);
  const query = q.trim().toLowerCase();
  const shown = query
    ? jobs.filter((j) =>
        `${j.customer ?? ""} ${j.number ?? ""} ${j.name} ${j.address ?? ""}`.toLowerCase().includes(query),
      )
    : jobs;
  // A search is a deliberate answer to "which job", so it outranks the GPS.
  const showNearest = !query && (geoStatus === "locating" || !!nearest);
  return (
    <Sheet open={open} title="Job" onClose={onClose} tall>
      <Input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search jobs…"
        className="mb-2"
      />
      <ul className="pb-2">
        {showNearest && (
          <>
            <li className="flex items-center justify-between gap-2 px-1 pb-1 pt-2 text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              <span>Nearest</span>
              <span className="normal-case tracking-normal">
                {nearest ? fmtMiles(nearestMiles ?? NaN) : "locating…"}
              </span>
            </li>
            {nearest && (
              <OptionRow
                selected={nearest.id === selectedId}
                label={jobRefLabel(nearest)}
                sub={jobAddress(nearest) || undefined}
                right={fmtMiles(milesById[nearest.id])}
                onClick={() => onPick(nearest)}
              />
            )}
            <li className="px-1 pb-1 pt-3 text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              All jobs
            </li>
          </>
        )}
        {shown.map((j) => (
          <OptionRow
            key={j.id}
            selected={j.id === selectedId}
            label={jobRefLabel(j)}
            sub={jobAddress(j) || undefined}
            right={typeof milesById[j.id] === "number" ? fmtMiles(milesById[j.id]) : undefined}
            onClick={() => onPick(j)}
          />
        ))}
        {shown.length === 0 && (
          <li className="px-1 py-4 text-sm text-neutral-500">
            {jobs.length ? "No matching job." : "Loading jobs…"}
          </li>
        )}
      </ul>
    </Sheet>
  );
}

/** The cost-code sheet — the picked job's budget cost items, searchable. */
function CostSheet({
  open,
  items,
  selectedId,
  onPick,
  onClose,
}: {
  open: boolean;
  items: CostItem[];
  selectedId: string;
  onPick: (c: CostItem) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const query = q.trim().toLowerCase();
  const shown = query
    ? items.filter((c) => `${c.number} ${c.name} ${c.detail ?? ""}`.toLowerCase().includes(query))
    : items;
  return (
    <Sheet open={open} title="Item" onClose={onClose} tall>
      <Input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search items…"
        className="mb-2"
      />
      <ul className="pb-2">
        {shown.map((c) => (
          <OptionRow
            key={c.id}
            selected={c.id === selectedId}
            // The NAME on top, big; the code below, small. One code can carry
            // several budget lines, so the LINE's own name makes the choice.
            label={itemName(c) || c.number}
            sub={itemName(c) ? c.number : undefined}
            onClick={() => onPick(c)}
          />
        ))}
        {shown.length === 0 && <li className="px-1 py-4 text-sm text-neutral-500">No match.</li>}
      </ul>
    </Sheet>
  );
}

/**
 * The blue Switch button's sheet — JobTread's own Switch. The note is for the
 * entry closing now; the Job and Item are the picks for the new entry. Start
 * new entry closes one and opens the other at the same moment.
 */
function SwitchSheet({
  open,
  jobs,
  current,
  note,
  onNote,
  onNoteBlur,
  defaultCode,
  busy,
  err,
  onSwitch,
  onClose,
}: {
  open: boolean;
  jobs: JobRef[];
  current: { jobId: string; jobLabel: string; costItemId: string };
  note: string;
  onNote: (v: string) => void;
  onNoteBlur: () => void;
  /** The office's default cost code NUMBER for this person on a job, or "". */
  defaultCode: (jobId: string) => string;
  busy: boolean;
  err: string;
  onSwitch: (item: CostItem, to: { jobId: string; jobLabel: string }) => void;
  onClose: () => void;
}) {
  const [pickJob, setPickJob] = useState("");
  const [pickItem, setPickItem] = useState("");
  const [items, setItems] = useState<CostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  // Each open starts on the running job, with no item picked.
  useEffect(() => {
    if (!open) return;
    setPickJob(current.jobId);
    setPickItem("");
    setMsg("");
    // Only on open: the running clock does not change while the sheet is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The picked job's items. A new job starts on the office's default code.
  useEffect(() => {
    if (!open || !pickJob) return;
    let alive = true;
    setItems([]);
    setLoading(true);
    fetch(`/api/employee-time?jobId=${encodeURIComponent(pickJob)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const list: CostItem[] = j.ok === false ? [] : (j.costItems ?? []);
        setItems(list);
        if (pickJob !== current.jobId) {
          const code = defaultCode(pickJob);
          const hit = code ? list.find((c) => c.number === code) : undefined;
          setPickItem(hit?.id ?? "");
        }
      })
      .catch(() => {
        if (alive) setItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // defaultCode is rebuilt every render; the load keys on the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pickJob, current.jobId]);

  const jobOptions = jobs.some((j) => j.id === current.jobId)
    ? jobs.map((j) => ({ id: j.id, label: jobRefLabel(j) }))
    : [
        { id: current.jobId, label: current.jobLabel || "Current job" },
        ...jobs.map((j) => ({ id: j.id, label: jobRefLabel(j) })),
      ];

  function start() {
    if (!note.trim()) return setMsg("Record your notes first. They go on the entry closing now.");
    if (!pickJob) return setMsg("Pick a job.");
    const item = items.find((c) => c.id === pickItem);
    if (!item) return setMsg("Pick the item.");
    if (pickJob === current.jobId && item.id === current.costItemId) {
      return setMsg("Pick a different job or item, or tap Cancel.");
    }
    setMsg("");
    const label = jobOptions.find((o) => o.id === pickJob)?.label ?? "";
    onSwitch(item, { jobId: pickJob, jobLabel: label });
  }

  const shown = msg || err;
  return (
    <Sheet
      open={open}
      title="Switch"
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={busy || loading} onClick={start}>
            {busy ? "Switching…" : "Start new entry"}
          </Button>
        </div>
      }
    >
      {shown && (
        <Banner tone="error" className="mb-3">
          {shown}
        </Banner>
      )}
      <div className="space-y-3 pb-2">
        <div>
          <Label htmlFor="et-switch-note">Record your notes</Label>
          <Textarea
            id="et-switch-note"
            autoFocus
            rows={3}
            value={note}
            onChange={(e) => onNote(e.target.value)}
            onBlur={onNoteBlur}
            placeholder="What did you work on? Required."
          />
        </div>
        <div>
          <Label htmlFor="et-switch-job">Job</Label>
          <Select
            id="et-switch-job"
            value={pickJob}
            onChange={(e) => {
              setPickJob(e.target.value);
              setPickItem("");
            }}
          >
            {jobOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="et-switch-item">Item</Label>
          <Select
            id="et-switch-item"
            value={pickItem}
            disabled={loading || items.length === 0}
            onChange={(e) => setPickItem(e.target.value)}
          >
            {loading ? (
              <option value="">Loading…</option>
            ) : items.length === 0 ? (
              <option value="">No labor line on this job — ask the office</option>
            ) : (
              <>
                {!pickItem && <option value="">Pick the item</option>}
                {items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {itemName(c) ? `${itemName(c)} · ${c.number}` : c.number}
                  </option>
                ))}
              </>
            )}
          </Select>
        </div>
      </div>
    </Sheet>
  );
}

/**
 * The docked action strip: one big pill centred above the tab bar, with the
 * "log a range" button parked at the right. Offset by --tabbar-h (globals.css)
 * so the two bars can never overlap.
 */
function Dock({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-x-0 z-20 px-4 pad:px-7 print:hidden"
      style={{ bottom: "calc(var(--tabbar-h, 0px) + 0.75rem)", left: "var(--rail-w, 0px)" }}
    >
      <div className="relative flex max-w-2xl items-center justify-center gap-2">{children}</div>
    </div>
  );
}

function PhotoPicker({
  photos,
  onAdd,
  onRemove,
}: {
  photos: Photo[];
  onAdd: (list: FileList | null) => void;
  onRemove: (i: number) => void;
}) {
  return (
    <div>
      <Label>Photos (optional)</Label>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <div
            key={i}
            className="relative h-20 w-20 overflow-hidden rounded-control border border-line"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.base64} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs font-bold text-white"
            >
              ×
            </button>
          </div>
        ))}
        {photos.length < MAX_PHOTOS && (
          <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-control border-2 border-dashed border-neutral-300 text-2xl text-neutral-400 transition hover:border-accent hover:text-accent dark:border-neutral-600">
            +
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                onAdd(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="min-w-0 flex-1">{value}</span>
    </div>
  );
}

/** One day of the timesheet: the heading (date · state · total) and its rows. */
function DaySection({ group, onEdit }: { group: DayGroup; onEdit: (e: HistoryEntry) => void }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3 px-1 pb-1.5 pt-3">
        <h3 className="text-sm font-bold">
          {dayHeading(group.date)}
          {group.anyOpen ? (
            <span className="ml-2 text-sm font-semibold text-warn">
              · Clocked in
            </span>
          ) : group.approved ? (
            <span className="ml-2 text-sm font-semibold text-ok">
              · Approved
            </span>
          ) : (
            <span className="ml-2 text-sm font-semibold text-neutral-400">· Pending</span>
          )}
        </h3>
        <span className="shrink-0 text-sm font-bold tabular-nums">{fmtMinutes(group.minutes) || "0m"}</span>
      </div>
      <Card pad={false} className="overflow-hidden">
        {group.entries.map((e) => (
          <EntryRow key={e.id} e={e} onEdit={onEdit} />
        ))}
      </Card>
    </section>
  );
}

/** The inner content of a timesheet row — job, customer/code, note, hours. */
function EntryBody({ e }: { e: HistoryEntry }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{e.jobName || "—"}</span>
        {(e.customer || e.costCode) && (
          <span className="block truncate text-xs text-neutral-500">
            {[e.customer, [e.costCode, e.costItemName].filter(Boolean).join(" — ")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {e.notes && <span className="block truncate text-xs text-neutral-400">{e.notes}</span>}
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[15px] font-bold tabular-nums">
          {e.open ? "running" : fmtMinutes(e.minutes) || "0m"}
        </span>
        <span className="block text-xs text-neutral-500 tabular-nums">
          {fmt12h(e.startTime)} – {e.endTime ? fmt12h(e.endTime) : "…"}
        </span>
      </span>
    </>
  );
}

/**
 * A timesheet row. A CLOSED entry taps into the companion editor (openEdit) so
 * the crew member can fix its time/job/cost/note on the phone instead of being
 * bounced to JobTread. A still-RUNNING entry has no span to edit yet — it's
 * closed out from the Time clock tab — so it keeps the JobTread deep-link.
 */
function EntryRow({ e, onEdit }: { e: HistoryEntry; onEdit: (e: HistoryEntry) => void }) {
  const rowClass =
    "flex w-full items-start justify-between gap-3 border-b border-line-soft px-3 py-3 text-left last:border-b-0";
  if (e.open) {
    return (
      <JtLink href={e.jtUrl} className={rowClass}>
        <EntryBody e={e} />
      </JtLink>
    );
  }
  return (
    <button type="button" onClick={() => onEdit(e)} className={`${rowClass} transition active:bg-accent/10`}>
      <EntryBody e={e} />
    </button>
  );
}
