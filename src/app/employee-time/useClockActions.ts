"use client";

/**
 * /employee-time's writes: clock in, clock out, cancel, break, switch, and Log
 * a range, plus the photo list they send. Every call and body is unchanged from
 * when this lived in EmployeeTimeClient.tsx; the page passes its state in.
 */
import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";

import { LS_CLOCK, announceClock, clearSavedNote, showTimeBug } from "@/lib/timeClockShared";
import { dropNoteSave, markNoteSynced } from "@/lib/clockNoteSync";
import {
  MAX_PHOTOS,
  clockFromOpenEntry,
  dayChipLabel,
  downscale,
  fmt12h,
  newLogKey,
  nowLocal,
  nowLocalSeconds,
  saveClock,
  saveLastPick,
  type ActiveClock,
  type CostItem,
  type DoneSummary,
  type LastUsed,
  type Me,
  type OpenEntry,
  type Photo,
  type SheetId,
  type SubmitResult,
} from "./employeeTimeModel";
import type { ManualStartEntry } from "@/lib/manualStart";

type SetState<T> = Dispatch<SetStateAction<T>>;

export interface ClockActionsInput {
  me: Me | null;
  acting: boolean;
  actingBody: { userId?: string };
  effectiveUserId: string;
  effectiveName: string;
  busy: boolean;
  setBusy: SetState<boolean>;
  setErr: SetState<string>;
  activeClock: ActiveClock | null;
  setActiveClock: SetState<ActiveClock | null>;
  closedHereRef: MutableRefObject<Set<string>>;
  setClockNote: SetState<string>;
  setClockUnknown: SetState<boolean>;
  seedNoteFromJobTread: (e: OpenEntry | null) => void;
  onBreakSince: string | null;
  bankedBreak: number;
  note: string;
  setNote: SetState<string>;
  photos: Photo[];
  setPhotos: SetState<Photo[]>;
  jobId: string;
  setJobId: SetState<string>;
  jobLabelText: string;
  costItemId: string;
  selectedCost: CostItem | null;
  payType: string;
  payTypeFor: (jid: string, code: string) => string;
  wantedRef: MutableRefObject<LastUsed | null>;
  startAt: string;
  setStartAt: SetState<string>;
  startTouched: boolean;
  setStartTouched: SetState<boolean>;
  endAt: string;
  setEndAt: SetState<string>;
  endTouched: boolean;
  setEndTouched: SetState<boolean>;
  setOutStartAt: SetState<string>;
  outStartTouched: boolean;
  setOutStartTouched: SetState<boolean>;
  clockOutStart: string;
  startTime: string;
  endTime: string;
  setLoggedHere: SetState<ManualStartEntry[]>;
  manualKeyRef: MutableRefObject<string>;
  setDone: SetState<{ result: SubmitResult; summary: DoneSummary } | null>;
  setSheet: SetState<SheetId>;
  openSheet: (id: SheetId, from?: SheetId) => void;
  closeSheet: () => void;
}

export function useClockActions(c: ClockActionsInput) {
  const {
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
  } = c;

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
    [acting, setActiveClock],
  );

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
    setErr,
    setBusy,
    setLoggedHere,
    setSheet,
    setDone,
    manualKeyRef,
  ]);

  function logAnother() {
    setDone(null);
    setNote("");
    setPhotos([]);
    setErr("");
    resetStart();
  }

  return {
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
  };
}
