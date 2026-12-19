"use client";

/**
 * /employee-time's Time clock tab, its Clock out and Log a range sheets, and
 * the "Time logged" screen shown after either one saves.
 */
import type { ReactNode } from "react";

import { jobAddress, jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import { JtLink } from "@/components/JtLink";
import { jtTimeUrl } from "@/lib/jtLinks";
import { showTimeBug } from "@/lib/timeClockShared";
import { flushNoteSave } from "@/lib/clockNoteSync";
import { Banner, Card, ChipScroller, FilterChip, Label, PageHeader, Textarea } from "@/components/ui";
import { endAfter, parseHours } from "./weekGrid";
import { ChipInput, Dock, FieldRow, PhotoPicker, Row, Sheet } from "./EmployeeTimeParts";
import {
  dayChipLabel,
  displayStamp,
  durationField,
  fmt12h,
  fmtDuration,
  fmtElapsed,
  fmtMinutes,
  type ActiveClock,
  type CostItem,
  type DoneSummary,
  type Photo,
  type SheetId,
  type SubmitResult,
} from "./employeeTimeModel";

type OpenSheet = (id: SheetId, from?: SheetId) => void;

/** Shown in place of the page once a clock-out or a logged range is saved. */
export function DoneScreen({
  done,
  linkTitle,
  effectiveName,
  logAnother,
}: {
  done: { result: SubmitResult; summary: DoneSummary };
  linkTitle: ReactNode;
  effectiveName: string;
  logAnother: () => void;
}) {
  const dur = fmtDuration(done.summary.startTime, done.summary.endTime);
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-4xl">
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

export function ClockPanel({
  todayTotalMin,
  clockNote,
  clockUnknown,
  activeClock,
  running,
  onBreakSince,
  runningBreakMs,
  elapsed,
  bankedBreak,
  acting,
  canSwitchCode,
  openSheet,
  note,
  startAt,
  setStartAt,
  setStartTouched,
  jobLabelText,
  selectedJob,
  jobId,
  setJobId,
  recentJobs,
  costLabelText,
  loadingCosts,
  costItems,
  busy,
  resolving,
  checkingClock,
  setErr,
  cancelClockIn,
  startBreak,
  endBreak,
  openClockOut,
  clockIn,
  openManual,
}: {
  todayTotalMin: number;
  clockNote: string;
  clockUnknown: boolean;
  activeClock: ActiveClock | null;
  running: boolean;
  onBreakSince: string | null;
  runningBreakMs: number;
  elapsed: string;
  bankedBreak: number;
  acting: boolean;
  canSwitchCode: boolean;
  openSheet: OpenSheet;
  note: string;
  startAt: string;
  setStartAt: (v: string) => void;
  setStartTouched: (v: boolean) => void;
  jobLabelText: string;
  selectedJob: JobRef | null;
  jobId: string;
  setJobId: (id: string) => void;
  recentJobs: JobRef[];
  costLabelText: string;
  loadingCosts: boolean;
  costItems: CostItem[];
  busy: boolean;
  resolving: boolean;
  checkingClock: boolean;
  setErr: (e: string) => void;
  cancelClockIn: () => void;
  startBreak: () => void;
  endBreak: () => void;
  openClockOut: () => void;
  clockIn: () => void;
  openManual: () => void;
}) {
  // The running entry's JobTread link and Cancel. Below lg they sit under the
  // job card; on a desktop they sit in the status card, beside the job card.
  const entryLinks = running ? (
    <>
      {/* The running entry, in JobTread. Only once it HAS one — a preview
          clock (writes off) exists on this phone and nowhere else. */}
      {activeClock?.entryId && (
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
      <button
        type="button"
        onClick={cancelClockIn}
        disabled={busy}
        className="mx-auto mt-4 block text-xs text-neutral-500 underline-offset-2 hover:text-danger hover:underline disabled:opacity-40"
      >
        Cancel this clock-in
      </button>
    </>
  ) : null;

  return (
    // Desktop: status and actions on the left, the job card on the right.
    <div className="lg:grid lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
      {/* Plain below lg; a card on a desktop. */}
      <div className="lg:rounded-card lg:border lg:border-line lg:bg-white lg:p-4 lg:dark:bg-ink-raised">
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

        {entryLinks && <div className="hidden lg:block">{entryLinks}</div>}

        {/* The one big action, docked above the tab bar below lg, plus "log a
            range". On a desktop it sits inline at the foot of this card. */}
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
            className={`min-w-0 flex-1 whitespace-nowrap px-4 ${running ? "sm:max-w-[260px]" : ""} h-12 rounded-control text-lg font-bold shadow-lg transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${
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

      {entryLinks && <div className="lg:hidden">{entryLinks}</div>}
    </div>
  );
}

export function ClockOutSheet({
  sheet,
  closeSheet,
  confirmClockOut,
  busy,
  err,
  clockOutDuration,
  elapsed,
  activeClock,
  outStartAt,
  setOutStartAt,
  outStartTouched,
  setOutStartTouched,
  endAt,
  setEndAt,
  setEndTouched,
  note,
  setNote,
  photos,
  addPhotos,
  removePhoto,
}: {
  sheet: SheetId;
  closeSheet: () => void;
  confirmClockOut: () => void;
  busy: boolean;
  err: string;
  clockOutDuration: string;
  elapsed: string;
  activeClock: ActiveClock | null;
  outStartAt: string;
  setOutStartAt: (v: string) => void;
  outStartTouched: boolean;
  setOutStartTouched: (v: boolean) => void;
  endAt: string;
  setEndAt: (v: string) => void;
  setEndTouched: (v: boolean) => void;
  note: string;
  setNote: (v: string) => void;
  photos: Photo[];
  addPhotos: (list: FileList | null) => void;
  removePhoto: (i: number) => void;
}) {
  return (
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
  );
}

export function LogRangeSheet({
  sheet,
  setSheet,
  setReturnSheet,
  openSheet,
  submit,
  busy,
  err,
  jobLabelText,
  selectedJob,
  jobId,
  setJobId,
  costLabelText,
  loadingCosts,
  costItems,
  startTime,
  setStartTime,
  changeManualDate,
  setManualStartTyped,
  endTime,
  setEndTime,
  durText,
  setDurText,
  duration,
  note,
  setNote,
  photos,
  addPhotos,
  removePhoto,
}: {
  sheet: SheetId;
  setSheet: (s: SheetId) => void;
  setReturnSheet: (s: SheetId) => void;
  openSheet: OpenSheet;
  submit: () => void;
  busy: boolean;
  err: string;
  jobLabelText: string;
  selectedJob: JobRef | null;
  jobId: string;
  setJobId: (id: string) => void;
  costLabelText: string;
  loadingCosts: boolean;
  costItems: CostItem[];
  startTime: string;
  setStartTime: (v: string) => void;
  changeManualDate: (day: string) => void;
  setManualStartTyped: (v: boolean) => void;
  endTime: string;
  setEndTime: (v: string) => void;
  durText: string | null;
  setDurText: (v: string | null) => void;
  duration: string;
  note: string;
  setNote: (v: string) => void;
  photos: Photo[];
  addPhotos: (list: FileList | null) => void;
  removePhoto: (i: number) => void;
}) {
  return (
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
  );
}
