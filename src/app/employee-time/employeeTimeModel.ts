/**
 * /employee-time's types and plain helpers (no React): the clock record, the
 * timesheet rows, the local-time formatters and the pay-period maths.
 */
import { LS_CLOCK } from "@/lib/timeClockShared";

export interface Me {
  name: string;
  email: string;
  jtUserId: string;
  jtUserName: string;
}
export interface PayType {
  name: string;
  hourlyRate?: number;
}
export interface UserRef {
  id: string;
  name: string;
  isInternal: boolean;
  types?: PayType[];
}
export interface CostItem {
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
export interface Photo {
  base64: string; // data URL
  mimeType: string;
  name: string;
}
export interface SubmitResult {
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
export interface ActiveClock {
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
export interface OpenEntry {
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
export interface DoneSummary {
  jobLabel: string;
  costLabel: string;
  payType: string;
  startTime: string;
  endTime: string;
  note: string;
}
export interface HistoryEntry {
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
export type SheetId =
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
export interface DayGroup {
  date: string;
  entries: HistoryEntry[];
  minutes: number;
  approved: boolean;
  anyOpen: boolean;
}

export const MAX_PHOTOS = 8;
export const LS_JT_USER = "employeeTime.jtUser."; // + email → remembered JobTread user id
const LS_LAST_PICK = "employeeTime.lastPick."; // + email → last job/cost/pay used
export const LS_CLOCK_VIEW = "employeeTime.clockView"; // "card" = the desktop time card

/** The entry id of this device's clock record, without parsing the rest of it. */
export function readClockEntryId(): string {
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
export function readLastPick(email: string | undefined): LastUsed | null {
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

export function saveLastPick(email: string | undefined, pick: LastUsed) {
  if (!email || !pick.jobId) return;
  try {
    localStorage.setItem(LS_LAST_PICK + email, JSON.stringify(pick));
  } catch {}
}

// A fresh idempotency key for one logical time entry. The same key rides every
// retry of that entry (bad service drops the response, not the server's work),
// so the backend reconciles a retry to the same row instead of duplicating it.
export const newLogKey = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? `te-${crypto.randomUUID()}`
    : `te-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** The job/cost/pay a person used last, read off their newest JobTread entry. */
export interface LastUsed {
  jobId: string;
  costItemId: string;
  costCode: string;
  payType: string;
}

// JobTread's open entry → the page's clock record. `resumed` marks a clock this
// device never started (a new phone, or the office computer). The log key is
// DERIVED FROM THE ENTRY ID, not random, so two devices clocking out of the
// same entry write ONE Time Entries row.
export function clockFromOpenEntry(e: OpenEntry, resumed: boolean): ActiveClock {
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
export function saveClock(c: ActiveClock) {
  try {
    localStorage.setItem(LS_CLOCK, JSON.stringify(c));
  } catch {}
}

// Current local time as the "YYYY-MM-DDTHH:MM" an <input type="datetime-local">
// wants — today + now, by default. Also used for clock-in/out timestamps: a
// bare date-time string like this parses as LOCAL time in the browser (per the
// ECMA-262 Date spec — only date-ONLY strings parse as UTC), so start/end
// arithmetic below is safe without any timezone conversion.
export function nowLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Same, but to the SECOND — used for clock in/out. JobTread rejects an entry
// whose end isn't strictly after its start ("The end time must be after the
// start time"), so minute precision would 400 on any clock-in/out inside the
// same minute. Seconds keep short sessions valid and record real duration.
export function nowLocalSeconds(): string {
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
export function fmt12h(hhmm: string): string {
  const m = (hhmm || "").match(/^(\d{2}):(\d{2})/);
  if (!m) return hhmm || "";
  const h = Number(m[1]);
  const suffix = h < 12 ? "am" : "pm";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

// The date chip's face: Today / Yesterday / "Aug 12" for anything older.
export function dayChipLabel(ymd: string): string {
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
export function dayHeading(ymd: string): string {
  const d = ymdToDate(ymd);
  return d
    ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "2-digit" })
    : ymd;
}

// Trim a "…THH:MM[:SS]" stamp to a friendly "MM/DD/YYYY h:mm am" for display.
export function displayStamp(s: string): string {
  const m = (s || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]} ${fmt12h(`${m[4]}:${m[5]}`)}` : (s || "").slice(0, 16).replace("T", " ");
}

export function fmtMinutes(min: number): string {
  if (!Number.isFinite(min) || min < 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function fmtDuration(startLocal: string, endLocal: string): string {
  const s = new Date(startLocal).getTime();
  const e = new Date(endLocal).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return "";
  return fmtMinutes(Math.round((e - s) / 60000));
}

// The Duration field's face: the Start-to-Stop length as H:MM, or "".
export function durationField(startLocal: string, endLocal: string): string {
  const s = new Date(startLocal).getTime();
  const e = new Date(endLocal).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return "";
  const min = Math.round((e - s) / 60000);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

// The running clock's face — H:MM:SS, counting seconds so it visibly moves.
export function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// Today's YYYY-MM (for the pay-period month picker default).
export function defaultMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
// Which half of the month today falls in.
export function defaultHalf(): "a" | "b" {
  return new Date().getDate() <= 15 ? "a" : "b";
}
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}
// "2026-07" + half → the inclusive YYYY-MM-DD range for that bi-monthly period.
export function periodBounds(month: string, half: "a" | "b"): { start: string; end: string } {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) return { start: "", end: "" };
  if (half === "a") return { start: `${m[1]}-${m[2]}-01`, end: `${m[1]}-${m[2]}-15` };
  const last = String(daysInMonth(Number(m[1]), Number(m[2]))).padStart(2, "0");
  return { start: `${m[1]}-${m[2]}-16`, end: `${m[1]}-${m[2]}-${last}` };
}
// "2026-07" ± n months, staying a valid "YYYY-MM".
export function shiftMonth(month: string, delta: number): string {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) return month;
  const d = new Date(Number(m[1]), Number(m[2]) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function monthLabel(month: string): string {
  const d = ymdToDate(`${month}-01`);
  return d ? d.toLocaleDateString("en-US", { month: "long", year: "numeric" }) : month;
}

// The months the timesheet's month picker offers: this month back through two
// years, newest first. The arrows can step outside that window, so the month in
// hand is always in the list — a select cannot show a value it has no option for.
const MONTH_CHOICE_COUNT = 24;
export function monthChoices(selected: string): string[] {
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
export function downscale(file: File): Promise<Photo> {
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
