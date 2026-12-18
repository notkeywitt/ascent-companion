"use client";

/**
 * /employee-time's running clock and its note, kept in step with JobTread: the
 * mount reconcile, the note restore and mirror, the re-read when an admin
 * switches whose time this is, the time bug's changes, and the re-check when
 * the page comes back to the foreground.
 */
import { useEffect, useRef, useState } from "react";

import {
  LS_CLOCK,
  NOTE_TTL_MS,
  announceNote,
  clearSavedNote,
  onClockChange,
  onNoteChange,
  readSavedNote,
  recentlyClosed,
  saveNote,
} from "@/lib/timeClockShared";
import { markNoteSynced, mergeRemoteNote, queueNoteSave, syncedNoteFor } from "@/lib/clockNoteSync";
import {
  clockFromOpenEntry,
  newLogKey,
  readClockEntryId,
  saveClock,
  type ActiveClock,
  type Me,
  type OpenEntry,
  type UserRef,
} from "./employeeTimeModel";

export function useClockSync({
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
}: {
  identityResolved: boolean;
  initialOpenEntry: OpenEntry | null;
  acting: boolean;
  actingAsId: string;
  canActAs: boolean;
  busy: boolean;
  setErr: (e: string) => void;
  setMe: (m: Me | null) => void;
  setJtUsers: (u: UserRef[]) => void;
  setOrgTypes: (t: string[]) => void;
  setLeaveBal: (b: { leaveType: string; balance: number }[]) => void;
}) {
  const [note, setNote] = useState("");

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

  // Elapsed time since clock-in, ticking every second while active.
  useEffect(() => {
    if (!activeClock) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeClock]);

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
  }, [actingAsId, canActAs, setErr]);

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

  return {
    note,
    setNote,
    activeClock,
    setActiveClock,
    nowMs,
    clockNote,
    setClockNote,
    resolving,
    checkingClock,
    clockUnknown,
    setClockUnknown,
    closedHereRef,
    seedNoteFromJobTread,
  };
}
