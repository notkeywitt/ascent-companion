/**
 * Where a hand-logged time entry starts by default.
 *
 * Someone typing in a day's hours one entry after another wants each new entry
 * to begin where the last one stopped, not at the time they happen to be
 * typing. So the default start is the latest stop among that person's
 * finished entries on that day, and 8:00 AM when the day has none yet.
 *
 * Only the hand-logged forms use this. The live Clock in button still starts
 * at the current time.
 *
 * Pure and browser-safe: every time here is a wall clock ("HH:MM") on a
 * "YYYY-MM-DD" day, already in the org's zone.
 */

/** The start a day with nothing finished on it gets. */
export const FIRST_START = "08:00";

/** The latest default start, so a default hour still ends the same day. */
export const LATEST_START = "23:00";

/** The last minute of a day: a default stop never runs past it. */
const DAY_END = 23 * 60 + 59;

/** One already-loaded entry. `userId` is left off when the list is one person's. */
export interface ManualStartEntry {
  userId?: string | null;
  date: string;
  startTime: string;
  /** "" or missing on an entry still running. */
  endTime?: string | null;
  minutes?: number | null;
  /** True on an entry still clocked in. */
  open?: boolean;
}

const minutesOf = (hhmm: string | null | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec((hhmm ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? null : h * 60 + min;
};

const clockOf = (total: number) =>
  `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

/**
 * Where an entry on `day` stops, in minutes after its midnight (past 1440 when
 * it runs into the next day), or null when it has not stopped or is unreadable.
 */
function stopOn(e: ManualStartEntry, day: string): number | null {
  if (e.date !== day || e.open) return null;
  const s = minutesOf(e.startTime);
  if (s === null) return null;
  let stop = minutesOf(e.endTime);
  if (stop !== null) {
    if (stop <= s) stop += 1440; // ends the next morning
  } else if (typeof e.minutes === "number" && Number.isFinite(e.minutes) && e.minutes > 0) {
    stop = s + Math.round(e.minutes);
  } else {
    return null; // still running
  }
  return stop;
}

/**
 * The default start ("HH:MM") for a new hand-logged entry of `employeeId` on
 * `day`: right after their latest finished entry that day, else 8:00 AM.
 * Running entries are skipped. A day that already runs to 11:00 PM or later
 * gets 11:00 PM, so a default stop never crosses midnight.
 */
export function nextManualStartTime(
  entries: readonly ManualStartEntry[],
  employeeId: string | null | undefined,
  day: string,
): string {
  let latest = -1;
  for (const e of entries) {
    if (employeeId && e.userId && e.userId !== employeeId) continue;
    const stop = stopOn(e, day);
    if (stop !== null && stop > latest) latest = stop;
  }
  if (latest < 0) return FIRST_START;
  return clockOf(Math.min(latest, minutesOf(LATEST_START)!));
}

/**
 * The stop ("HH:MM") `minutes` after `start` on the same day, held at 11:59 PM
 * so a default never wraps into the next day.
 */
export function manualStopTime(start: string, minutes: number): string {
  const s = minutesOf(start) ?? minutesOf(FIRST_START)!;
  return clockOf(Math.min(s + Math.max(0, Math.round(minutes)), DAY_END));
}
