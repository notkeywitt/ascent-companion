"use client";

import { JobPicker } from "@/components/JobPicker";
import { tripMiles } from "@/lib/mileageRoute";
import type { PlaceMatch } from "@/lib/mileagePlace";
import { Banner, Button, Card, Input, Label, Textarea, Toggle } from "@/components/ui";
import { PlaceInput } from "./PlaceInput";
import { today, type JobRef, type MileageTab, type Summary } from "./mileageModel";
import { PlaceHint, TripSummary } from "./TripParts";

export function ManualForm({
  tab,
  manualSummary,
  resetManual,
  saveManual,
  busy,
  driver,
  useHereAsFrom,
  hereBusy,
  fromPlace,
  setFromPlace,
  toPlace,
  setToPlace,
  setOneWay,
  jobs,
  fromMatch,
  toMatch,
  routeBusy,
  miles,
  setMiles,
  roundTrip,
  onRoundTrip,
  routeErr,
  oneWay,
  jobId,
  onPickJob,
  onPickManualJob,
  purpose,
  setPurpose,
  manualDate,
  setManualDate,
}: {
  tab: MileageTab;
  manualSummary: Summary | null;
  resetManual: () => void;
  saveManual: () => void;
  busy: boolean;
  driver: string;
  useHereAsFrom: () => void;
  hereBusy: boolean;
  fromPlace: string;
  setFromPlace: (v: string) => void;
  toPlace: string;
  setToPlace: (v: string) => void;
  setOneWay: (v: number | null) => void;
  jobs: JobRef[];
  fromMatch: PlaceMatch;
  toMatch: PlaceMatch;
  routeBusy: boolean;
  miles: string;
  setMiles: (v: string) => void;
  roundTrip: boolean;
  onRoundTrip: (on: boolean) => void;
  routeErr: string;
  oneWay: number | null;
  jobId: string;
  onPickJob: (id: string) => void;
  onPickManualJob: (job: JobRef | null) => void;
  purpose: string;
  setPurpose: (v: string) => void;
  manualDate: string;
  setManualDate: (v: string) => void;
}) {
  return (
    <>
      {/* --------------------------------------------------------------- MANUAL */}
      {tab === "manual" && manualSummary && (
        <div className="space-y-4">
          <TripSummary summary={manualSummary} />
          <button
            type="button"
            onClick={resetManual}
            className="w-full rounded-sheet bg-accent px-4 py-5 text-base font-bold text-accent-fg shadow-sm transition hover:bg-accent-hover"
          >
            Add more miles
          </button>
        </div>
      )}

      {tab === "manual" && !manualSummary && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={saveManual} disabled={busy || !driver} className="w-full sm:w-auto sm:min-w-32">
                {busy ? "Saving…" : "Save miles"}
              </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="flex items-baseline justify-between">
                  <Label htmlFor="mlg-from">From</Label>
                  <button
                    type="button"
                    onClick={useHereAsFrom}
                    disabled={hereBusy}
                    className="text-xs font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-40 dark:text-accent-soft"
                  >
                    {hereBusy ? "Finding you…" : "Use where I am"}
                  </button>
                </div>
                <PlaceInput
                  id="mlg-from"
                  value={fromPlace}
                  onChange={(v) => {
                    setFromPlace(v);
                    setOneWay(null);
                  }}
                  jobs={jobs}
                  placeholder="Office, Shop, Sunset, a job, or an address"
                />
                <PlaceHint match={fromMatch} />
              </div>

              <div>
                <Label htmlFor="mlg-to">To</Label>
                <PlaceInput
                  id="mlg-to"
                  value={toPlace}
                  onChange={(v) => {
                    setToPlace(v);
                    setOneWay(null);
                  }}
                  jobs={jobs}
                  placeholder="Office, Shop, Sunset, a job, or an address"
                />
                <PlaceHint match={toMatch} />
              </div>
            </div>

            <div className="flex items-end gap-4">
              <div className="min-w-0 flex-1 sm:max-w-48">
                <Label htmlFor="mlg-miles">{routeBusy ? "Miles (calculating…)" : "Miles"}</Label>
                <Input
                  id="mlg-miles"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.1"
                  value={miles}
                  onChange={(e) => {
                    setMiles(e.target.value);
                    setOneWay(null);
                  }}
                  placeholder="e.g. 24.5"
                />
              </div>
              <div className="flex min-h-11 items-center">
                <Toggle checked={roundTrip} onChange={onRoundTrip} label="Round trip" />
              </div>
            </div>
            {routeErr && <Banner tone="error">{routeErr}</Banner>}
            {oneWay != null && (
              <p className="text-xs text-neutral-500">
                Google route: {oneWay} mi one way{roundTrip ? `, ${tripMiles(oneWay, true)} mi there and back` : ""}.
              </p>
            )}

            <div>
              <Label>Job (optional)</Label>
              <div className="flex">
                <JobPicker
                  value={jobId}
                  jobs={jobs.length ? jobs : undefined}
                  onChange={onPickJob}
                  onSelect={onPickManualJob}
                  showNearest
                  allLabel="No job"
                  allDescription="Leave this trip unassigned"
                />
              </div>
            </div>

            <div>
              <Label htmlFor="mlg-purpose-m">Note (optional)</Label>
              <Textarea
                id="mlg-purpose-m"
                rows={2}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. material pickup, client meeting"
              />
            </div>

            <div>
              <Label htmlFor="mlg-date">Date</Label>
              <Input
                id="mlg-date"
                type="date"
                value={manualDate}
                max={today()}
                onChange={(e) => setManualDate(e.target.value)}
              />
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
