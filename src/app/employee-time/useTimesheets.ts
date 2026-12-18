"use client";

/**
 * /employee-time's Timesheets tab: the pay period's entries (useTimesheetHistory)
 * and the editor that re-times, re-jobs or splits one of them (useEntryEditor).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import { itemName } from "@/lib/payTypeMatch";
import { splitForBreak } from "./weekGrid";
import {
  defaultHalf,
  defaultMonth,
  fmtDuration,
  monthChoices,
  newLogKey,
  periodBounds,
  type CostItem,
  type DayGroup,
  type HistoryEntry,
  type SheetId,
} from "./employeeTimeModel";

export function useTimesheetHistory({
  tab,
  done,
  actingParam,
}: {
  tab: string;
  done: object | null;
  actingParam: string;
}) {
  // Timesheets.
  const [historyMonth, setHistoryMonth] = useState(defaultMonth());
  const [historyHalf, setHistoryHalf] = useState<"a" | "b">(defaultHalf());
  const [openOnly, setOpenOnly] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>([]);
  const [historyTotalMin, setHistoryTotalMin] = useState(0);
  const [historyOpenCount, setHistoryOpenCount] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyErr, setHistoryErr] = useState("");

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

  return {
    historyMonth,
    setHistoryMonth,
    historyHalf,
    setHistoryHalf,
    openOnly,
    setOpenOnly,
    historyEntries,
    historyTotalMin,
    historyOpenCount,
    historyLoading,
    historyErr,
    loadHistory,
    monthPicks,
    dayGroups,
  };
}

export type TimesheetHistory = ReturnType<typeof useTimesheetHistory>;

export function useEntryEditor({
  jobs,
  actingBody,
  effectiveUserId,
  effectiveName,
  payTypeFor,
  loadHistory,
  openSheet,
  setSheet,
  setReturnSheet,
}: {
  jobs: JobRef[];
  actingBody: { userId?: string };
  effectiveUserId: string;
  effectiveName: string;
  payTypeFor: (jid: string, code: string) => string;
  loadHistory: () => Promise<void>;
  openSheet: (id: SheetId, from?: SheetId) => void;
  setSheet: Dispatch<SetStateAction<SheetId>>;
  setReturnSheet: Dispatch<SetStateAction<SheetId>>;
}) {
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

  return {
    editEntry,
    editJobId,
    setEditJobId,
    editCostItems,
    editLoadingCosts,
    editCostItemId,
    setEditCostItemId,
    editStart,
    setEditStart,
    editEnd,
    setEditEnd,
    editNote,
    setEditNote,
    editBusy,
    breakAt,
    setBreakAt,
    breakMin,
    setBreakMin,
    editErr,
    editMsg,
    openEdit,
    closeEdit,
    editSelectedJob,
    editJobLabelText,
    editCostLabelText,
    editDuration,
    saveEdit,
    editBreak,
    insertBreak,
  };
}

export type EntryEditor = ReturnType<typeof useEntryEditor>;
