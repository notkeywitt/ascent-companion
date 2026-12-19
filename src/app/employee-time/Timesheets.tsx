"use client";

/** /employee-time's Timesheets tab and its Edit time sheets. */
import type { ReactNode } from "react";

import { jobAddress, type JobRef } from "@/components/JobPicker";
import { JtLink } from "@/components/JtLink";
import { Banner, Button, Card, EmptyState, IconButton, Input, Label, Loading, Notice, Select, Textarea } from "@/components/ui";
import { TimeEntriesEmailButton } from "./TimeEntriesEmailButton";
import { CostSheet, DaySection, FieldRow, JobSheet, PillTab, Sheet } from "./EmployeeTimeParts";
import { fmt12h, fmtMinutes, monthLabel, shiftMonth, type HistoryEntry, type SheetId } from "./employeeTimeModel";
import type { EntryEditor, TimesheetHistory } from "./useTimesheets";

export function TimesheetsPanel({
  historyMonth,
  setHistoryMonth,
  historyHalf,
  setHistoryHalf,
  openOnly,
  setOpenOnly,
  historyTotalMin,
  historyOpenCount,
  historyLoading,
  historyErr,
  monthPicks,
  dayGroups,
  canCompare,
  openManual,
  openEdit,
}: TimesheetHistory & {
  canCompare: boolean;
  openManual: () => void;
  openEdit: (e: HistoryEntry) => void;
}): ReactNode {
  return (
    // Desktop: the period controls in a sticky rail, the days beside them.
    // Below lg the rail's pieces stack above the days, as before.
    <div className="space-y-3 lg:grid lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)] lg:items-start lg:gap-8 lg:space-y-0">
      <div className="space-y-3 lg:sticky lg:top-[calc(var(--appheader-h,3.5rem)+0.75rem)]">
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
      </div>

      <div className="min-w-0 space-y-3">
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
    </div>
  );
}

export function EditEntrySheets({
  sheet,
  jobs,
  openSheet,
  closeSheet,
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
  closeEdit,
  editSelectedJob,
  editJobLabelText,
  editCostLabelText,
  editDuration,
  saveEdit,
  editBreak,
  insertBreak,
}: EntryEditor & {
  sheet: SheetId;
  jobs: JobRef[];
  openSheet: (id: SheetId, from?: SheetId) => void;
  closeSheet: () => void;
}) {
  return (
    <>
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
    </>
  );
}
