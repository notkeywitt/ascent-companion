"use client";

import { useEffect, useState } from "react";

import { JobPicker } from "@/components/JobPicker";
import { wasAutoEnded } from "@/lib/mileageTrip";
import type { PlaceMatch } from "@/lib/mileagePlace";
import { Banner, Button, Card, Dialog, Input, Label, Select, Textarea } from "@/components/ui";
import {
  fmtDuration,
  isLatLng,
  isoDate,
  jobRefLabel,
  today,
  type Employee,
  type JobRef,
  type Summary,
  type TripResult,
} from "./mileageModel";

// The quiet line under From/To that says which job or place the words named.
export function PlaceHint({ match }: { match: PlaceMatch }) {
  if (match.kind === "named") {
    return (
      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
        → {match.label}
        {match.address ? ` · ${match.address}` : " · no address in JobTread"}
      </p>
    );
  }
  if (match.kind === "ambiguous") {
    return <p className="mt-1 text-xs text-warn">Fits {match.jobs.length} jobs. Type more of the name.</p>;
  }
  return null;
}

// Static route map for a trip, served through our key-hiding proxy. Renders null
// unless both endpoints are valid coordinates (so manual entries show no map).
// If the image fails (e.g. the Maps Static API isn't enabled / allowed on the
// key), show a readable notice with a link that surfaces Google's actual error
// rather than a silent broken-image icon.
function TripMap({
  start,
  end,
  polyline,
  className = "",
}: {
  start: string;
  end: string;
  polyline?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (!isLatLng(start) || !isLatLng(end)) return null;

  const p = new URLSearchParams({ start, end, size: "600x280" });
  // A very long route line would blow the URL length limit — fall back to a
  // straight start→end line rather than failing the whole image.
  if (polyline && polyline.length <= 8000) p.set("path", polyline);
  const src = `/api/mileage/map?${p.toString()}`;

  if (failed) {
    return (
      <div
        className={`rounded-control border border-dashed border-neutral-300 px-4 py-5 text-center text-xs text-neutral-500 dark:border-neutral-700 ${className}`}
      >
        Map unavailable.{" "}
        <a href={src} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
          See why
        </a>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="Trip route map"
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

// The picture on the full screen map's info card: a close view of the spot.
// Drops out (no empty box) when the image cannot load.
export function MapCardPicture({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="Close view of this spot"
      onError={() => setFailed(true)}
      className="h-32 w-full bg-neutral-100 object-cover dark:bg-neutral-800"
    />
  );
}

export function TripSummary({ summary }: { summary: Summary }) {
  return (
    <>
      <Card className="text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Trip logged</p>
        <div className="mt-1 text-4xl font-bold tabular-nums">
          {summary.miles == null ? "—" : summary.miles} <span className="text-lg font-semibold">mi</span>
        </div>
        {summary.durationMin > 0 && (
          <p className="mt-1 text-sm text-neutral-500">
            {fmtDuration(summary.durationMin)} driving
            {summary.stops > 0 ? ` · ${summary.stops} stop${summary.stops === 1 ? "" : "s"}` : ""}
          </p>
        )}
      </Card>

      {summary.warning && <Banner tone="warning">{summary.warning}</Banner>}

      {isLatLng(summary.startLatLng) && isLatLng(summary.endLatLng) && (
        <TripMap
          start={summary.startLatLng}
          end={summary.endLatLng}
          polyline={summary.polyline}
          className="w-full rounded-card border border-line"
        />
      )}

      <Card className="space-y-2 text-sm">
        {summary.startAddress && <Row label="From" value={summary.startAddress} />}
        {summary.via && <Row label="Via" value={summary.via} />}
        {summary.endAddress && <Row label="To" value={summary.endAddress} />}
        {summary.jobLabel && <Row label="Job" value={summary.jobLabel} />}
        {summary.purpose && <Row label="Purpose" value={summary.purpose} />}
      </Card>
    </>
  );
}

// Edit one logged trip: date, job, purpose, miles, From and To. Only the
// fields that changed are sent; Apps Script stamps Edited By / Edited At.
export function TripEditDialog({
  trip,
  jobs,
  onClose,
  onSaved,
}: {
  trip: Record<string, string>;
  jobs: JobRef[];
  onClose: () => void;
  onSaved: (trip: Record<string, string>) => void;
}) {
  const orig = {
    date: isoDate(trip["Date"] ?? ""),
    jobId: trip["Job ID"] ?? "",
    jobLabel: trip["Job"] ?? "",
    purpose: trip["Purpose"] ?? "",
    miles: trip["Miles"] ?? "",
    startAddress: trip["Start Address"] ?? "",
    endAddress: trip["End Address"] ?? "",
  };
  const [date, setDate] = useState(orig.date);
  const [jobId, setJobId] = useState(orig.jobId);
  const [jobLabel, setJobLabel] = useState(orig.jobLabel);
  const [purpose, setPurpose] = useState(orig.purpose);
  const [miles, setMiles] = useState(orig.miles);
  const [from, setFrom] = useState(orig.startAddress);
  const [to, setTo] = useState(orig.endAddress);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A GPS trip's miles came from Google's route; say so before they change.
  const gps = isLatLng(`${trip["Start Lat"]},${trip["Start Lng"]}`);
  // A round trip's To is in the Via column; its End Address is the start again.
  const roundTrip = !!trip["Via"] && !gps && orig.startAddress === orig.endAddress;

  function pickJob(id: string) {
    setJobId(id);
    const j = jobs.find((x) => x.id === id);
    setJobLabel(j ? jobRefLabel(j) : "");
  }

  async function save() {
    setError("");
    const fields: Record<string, string | number> = {};
    if (date !== orig.date) {
      if (!date) return setError("Pick a date.");
      fields.date = date;
    }
    if (jobId !== orig.jobId || jobLabel !== orig.jobLabel) {
      fields.jobId = jobId;
      fields.jobLabel = jobLabel;
    }
    if (purpose.trim() !== orig.purpose) fields.purpose = purpose.trim();
    if (miles.trim() !== orig.miles) {
      const m = Number(miles);
      if (!Number.isFinite(m) || m <= 0) return setError("Enter the miles driven (a number greater than 0).");
      fields.miles = m;
    }
    if (from.trim() !== orig.startAddress) fields.startAddress = from.trim();
    if (!roundTrip && to.trim() !== orig.endAddress) fields.endAddress = to.trim();
    if (!Object.keys(fields).length) return onClose();

    setBusy(true);
    try {
      const res = await fetch("/api/mileage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId: trip["TripID"], clientKey: trip["Client Key"] ?? "", fields }),
      });
      const json = (await res.json()) as { ok?: boolean; trip?: Record<string, string>; error?: string };
      if (!res.ok || json.ok === false || !json.trip) {
        setError(json.error || "Could not save the change.");
        return;
      }
      onSaved(json.trip);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the change.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      title="Edit trip"
      description={trip["Driver"] ? `Logged by ${trip["Driver"]}` : undefined}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <Label htmlFor="mlg-edit-date">Date</Label>
          <Input id="mlg-edit-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <Label>Job</Label>
          <div className="flex">
            <JobPicker
              value={jobId}
              jobs={jobs.length ? jobs : undefined}
              onChange={pickJob}
              fallbackLabel={jobLabel}
              allLabel={!jobId && jobLabel ? jobLabel : "No job"}
              allDescription="Leave this trip unassigned"
            />
          </div>
        </div>
        <div>
          <Label htmlFor="mlg-edit-miles">Miles</Label>
          <Input
            id="mlg-edit-miles"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.1"
            value={miles}
            onChange={(e) => setMiles(e.target.value)}
          />
          {gps && (
            <p className="mt-1 text-xs text-neutral-500">Google figured these miles from the GPS route.</p>
          )}
        </div>
        <div>
          <Label htmlFor="mlg-edit-from">From</Label>
          <Input id="mlg-edit-from" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        {roundTrip ? (
          <p className="text-xs text-neutral-500">Round trip via {trip["Via"]}.</p>
        ) : (
          <div>
            <Label htmlFor="mlg-edit-to">To</Label>
            <Input id="mlg-edit-to" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        )}
        <div>
          <Label htmlFor="mlg-edit-purpose">Purpose</Label>
          <Textarea id="mlg-edit-purpose" rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </div>
        {error && <Banner tone="error">{error}</Banner>}
      </div>
    </Dialog>
  );
}

export function AddMilesDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [driver, setDriver] = useState("");
  const [miles, setMiles] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key] = useState(() => crypto.randomUUID());

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => r.json())
      .then((j) => setEmployees(j.employees ?? []))
      .catch(() => setError("Could not load employees."));
  }, []);

  async function save() {
    setError("");
    const m = Number(miles);
    if (!driver) return setError("Pick an employee.");
    if (!Number.isFinite(m) || m <= 0) return setError("Enter the miles driven (a number greater than 0).");
    setBusy(true);
    try {
      const res = await fetch("/api/mileage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manual: true, miles: m, date: today(), driver, clientKey: key }),
      });
      const json: TripResult = await res.json();
      if (!res.ok || json.ok === false) return setError(json.error || "Could not save the miles.");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the miles.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      title="Add miles"
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <Label htmlFor="mlg-add-driver">Employee</Label>
          <Select id="mlg-add-driver" value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="">Select an employee</option>
            {employees.map((e) => (
              <option key={e.id || e.name} value={e.name}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="mlg-add-miles">Miles</Label>
          <Input
            id="mlg-add-miles"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.1"
            value={miles}
            onChange={(e) => setMiles(e.target.value)}
          />
        </div>
        {error && <Banner tone="error">{error}</Banner>}
      </div>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 text-xs font-semibold uppercase tracking-wide text-neutral-500">{label}</span>
      <span className="min-w-0 flex-1">{value}</span>
    </div>
  );
}

// One row in the logged-miles list.
export function TripRow({
  t,
  showDriver,
  onEdit,
}: {
  t: Record<string, string>;
  showDriver: boolean;
  onEdit: () => void;
}) {
  const [showMap, setShowMap] = useState(false);
  const manual = (t["Distance Source"] || "").toLowerCase() === "manual";
  const stops = Number(t["Stops"]) || 0;
  // Route incl. any marked stops: start → via → end.
  const fromTo = [t["Start Address"], t["Via"], t["End Address"]].filter(Boolean).join(" → ");
  const start = `${t["Start Lat"]},${t["Start Lng"]}`;
  const end = `${t["End Lat"]},${t["End Lng"]}`;
  const hasRoute = isLatLng(start) && isLatLng(end);
  return (
    <li className="rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold">
            {t["Date"] || "—"}
            {showDriver && t["Driver"] ? ` · ${t["Driver"]}` : ""}
          </div>
          {t["Job"] && <div className="truncate text-xs text-neutral-500">{t["Job"]}</div>}
          {t["Purpose"] && <div className="truncate text-xs text-neutral-500">{t["Purpose"]}</div>}
          {fromTo && <div className="mt-0.5 truncate text-xs text-neutral-400">{fromTo}</div>}
          <div className="mt-1 flex gap-4">
            <button
              type="button"
              onClick={onEdit}
              className="min-h-8 text-xs font-semibold text-accent underline-offset-2 hover:underline dark:text-accent-soft"
            >
              Edit
            </button>
            {hasRoute && (
              <button
                type="button"
                onClick={() => setShowMap((v) => !v)}
                className="min-h-8 text-xs font-semibold text-accent underline-offset-2 hover:underline dark:text-accent-soft"
              >
                {showMap ? "Hide map" : "View map"}
              </button>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-sm font-bold tabular-nums">
            {t["Miles"] || "—"}
            {wasAutoEnded(t["Purpose"]) ? "*" : ""} mi
          </div>
          {wasAutoEnded(t["Purpose"]) && (
            <div className="text-[10px] uppercase tracking-wide text-neutral-400">ended on its own</div>
          )}
          {stops > 0 && (
            <div className="text-[10px] text-neutral-400">
              {stops} stop{stops === 1 ? "" : "s"}
            </div>
          )}
          {manual && (
            <div className="text-[10px] uppercase tracking-wide text-neutral-400">manual</div>
          )}
          {t["Edited At"] && (
            <div className="text-[10px] uppercase tracking-wide text-neutral-400">edited</div>
          )}
        </div>
      </div>
      {hasRoute && showMap && (
        <TripMap
          start={start}
          end={end}
          polyline={t["Polyline"]}
          className="mt-3 w-full rounded-control border border-line"
        />
      )}
    </li>
  );
}
