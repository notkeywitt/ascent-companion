"use client";

import { JobPicker } from "@/components/JobPicker";
import { isStale } from "@/lib/mileageTrip";
import type { PlaceMatch } from "@/lib/mileagePlace";
import { Banner, Button, Card, Dialog, Label, Textarea } from "@/components/ui";
import { PlaceInput } from "./PlaceInput";
import { today, type JobRef, type MileageTab, type StartFix, type Summary, type Waypoint } from "./mileageModel";
import { PlaceHint } from "./TripParts";

export function ActiveTripPanel({
  tab,
  phase,
  start,
  restoredElsewhere,
  nowMs,
  cancelTrip,
  setManualSummary,
  openManual,
  setManualDate,
  elapsed,
  nearestToStart,
  trail,
  waypoints,
  jobId,
  jobs,
  onPickJob,
  purpose,
  setPurpose,
  addWaypoint,
  busy,
  addingStop,
  endTrip,
  loopEnd,
  setLoopEnd,
  saveLoop,
  loopDest,
  setLoopDest,
  loopMatch,
  loopErr,
}: {
  tab: MileageTab;
  phase: string;
  start: StartFix | null;
  restoredElsewhere: boolean;
  nowMs: number;
  cancelTrip: () => void;
  setManualSummary: (s: Summary | null) => void;
  openManual: () => void;
  setManualDate: (d: string) => void;
  elapsed: string;
  nearestToStart: string | null;
  trail: Waypoint[];
  waypoints: Waypoint[];
  jobId: string;
  jobs: JobRef[];
  onPickJob: (id: string) => void;
  purpose: string;
  setPurpose: (v: string) => void;
  addWaypoint: () => void;
  busy: boolean;
  addingStop: boolean;
  endTrip: () => Promise<void>;
  loopEnd: { lat: number; lng: number } | null;
  setLoopEnd: (v: { lat: number; lng: number } | null) => void;
  saveLoop: () => void;
  loopDest: string;
  setLoopDest: (v: string) => void;
  loopMatch: PlaceMatch;
  loopErr: string;
}) {
  return (
    <>
      {/* ------------------------------------------------------------- ACTIVE */}
      {tab === "record" && phase === "active" && start && (
        <div className="space-y-4">
          {restoredElsewhere && (
            <Banner tone="info">
              Picked up a trip you started on another device. Tap End when you arrive and the miles
              are figured from that start point.
            </Banner>
          )}

          {isStale(start.startTime, nowMs || Date.now()) && (
            <Banner tone="warning">
              This trip started{" "}
              {new Date(start.startTime).toLocaleString([], {
                weekday: "short",
                hour: "numeric",
                minute: "2-digit",
              })}
              . If you forgot to end it, log it by hand instead.
              <button
                type="button"
                onClick={() => {
                  const day = today(new Date(start.startTime));
                  cancelTrip();
                  setManualSummary(null);
                  openManual();
                  setManualDate(day);
                }}
                className="mt-2 block font-semibold underline underline-offset-2"
              >
                Cancel this trip and log it by hand
              </button>
            </Banner>
          )}

          <Card className="text-center">
            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-accent dark:text-accent-soft">
              <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-accent" aria-hidden />
              Trip in progress
            </div>
            <div className="mt-2 text-3xl font-bold tabular-nums">{elapsed || "0 min"}</div>
            <p className="mt-1 text-xs text-neutral-500">
              Started {new Date(start.startTime).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
              {nearestToStart ? ` · near ${nearestToStart}` : ""}
            </p>
            <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-neutral-500">
              <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden />
              Auto-tracking route{trail.length > 0 ? ` · ${trail.length} point${trail.length === 1 ? "" : "s"}` : ""}
            </p>
            {waypoints.length > 0 && (
              <p className="mt-1 text-xs font-semibold text-accent dark:text-accent-soft">
                {waypoints.length} stop{waypoints.length === 1 ? "" : "s"} marked
              </p>
            )}
          </Card>

          <Card className="space-y-3">
            <div>
              <Label>Job (optional)</Label>
              <div className="flex">
                <JobPicker
                  value={jobId}
                  jobs={jobs.length ? jobs : undefined}
                  onChange={onPickJob}
                  showNearest
                  allLabel="No job"
                  allDescription="Leave this trip unassigned"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="mlg-purpose-a">Purpose (optional)</Label>
              <Textarea
                id="mlg-purpose-a"
                rows={2}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. material pickup, client meeting"
              />
            </div>
          </Card>

          <button
            type="button"
            onClick={addWaypoint}
            disabled={busy}
            className="w-full rounded-sheet border border-accent px-4 py-4 text-base font-semibold text-accent transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-accent-soft"
          >
            {addingStop ? "Marking stop…" : waypoints.length ? "Add another stop" : "Add a stop"}
          </button>

          <button
            type="button"
            onClick={() => void endTrip()}
            disabled={busy}
            className="w-full rounded-sheet bg-accent px-4 py-6 text-lg font-bold text-accent-fg shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && !addingStop ? "Saving trip…" : "End trip"}
          </button>
          <p className="text-center text-xs text-neutral-500">
            A trip still open after an hour ends on its own. Its miles are marked with * so the office
            can check them.
          </p>

          {loopEnd && (
            <Dialog
              onClose={() => setLoopEnd(null)}
              busy={busy}
              title="No miles recorded"
              description="Something went wrong and no miles were recorded. Type your destination to calculate your mileage."
              footer={
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setLoopEnd(null)} disabled={busy}>
                    Back
                  </Button>
                  <Button type="button" onClick={saveLoop} disabled={busy || !loopDest.trim()}>
                    {busy ? "Saving…" : "Save trip"}
                  </Button>
                </div>
              }
            >
              <div className="space-y-2">
                <Label htmlFor="mlg-loop-dest">Destination</Label>
                <PlaceInput
                  id="mlg-loop-dest"
                  value={loopDest}
                  onChange={setLoopDest}
                  jobs={jobs}
                  placeholder="Office, Shop, Sunset, a job, or an address"
                />
                <PlaceHint match={loopMatch} />
                <p className="text-xs text-neutral-500">Miles are the round trip from where you started.</p>
                {loopErr && <Banner tone="error">{loopErr}</Banner>}
              </div>
            </Dialog>
          )}

          <button
            type="button"
            onClick={cancelTrip}
            disabled={busy}
            className="mx-auto block text-xs text-neutral-500 underline-offset-2 hover:text-danger hover:underline disabled:opacity-40"
          >
            Cancel this trip
          </button>
        </div>
      )}
    </>
  );
}
