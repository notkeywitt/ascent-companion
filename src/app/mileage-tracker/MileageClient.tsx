"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import dynamic from "next/dynamic";

import { ChipScroller, Dialog, FilterChip } from "@/components/ui";
import { weekStart } from "@/lib/timeEntryDates";
import { JobPicker } from "@/components/JobPicker";
import type { MapJob } from "@/lib/lopezMap";
import type { MapMark, MapPick, MapTrip } from "@/components/LopezMap";
import type { KnownPlacePoint } from "@/lib/knownPlacePoints";
import {
  AUTO_END_MINUTES,
  autoEndPurpose,
  clearLocalTrip,
  clearServerTrip,
  downsample,
  fetchServerTrip,
  isStale,
  msUntilAutoEnd,
  pickTrip,
  pushTrip,
  readLocalTrip,
  wasAutoEnded,
  writeLocalTrip,
  type ActiveTrip,
  type TripPoint,
} from "@/lib/mileageTrip";
import {
  SAVE_EVENT,
  flushOutbox,
  pendingSave,
  queueSave,
  removeSave,
  sendSave,
  type SaveEvent,
  type SaveReply,
} from "@/lib/mileageOutbox";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import { tripMiles } from "@/lib/mileageRoute";
import { nearestSite } from "@/lib/nearestSite";
import { setUrlParam } from "@/lib/urlParam";
import { placeLabel, resolvePlace, type PlaceMatch } from "@/lib/mileagePlace";
import { PlaceInput } from "./PlaceInput";
import {
  Banner,
  Card,
  Button,
  EmptyState,
  Input,
  Label,
  Loading,
  PageHeader,
  Segmented,
  Select,
  Textarea,
  Toggle,
} from "@/components/ui";

/**
 * /mileage-tracker — one tap to start a trip, one tap to end it.
 *
 * A browser PWA can't track GPS in the background (the page is suspended once
 * the phone locks), so this captures the START point + time on the first tap and
 * the END point + time on the second; /api/mileage turns the two endpoints into
 * driving miles + street addresses via Google Directions and logs the trip to
 * the Project Database "Mileage" tab.
 *
 * THE OPEN TRIP IS SAVED IN TWO PLACES — localStorage on the phone, and the
 * companion DB behind it (`/api/mileage/active`). That is what lets the driver
 * lock the phone, close the app, or even swap to another device between the two
 * taps and still finish the trip. See src/lib/mileageTrip.ts for the model.
 *
 * THE FINISHED TRIP IS KEPT TOO, until the server confirms it. End writes the
 * save to the phone's outbox, then sends it with `keepalive`; the app sends it
 * again on its next open if no reply came (src/lib/mileageOutbox.ts). So the
 * driver can leave this screen, or close the app, right after End.
 */

// The island map carries the coastline and road paths; load it on its own.
const LopezMap = dynamic(() => import("@/components/LopezMap").then((m) => m.LopezMap), {
  ssr: false,
  loading: () => <div className="h-full" />,
});

interface Employee {
  name: string;
  position: string;
  id: string;
  email?: string;
}

interface JobRef {
  id: string;
  name: string;
  customer?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  phase?: string | null;
}

interface Project {
  id: string;
  label: string;
  lat: number | null;
  lng: number | null;
}

type MileageTab = "record" | "manual" | "history";

interface StartFix {
  startLat: number;
  startLng: number;
  startTime: string; // ISO
}

type Waypoint = TripPoint;

interface Summary {
  miles: number | null;
  startAddress: string;
  endAddress: string;
  via: string;
  stops: number;
  durationMin: number;
  jobLabel: string;
  purpose: string;
  startLatLng: string; // "lat,lng" for the route map
  endLatLng: string;
  polyline: string;
  warning?: string;
}

interface TripResult {
  ok?: boolean;
  tripId?: string;
  miles?: number | null;
  date?: string;
  startAddress?: string;
  endAddress?: string;
  via?: string;
  stops?: number;
  polyline?: string;
  warning?: string;
  error?: string;
}

// A job site farther from the GPS fix than this is not "nearest".
const MAX_SITE_KM = 1;

// Where this device's last hand-entered trip started. It is the From field's
// default next time — most drives start at the shop or at home.
const LS_LAST_FROM = "mileage.lastFrom";

function readLastFrom(): string {
  try {
    return localStorage.getItem(LS_LAST_FROM) ?? "";
  } catch {
    return "";
  }
}

function saveLastFrom(place: string) {
  if (!place || isLatLng(place.replace(/\s+/g, ""))) return;
  try {
    localStorage.setItem(LS_LAST_FROM, place);
  } catch {}
}

/** A job's street address without Google's trailing ", USA". */
// A From/To field's text as Google should route it: a named job becomes its
// address. An ambiguous name or a job with no address is an error to show.
function routeTarget(field: string, text: string, match: PlaceMatch): { place: string; error: string } {
  if (match.kind === "ambiguous") {
    const names = match.jobs.slice(0, 4).map(placeLabel).join("; ");
    return { place: "", error: `${field}: "${text.trim()}" fits ${match.jobs.length} jobs (${names}). Type more of the name.` };
  }
  if (match.kind === "named" && !match.address) {
    return { place: "", error: `${field}: ${match.label} has no address in JobTread. Type the address instead.` };
  }
  return { place: match.kind === "named" ? match.address : text.trim(), error: "" };
}

// What the trip log records: a named place reads "Shop — 4223 Center Rd, …".
function savedPlace(text: string, match: PlaceMatch): string {
  if (match.kind !== "named") return text.trim();
  return match.address ? `${match.label} — ${match.address}` : match.label;
}

// The quiet line under From/To that says which job or place the words named.
function PlaceHint({ match }: { match: PlaceMatch }) {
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

const jobAddr = (j: JobRef | null | undefined) => (j?.address ?? "").replace(/,\s*USA$/i, "").trim();

// Auto-tracking: drop a breadcrumb only when it's this far from the last one (km)
// — filters GPS jitter and idling. The Routes API caps intermediates at 25, so
// we downsample the trail to this many before requesting the route.
const TRAIL_MIN_GAP_KM = 0.08;
const MAX_INTERMEDIATES = 23;

// How long to sit on a change before mirroring the open trip to the server, and
// the longest the debounce may hold it back while breadcrumbs keep arriving.
const SERVER_DEBOUNCE_MS = 4000;
const SERVER_MAX_WAIT_MS = 45000;

// Great-circle distance in km — reused from the tools page to label the nearest
// job site (display only; the billed miles come from Google Directions).
function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function getPosition(opts: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This device can't share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, opts);
  });
}

/**
 * The fix for a trip endpoint, in two attempts. First ask for a fresh
 * high-accuracy one. If the phone cannot produce it in time — a metal shop, a
 * garage, a canyon, a cold GPS chip — fall back to a coarse fix up to a minute
 * old rather than losing the whole trip. A DENIED permission is never retried:
 * that is an answer, not a timeout.
 */
async function getTripFix(): Promise<GeolocationPosition> {
  try {
    return await getPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  } catch (e) {
    if ((e as GeolocationPositionError)?.code === 1) throw e;
    return getPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
  }
}

function geoError(e: unknown): string {
  const err = e as GeolocationPositionError | Error | undefined;
  if (err && "code" in err) {
    if (err.code === 1) return "Location permission was denied. Allow location for this site, then try again.";
    if (err.code === 2) return "Location is unavailable right now — move to open sky and try again.";
    if (err.code === 3) return "Getting your location timed out — try again.";
  }
  return err instanceof Error ? err.message : "Could not get your location.";
}

function fmtDuration(min: number): string {
  if (!Number.isFinite(min) || min < 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m} min`;
}

const jobRefLabel = (j: JobRef) => (j.customer ? `${j.customer} - ${j.name}` : j.name);

const LATLNG_RE = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/;
const isLatLng = (s: string) => LATLNG_RE.test(s);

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
function MapCardPicture({ src }: { src: string }) {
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

// Local date as YYYY-MM-DD for the manual-entry <input type="date"> default.
function today(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// The Record tab's one-tap purposes, under the Purpose box.
const PURPOSE_CHIPS = ["Material pickup", "Site visit", "Shop", "Dump run"];

// Current month as YYYY-MM for the history month dropdown default.
function thisMonth(): string {
  return today().slice(0, 7);
}

// A stable per-trip key so a save that's retried (e.g. after a dropped signal)
// doesn't create a duplicate — the server dedupes on it.
function genKey(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {}
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function MileageClient({
  sessionUser,
  initialDriver,
  initialJobs,
  knownPlaces = [],
}: {
  sessionUser: { name: string; email: string };
  /** The crew's regular stops as map points (lib/knownPlacePoints). */
  knownPlaces?: KnownPlacePoint[];
  /** The roster name from the cached sign-in link; "" sends the client to the roster. */
  initialDriver: string;
  initialJobs: JobRef[];
}) {
  // The page's three tabs, as on the time page: record a trip, log one by
  // hand, or see (and edit) the logged trips. `phase` is the Record tab's own
  // state, so a trip under way keeps tracking while another tab is open.
  const [tab, setTab] = useState<MileageTab>("record");
  const [mapFull, setMapFull] = useState(false);
  /** Phone only: the map at its full strip height, not the short one it starts at. */
  const [mapOpen, setMapOpen] = useState(false);
  // The dot tapped on the full screen map (its info card).
  const [picked, setPicked] = useState<MapPick | null>(null);
  // "saving": End was tapped and the save sits in the outbox until confirmed.
  const [phase, setPhase] = useState<"idle" | "active" | "saving" | "done">("idle");
  // Why the save has not landed yet ("" while it is simply in flight).
  const [saveErr, setSaveErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Reference data.
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [jobs, setJobs] = useState<JobRef[]>(initialJobs);
  const [projects, setProjects] = useState<Project[]>([]);
  // The roster read has settled (loaded or failed) — the driver waits on it.
  // Settled from the start when the server already knew the driver.
  const [employeesLoaded, setEmployeesLoaded] = useState(!!initialDriver);

  // Trip fields (kept across idle/active so a mid-trip edit sticks).
  const [driver, setDriver] = useState(initialDriver);
  const [jobId, setJobId] = useState("");
  const [jobLabel, setJobLabel] = useState("");
  const [purpose, setPurpose] = useState("");

  const [start, setStart] = useState<StartFix | null>(null);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]); // stops the driver marked
  const [trail, setTrail] = useState<Waypoint[]>([]); // auto-tracked breadcrumbs
  const trackWatchRef = useRef<number | null>(null);
  const [addingStop, setAddingStop] = useState(false);
  const [tripKey, setTripKey] = useState(""); // idempotency key for the active GPS trip
  const [nowMs, setNowMs] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  // The open trip came back from the companion DB, not from this phone — the
  // driver started it somewhere else (or this browser was cleared).
  const [restoredElsewhere, setRestoredElsewhere] = useState(false);
  // Both copies of the open trip have been read (the server's may still have
  // lost to this phone's). The field Home's Stop trip waits for it.
  const [restored, setRestored] = useState(false);
  // True once the driver has acted on this page, so a slow server restore can
  // never overwrite a trip they just started.
  const actedRef = useRef(false);
  // When the open trip was last mirrored to the server, so a long drive still
  // gets a backup instead of resetting the debounce on every breadcrumb.
  const lastPushRef = useRef(0);

  // Manual entry (no GPS — a forgotten or after-the-fact trip).
  const [miles, setMiles] = useState("");
  // The hand-entered trip just saved; the By hand tab shows it until "Add more".
  const [manualSummary, setManualSummary] = useState<Summary | null>(null);
  const [manualDate, setManualDate] = useState(today());
  const [manualKey, setManualKey] = useState(""); // idempotency key for a manual save
  // Optional From/To: Google figures the miles from them (/api/mileage/route-miles).
  const [fromPlace, setFromPlace] = useState("");
  const [toPlace, setToPlace] = useState("");
  const [roundTrip, setRoundTrip] = useState(true);
  // The one-way route miles from the last lookup. Null once the driver types
  // the miles or changes a place, so the round-trip switch never overwrites them.
  const [oneWay, setOneWay] = useState<number | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [hereBusy, setHereBusy] = useState(false);
  const jobByHandRef = useRef(false); // the person picked the Job themselves
  const lookupSeq = useRef(0);
  const lookedKeyRef = useRef("");
  const [routeErr, setRouteErr] = useState("");
  // The To that a job pick filled in, so a later job pick may replace it but
  // never replaces an address the driver typed.
  const autoToRef = useRef("");

  // A trip that ended where it began (0 miles). The driver names the
  // destination; we log the round trip from the start point to it.
  const [loopEnd, setLoopEnd] = useState<{ lat: number; lng: number } | null>(null);
  const [loopDest, setLoopDest] = useState("");
  const [loopErr, setLoopErr] = useState("");

  // History view. isAdmin/users come from the server (which enforces access).
  const [trips, setTrips] = useState<Record<string, string>[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [users, setUsers] = useState<string[]>([]);
  const [filterUser, setFilterUser] = useState("");
  const [filterMonth, setFilterMonth] = useState(thisMonth());
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyErr, setHistoryErr] = useState("");
  // The logged trip open in the edit dialog.
  const [editing, setEditing] = useState<Record<string, string> | null>(null);
  const [adding, setAdding] = useState(false);

  // Admin-only monthly PDF report.
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfErr, setPdfErr] = useState("");
  const [draftUrl, setDraftUrl] = useState("");
  const [draftErr, setDraftErr] = useState("");

  // Put a saved open trip back on screen — the same code path for the local copy
  // and the server one.
  const applyTrip = useCallback((t: ActiveTrip) => {
    setStart({ startLat: t.startLat, startLng: t.startLng, startTime: t.startTime });
    if (t.driver) setDriver(t.driver);
    setJobId(t.jobId);
    setJobLabel(t.jobLabel);
    setPurpose(t.purpose);
    setWaypoints(t.waypoints);
    setTrail(t.trail);
    setTripKey(t.tripKey || genKey());
    setPhase("active");
    setTab("record");
  }, []);

  // --- Load reference data + restore an in-progress trip on mount. ----------
  // The server page sends the driver and the jobs; each fetch here is only the
  // fallback for what it could not supply (no cached link, a failed jobs read).
  useEffect(() => {
    if (!initialDriver) {
      (async () => {
        try {
          const res = await fetch("/api/employees");
          const json = await res.json();
          if (res.ok && json.ok !== false) setEmployees(json.employees ?? []);
        } catch {
        } finally {
          setEmployeesLoaded(true);
        }
      })();
    }
    if (!initialJobs.length) {
      fetch("/api/jobs?withPhase=1")
        .then((r) => r.json())
        .then((j) => setJobs(j.jobs ?? []))
        .catch(() => {});
    }

    // The phone's own copy first — it is synchronous, so a reopened app shows the
    // trip in progress before any network call.
    const local = readLocalTrip();
    if (local) applyTrip(local);
    // End was tapped but the save was never confirmed: it is still sending.
    if (local && pendingSave(local.tripKey)) setPhase("saving");

    // Then the server's copy, which is what survives a cleared browser and what
    // carries a trip started on another device. It only wins when it started
    // later than the local one, and never over a trip started here since.
    (async () => {
      const server = await fetchServerTrip();
      if (!server || actedRef.current) return;
      if (pickTrip(local, server) !== server) return;
      if (pendingSave(server.tripKey)) return; // already ended; the outbox holds it
      applyTrip(server);
      // The server copy only wins when it started later, so it always came from
      // somewhere other than this browser's current copy.
      setRestoredElsewhere(true);
    })().finally(() => setRestored(true));
  }, [applyTrip, initialDriver, initialJobs]);

  // The job sites, for the "near X" line on a trip under way. That line is the
  // only reader, and the read ends at Apps Script, so it waits for a trip.
  const projectsAsked = useRef(false);
  useEffect(() => {
    if (phase !== "active" || projectsAsked.current) return;
    projectsAsked.current = true;
    fetch("/api/tool-tracker")
      .then((r) => r.json())
      .then((j) => setProjects(j.projects ?? []))
      .catch(() => {});
  }, [phase]);

  // The driver is ALWAYS the signed-in person (owner, 2026-09-30 — the picker
  // is gone). Matched to the roster by email, then name, so the trip carries
  // the roster name the history and the monthly PDF group by; a person not on
  // the roster is recorded under their sign-in name. A restored trip keeps the
  // driver it was started with (applyTrip sets it first).
  useEffect(() => {
    if (driver || !employeesLoaded) return;
    const email = sessionUser.email.trim().toLowerCase();
    const name = sessionUser.name.trim().toLowerCase();
    const signedIn =
      (email && employees.find((e) => (e.email ?? "").trim().toLowerCase() === email)) ||
      (name && employees.find((e) => e.name.trim().toLowerCase() === name));
    const who = signedIn ? signedIn.name : sessionUser.name.trim() || sessionUser.email.trim();
    if (who) setDriver(who);
  }, [employees, employeesLoaded, sessionUser, driver]);

  // The open trip as one object — what both copies below store.
  const currentTrip = useMemo<ActiveTrip | null>(() => {
    if (phase !== "active" || !start) return null;
    return {
      tripKey,
      startLat: start.startLat,
      startLng: start.startLng,
      startTime: start.startTime,
      driver,
      jobId,
      jobLabel,
      purpose,
      waypoints,
      trail,
      savedAt: new Date().toISOString(),
    };
  }, [phase, start, driver, jobId, jobLabel, purpose, waypoints, trail, tripKey]);

  // COPY 1 — localStorage, on every change. Synchronous and offline, so a
  // force-quit or a locked phone with no signal still leaves the trip on disk.
  useEffect(() => {
    if (currentTrip) writeLocalTrip(currentTrip);
  }, [currentTrip]);

  // COPY 2 — the companion DB, behind a debounce. A driving trail changes every
  // few seconds, so the debounce is capped: past SERVER_MAX_WAIT_MS the next
  // change is mirrored at once instead of waiting for the trail to go quiet.
  useEffect(() => {
    if (!currentTrip) return;
    const wait = Date.now() - lastPushRef.current > SERVER_MAX_WAIT_MS ? 0 : SERVER_DEBOUNCE_MS;
    const id = setTimeout(() => {
      lastPushRef.current = Date.now();
      void pushTrip(currentTrip);
    }, wait);
    return () => clearTimeout(id);
  }, [currentTrip]);

  // Flush the backup the moment the app is backgrounded or closed — the exact
  // moment the debounce above would otherwise be cancelled mid-flight.
  useEffect(() => {
    if (!currentTrip) return;
    const flush = () => {
      lastPushRef.current = Date.now();
      void pushTrip(currentTrip, { beacon: true });
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, [currentTrip]);

  // Tick the elapsed clock while a trip is active.
  useEffect(() => {
    if (phase !== "active") return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);

  // Auto-track the route: record breadcrumbs continuously while the app is open
  // and the screen is on. The browser suspends this when the phone locks / the
  // app is backgrounded (pausing the trail), and resumes when it's reopened —
  // and each time the app becomes visible we also grab a fresh point, so simply
  // reopening the app updates the route without tapping "Add a stop."
  useEffect(() => {
    if (phase !== "active") return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    const append = (lat: number, lng: number) => {
      setTrail((prev) => {
        const last = prev[prev.length - 1];
        const anchor = last ?? (start ? { lat: start.startLat, lng: start.startLng } : null);
        if (anchor && haversineKm(anchor, { lat, lng }) < TRAIL_MIN_GAP_KM) return prev;
        return [...prev, { lat, lng, time: new Date().toISOString() }];
      });
    };

    trackWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        if (document.visibilityState === "visible") append(pos.coords.latitude, pos.coords.longitude);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      navigator.geolocation.getCurrentPosition(
        (pos) => append(pos.coords.latitude, pos.coords.longitude),
        () => {},
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
      );
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (trackWatchRef.current != null) navigator.geolocation.clearWatch(trackWatchRef.current);
      trackWatchRef.current = null;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [phase, start]);

  const nearestToStart = useMemo(() => {
    if (!start) return null;
    const scored = projects
      .filter((p) => p.lat != null && p.lng != null)
      .map((p) => ({ p, d: haversineKm({ lat: start.startLat, lng: start.startLng }, { lat: p.lat as number, lng: p.lng as number }) }))
      .sort((a, b) => a.d - b.d);
    return scored.length && scored[0].d < 2 ? scored[0].p.label : null;
  }, [start, projects]);

  const elapsed = start ? fmtDuration(Math.max(0, Math.round((nowMs - new Date(start.startTime).getTime()) / 60000))) : "";

  function onPickJob(id: string) {
    jobByHandRef.current = true;
    setJobId(id);
    const j = jobs.find((x) => x.id === id);
    setJobLabel(j ? jobRefLabel(j) : "");
  }

  async function startTrip() {
    setErr("");
    setBusy(true);
    actedRef.current = true;
    try {
      const pos = await getTripFix();
      const trip: ActiveTrip = {
        tripKey: genKey(),
        startLat: pos.coords.latitude,
        startLng: pos.coords.longitude,
        startTime: new Date().toISOString(),
        driver,
        jobId,
        jobLabel,
        purpose,
        waypoints: [],
        trail: [],
        savedAt: new Date().toISOString(),
      };
      // Both copies are written HERE, at the tap — not left to the mirror effect.
      // A driver who taps Start and pockets the phone has already left.
      writeLocalTrip(trip);
      lastPushRef.current = Date.now();
      void pushTrip(trip);
      setRestoredElsewhere(false);
      setStart({ startLat: trip.startLat, startLng: trip.startLng, startTime: trip.startTime });
      setWaypoints([]);
      setTrail([]);
      setTripKey(trip.tripKey);
      setPhase("active");
    } catch (e) {
      setErr(geoError(e));
    } finally {
      setBusy(false);
    }
  }

  // Mark a stop mid-trip. Captures the current point; the whole route
  // (start → stops → end) is computed as one trip when you tap End.
  async function addWaypoint() {
    setErr("");
    setAddingStop(true);
    setBusy(true);
    try {
      const pos = await getTripFix();
      setWaypoints((w) => [
        ...w,
        { lat: pos.coords.latitude, lng: pos.coords.longitude, time: new Date().toISOString() },
      ]);
    } catch (e) {
      setErr(geoError(e));
    } finally {
      setBusy(false);
      setAddingStop(false);
    }
  }

  // Put the finished trip in the outbox, then send it. The outbox keeps it until
  // the server confirms, so leaving this screen now no longer loses it.
  function submitSave(body: Record<string, unknown>) {
    const entry = queueSave(tripKey, body);
    setSaveErr("");
    setLoopEnd(null);
    setPhase("saving");
    void sendSave(entry);
  }

  // Every send of this trip's save ends here: sent from this page, or by the
  // app-wide outbox (components/MileageOutbox.tsx) on a later open.
  useEffect(() => {
    if (phase !== "saving") return;
    const onSave = (e: Event) => {
      const ev = (e as CustomEvent<SaveEvent>).detail;
      if (!ev || ev.key !== tripKey) return;
      if (ev.outcome === "ok") {
        setSummary(summaryFrom(ev.body, ev.reply));
        setRestoredElsewhere(false);
        setStart(null);
        setSaveErr("");
        setPhase("done");
      } else if (ev.outcome === "drop") {
        setPhase("active");
        setErr(ev.reply.error || "Could not save the trip. Your start point is still saved — try End again.");
      } else {
        setSaveErr(ev.reply.busy ? "" : ev.reply.error || "Not sent yet.");
      }
    };
    window.addEventListener(SAVE_EVENT, onSave);
    // Keep trying while the screen is open; a send in flight is not repeated.
    const id = setInterval(() => void flushOutbox(), 10_000);
    return () => {
      window.removeEventListener(SAVE_EVENT, onSave);
      clearInterval(id);
    };
  }, [phase, tripKey]);

  function retrySave() {
    const entry = pendingSave(tripKey);
    if (!entry) return;
    setSaveErr("");
    void sendSave(entry);
  }

  // Give up on this save and go back to the open trip, to End it again.
  function discardSave() {
    removeSave(tripKey);
    setSaveErr("");
    setPhase("active");
  }

  // `auto`: the trip has been open an hour and ends on its own. If the app was
  // closed at the hour, the last point it recorded away from the start is the
  // end (the phone may have driven on since); otherwise a fresh fix, falling
  // back to that point. Its purpose gets the asterisk so the office checks it.
  async function endTrip(opts: { auto?: boolean } = {}) {
    if (!start) return;
    const auto = !!opts.auto;
    setErr("");
    setBusy(true);
    try {
      const home = { lat: start.startLat, lng: start.startLng };
      const recorded = [...waypoints, ...trail]
        .filter((p) => haversineKm(home, p) >= TRAIL_MIN_GAP_KM)
        .sort((a, b) => a.time.localeCompare(b.time));
      const lastPoint = recorded[recorded.length - 1];
      const lateMs = Date.now() - (Date.parse(start.startTime) + AUTO_END_MINUTES * 60_000);
      let here: { lat: number; lng: number };
      let endTime = new Date().toISOString();
      if (auto && lastPoint && lateMs > 5 * 60_000) {
        here = { lat: lastPoint.lat, lng: lastPoint.lng };
        endTime = lastPoint.time || endTime;
      } else {
        try {
          const pos = await getTripFix();
          here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        } catch (e) {
          if (!auto || !lastPoint) throw e;
          here = { lat: lastPoint.lat, lng: lastPoint.lng };
          endTime = lastPoint.time || endTime;
        }
      }
      // Ended where it began, and never moved: Google would return 0 miles.
      // Ask for the destination instead of saving an empty trip. A trip ending
      // on its own that never moved stays open for the driver to end.
      const stayed = haversineKm(home, here) < TRAIL_MIN_GAP_KM && recorded.length === 0;
      if (stayed) {
        if (auto) return;
        setLoopDest("");
        setLoopErr("");
        setLoopEnd(here);
        return;
      }
      // Route-shaping points = marked stops + auto trail, in travel (time) order,
      // downsampled to fit the Routes API's intermediate cap.
      const routePoints = downsample(
        [...waypoints, ...trail].sort((a, b) => a.time.localeCompare(b.time)),
        MAX_INTERMEDIATES,
      ).map((w) => ({ lat: w.lat, lng: w.lng }));
      submitSave({
        startLat: start.startLat,
        startLng: start.startLng,
        startTime: start.startTime,
        endLat: here.lat,
        endLng: here.lng,
        endTime,
        waypoints: routePoints,
        stopPoints: waypoints.map((w) => ({ lat: w.lat, lng: w.lng })), // marked stops → Via
        stops: waypoints.length, // only explicitly-marked stops count as "stops"
        driver,
        jobId,
        jobLabel,
        purpose: auto ? autoEndPurpose(purpose) : purpose.trim(),
        clientKey: tripKey,
      });
    } catch (e) {
      setErr(geoError(e));
    } finally {
      setBusy(false);
    }
  }

  // Save a zero-mile trip as a round trip: start point → destination → start point.
  async function saveLoop() {
    if (!start || !loopEnd) return;
    setLoopErr("");
    const dest = routeTarget("Destination", loopDest, loopMatch);
    if (!loopDest.trim()) {
      setLoopErr("Type or pick a destination.");
      return;
    }
    if (dest.error) {
      setLoopErr(dest.error);
      return;
    }
    setBusy(true);
    try {
      const rr = await fetch("/api/mileage/route-miles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: `${start.startLat},${start.startLng}`, to: dest.place }),
      });
      const route = (await rr.json()) as { ok?: boolean; oneWayMiles?: number; startAddress?: string; error?: string };
      if (!rr.ok || !route.ok || route.oneWayMiles == null) {
        setLoopErr(route.error || "Could not get the miles. Check the destination and try again.");
        return;
      }
      const total = tripMiles(route.oneWayMiles, true);
      const from = route.startAddress || `${start.startLat.toFixed(5)},${start.startLng.toFixed(5)}`;
      const to = savedPlace(loopDest, loopMatch);
      submitSave({
        manual: true,
        miles: total,
        date: today(new Date(start.startTime)),
        driver,
        jobId,
        jobLabel,
        purpose: purpose.trim(),
        startAddress: from,
        endAddress: to,
        roundTrip: true,
        clientKey: tripKey,
        // Not saved by the manual branch; they time the summary and tell the
        // server which sheet month to search on a resend.
        startTime: start.startTime,
        endTime: new Date().toISOString(),
      });
    } catch (e) {
      setLoopErr(e instanceof Error ? e.message : "Could not save the trip.");
    } finally {
      setBusy(false);
    }
  }

  // Open the hand-entry form. From defaults to where the last one started, To to
  // the selected job's address.
  function openManual() {
    setErr("");
    actedRef.current = true;
    setManualKey(genKey());
    lookedKeyRef.current = "";
    if (!fromPlace) setFromPlace(readLastFrom());
    if (!toPlace) {
      const addr = jobAddr(jobs.find((j) => j.id === jobId));
      setToPlace(addr);
      autoToRef.current = addr;
    }
    setTab("manual");
  }

  // Home's "Record miles" lands here with ?start=1 (start the trip at once) and
  // "Enter miles by hand" with ?tab=manual. A trip already open on this phone
  // is shown instead of starting a second one.
  // ponytail: a trip open only on another device is not waited for; the
  // server copy loses to the new trip, as it does after a tap on Start.
  const linkHandled = useRef(false);
  useEffect(() => {
    if (linkHandled.current) return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("tab") === "manual") {
      linkHandled.current = true;
      setUrlParam("tab", "");
      openManual();
      return;
    }
    if (q.get("start") !== "1") {
      linkHandled.current = true;
      return;
    }
    if (!driver) return; // the roster read is still naming the driver
    linkHandled.current = true;
    setUrlParam("start", "");
    if (phase === "idle" && !readLocalTrip()) void startTrip();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, driver]);

  // The field Home's "Stop trip" lands here with ?end=1: end the open trip at
  // once, the same as a tap on End. It waits for both copies of the trip to be
  // read, so a trip started on another device is the one that ends. No open
  // trip (or one already saving) just shows the page.
  const endHandled = useRef(false);
  useEffect(() => {
    if (endHandled.current || !restored) return;
    endHandled.current = true;
    if (new URLSearchParams(window.location.search).get("end") !== "1") return;
    setUrlParam("end", "");
    if (phase === "active" && start) {
      actedRef.current = true;
      void endTrip();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored]);

  // A trip open an hour ends on its own: at the hour if the page is on screen,
  // else as soon as it is opened or comes back on screen. Once per trip.
  const endTripRef = useRef(endTrip);
  useEffect(() => {
    endTripRef.current = endTrip;
  });
  const autoEnded = useRef("");
  useEffect(() => {
    if (phase !== "active" || !start || !restored) return;
    const due = () => msUntilAutoEnd(start.startTime);
    if (!Number.isFinite(due())) return;
    const fire = () => {
      if (autoEnded.current === tripKey || busy || loopEnd) return;
      autoEnded.current = tripKey;
      actedRef.current = true;
      void endTripRef.current({ auto: true });
    };
    const id = setTimeout(fire, due());
    const onVisible = () => {
      if (document.visibilityState === "visible" && due() === 0) fire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [phase, start, restored, tripKey, busy, loopEnd]);

  // "Add more miles" after a hand-entered save: a clean form, From back on the
  // last start. Purpose stays when a trip is under way — it is that trip's too.
  function resetManual() {
    lookedKeyRef.current = "";
    setManualSummary(null);
    setMiles("");
    setManualDate(today());
    setFromPlace(readLastFrom());
    const addr = jobAddr(jobs.find((j) => j.id === jobId));
    setToPlace(addr);
    autoToRef.current = addr;
    setRoundTrip(true);
    setOneWay(null);
    setRouteErr("");
    if (!start) setPurpose("");
    setManualKey(genKey());
    setErr("");
  }

  function onPickManualJob(job: JobRef | null) {
    const addr = jobAddr(job);
    if (!addr || (toPlace && toPlace !== autoToRef.current)) return;
    setToPlace(addr);
    autoToRef.current = addr;
    setOneWay(null);
  }

  async function useHereAsFrom() {
    setRouteErr("");
    setHereBusy(true);
    try {
      const pos = await getTripFix();
      const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setFromPlace(`${fix.lat.toFixed(5)},${fix.lng.toFixed(5)}`);
      setOneWay(null);
      // The nearest job site (the Office and Shop are jobs). A Job picked by
      // hand stays. A saved place is not a job, so it cannot fill the Job.
      if (!jobByHandRef.current) {
        const sites = [
          ...jobs.map((j) => ({ id: j.id, label: jobRefLabel(j), lat: j.lat ?? null, lng: j.lng ?? null })),
          ...knownPlaces.map((k) => ({ id: `place:${k.label}`, label: k.label, lat: k.lat, lng: k.lng })),
        ];
        const hit = nearestSite(sites, fix, MAX_SITE_KM);
        if (hit && !hit.site.id.startsWith("place:")) {
          setJobId(hit.site.id);
          setJobLabel(hit.site.label);
        }
      }
    } catch (e) {
      setRouteErr(geoError(e));
    } finally {
      setHereBusy(false);
    }
  }

  async function lookUpMiles() {
    if (!fromPlace.trim() || !toPlace.trim()) return;
    // "Office", "shop" or a job name becomes that job's address before Google
    // sees it. The field keeps the words the driver typed.
    const from = routeTarget("From", fromPlace, fromMatch);
    const to = routeTarget("To", toPlace, toMatch);
    if (from.error || to.error) {
      setRouteErr(from.error || to.error);
      return;
    }
    const seq = ++lookupSeq.current;
    setRouteErr("");
    setRouteBusy(true);
    try {
      const res = await fetch("/api/mileage/route-miles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: from.place, to: to.place }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        oneWayMiles?: number;
        startAddress?: string;
        endAddress?: string;
        error?: string;
      };
      if (seq !== lookupSeq.current) return; // From or To changed meanwhile
      if (!res.ok || !json.ok || json.oneWayMiles == null) {
        setRouteErr(json.error || "Could not get the miles. Type them instead.");
        return;
      }
      // "Here" comes back as a street address; a typed one stays as typed, and
      // so does a job name.
      let nextFrom = fromPlace;
      let nextTo = toPlace;
      if (json.startAddress && fromMatch.kind !== "named") {
        nextFrom = json.startAddress;
        setFromPlace(nextFrom);
      }
      if (json.endAddress && toMatch.kind !== "named") {
        if (toPlace === autoToRef.current) autoToRef.current = json.endAddress;
        nextTo = json.endAddress;
        setToPlace(nextTo);
      }
      lookedKeyRef.current = `${nextFrom.trim()}|${nextTo.trim()}`; // no second lookup for the tidy-up
      setOneWay(json.oneWayMiles);
      setMiles(String(tripMiles(json.oneWayMiles, roundTrip)));
    } catch (e) {
      if (seq !== lookupSeq.current) return;
      setRouteErr(e instanceof Error ? e.message : "Could not get the miles. Type them instead.");
    } finally {
      if (seq === lookupSeq.current) setRouteBusy(false);
    }
  }

  // What a From/To text names: a job (Office and Shop are jobs), or an address.
  const fromMatch = useMemo(() => resolvePlace(fromPlace, jobs), [fromPlace, jobs]);
  const toMatch = useMemo(() => resolvePlace(toPlace, jobs), [toPlace, jobs]);

  // Miles work themselves out once From and To are both set (600 ms after the
  // last keystroke). A hand-typed Miles stays until From or To changes.
  useEffect(() => {
    if (tab !== "manual") return;
    const key = `${fromPlace.trim()}|${toPlace.trim()}`;
    if (!fromPlace.trim() || !toPlace.trim()) {
      lookupSeq.current++;
      setRouteBusy(false);
      return;
    }
    if (key === lookedKeyRef.current) return;
    const t = window.setTimeout(() => {
      lookedKeyRef.current = key;
      void lookUpMiles();
    }, 600);
    return () => window.clearTimeout(t);
    // lookUpMiles reads the current From/To/matches; the deps below are its triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, fromPlace, toPlace]);

  const loopMatch = useMemo(() => resolvePlace(loopDest, jobs), [loopDest, jobs]);

  // --- The map --------------------------------------------------------------
  // Where the person is now. Read only when location is already allowed, so
  // the map never raises the permission prompt; Start and "Use where I am" do.
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation || !navigator.permissions) return;
    let watch: number | null = null;
    let status: PermissionStatus | null = null;
    let gone = false;
    const begin = () => {
      if (watch != null || gone) return;
      watch = navigator.geolocation.watchPosition(
        (pos) => setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
      );
    };
    const stop = () => {
      if (watch != null) navigator.geolocation.clearWatch(watch);
      watch = null;
    };
    navigator.permissions
      .query({ name: "geolocation" })
      .then((st) => {
        if (gone) return;
        status = st;
        if (st.state === "granted") begin();
        st.onchange = () => {
          if (st.state === "granted") begin();
          else {
            stop();
            setHere(null);
          }
        };
      })
      .catch(() => {});
    return () => {
      gone = true;
      stop();
      if (status) status.onchange = null;
    };
  }, []);

  // The saved addresses: the crew's regular stops, plus the Office and Shop
  // jobs (ordinary jobs under the "Ascent" customer).
  const savedPlaces = useMemo<MapJob[]>(
    () => [
      ...knownPlaces.map((p) => ({ id: `place:${p.label}`, name: p.label, lat: p.lat, lng: p.lng })),
      ...jobs.map((j) => ({ id: j.id, name: jobRefLabel(j), phase: j.phase, lat: j.lat, lng: j.lng })),
    ],
    [knownPlaces, jobs],
  );

  // What the info card says about a tapped dot: names, and the address from the
  // job or the saved place behind it.
  const pickedInfo = useMemo(() => {
    if (!picked) return null;
    const addrs: string[] = [];
    for (const id of picked.ids) {
      const a = id.startsWith("place:")
        ? knownPlaces.find((k) => `place:${k.label}` === id)?.address
        : jobAddr(jobs.find((j) => j.id === id));
      if (a && !addrs.includes(a)) addrs.push(a);
    }
    const kindName = picked.kind === "start" ? "Trip start" : picked.kind === "end" ? "Trip end" : null;
    const text = picked.names[0] ?? "";
    // A trip end's text is an address when it is not a name; show it as the address then.
    const looksAddr = /\d/.test(text) && text.includes(",");
    return {
      name: picked.kind === "place" ? picked.names.join("; ") : kindName,
      sub: picked.kind === "place" ? null : looksAddr ? null : text || null,
      address: picked.kind === "place" ? addrs.join("; ") : looksAddr ? text : "",
      src: `/api/mileage/map?point=${picked.lat.toFixed(6)},${picked.lng.toFixed(6)}&size=400x200`,
    };
  }, [picked, jobs, knownPlaces]);

  // A From/To text as a map point: "lat,lng", a job, a saved place, or an
  // address that is a job's or a saved place's. A typed address has no point.
  const pointOf = useCallback(
    (text: string, match: PlaceMatch): { lat: number; lng: number } | null => {
      const t = text.trim();
      if (!t) return null;
      if (isLatLng(t)) {
        const [lat, lng] = t.split(",").map(Number);
        return { lat, lng };
      }
      const ofJob = (j: JobRef | undefined) => (j && j.lat != null && j.lng != null ? { lat: j.lat, lng: j.lng } : null);
      if (match.kind === "named") {
        if (match.job) return ofJob(jobs.find((j) => j.id === match.job!.id));
        const k = knownPlaces.find((p) => p.label === match.label);
        if (k) return { lat: k.lat, lng: k.lng };
      }
      const addr = t.toLowerCase();
      const j = jobs.find((x) => jobAddr(x).toLowerCase() === addr && x.lat != null);
      if (j) return ofJob(j);
      const k = knownPlaces.find((p) => p.address.toLowerCase() === addr);
      return k ? { lat: k.lat, lng: k.lng } : null;
    },
    [jobs, knownPlaces],
  );

  // Start and end, highlighted. Record: the trip's start (or where you are
  // before it starts) to the picked job. By hand: From to To.
  const marks = useMemo<MapMark[]>(() => {
    const out: MapMark[] = [];
    if (tab === "history") {
      // Logged miles: the month's trips are drawn instead; no start or end.
    } else if (tab === "manual") {
      const a = pointOf(fromPlace, fromMatch);
      const b = pointOf(toPlace, toMatch);
      if (a) out.push({ kind: "start", ...a, title: fromPlace });
      if (b) out.push({ kind: "end", ...b, title: toPlace });
    } else {
      if (phase === "active" && start) {
        out.push({ kind: "start", lat: start.startLat, lng: start.startLng, title: "Trip start" });
      } else if (here) {
        out.push({ kind: "start", ...here, title: "Start: where you are" });
      }
      const j = jobs.find((x) => x.id === jobId);
      if (j && j.lat != null && j.lng != null) out.push({ kind: "end", lat: j.lat, lng: j.lng, title: jobRefLabel(j) });
    }
    const now = here ?? (phase === "active" ? trail[trail.length - 1] : null);
    if (now) out.push({ kind: "here", lat: now.lat, lng: now.lng });
    return out;
  }, [tab, phase, start, here, jobs, jobId, trail, fromPlace, toPlace, fromMatch, toMatch, pointOf]);

  // Logged miles: every listed trip, drawn on the map. A trip's ends are its
  // saved points, or else the job or saved place its address names; a stop
  // ("Via") is drawn when it names one too.
  const tripLines = useMemo<MapTrip[]>(() => {
    if (tab !== "history") return [];
    const at = (lat: string | undefined, lng: string | undefined, text: string | undefined) => {
      const ll = `${lat ?? ""},${lng ?? ""}`;
      if (isLatLng(ll)) {
        const [a, b] = ll.split(",").map(Number);
        return { lat: a, lng: b };
      }
      const t = (text ?? "").trim();
      return t ? pointOf(t, resolvePlace(t, jobs)) : null;
    };
    const out: MapTrip[] = [];
    for (const t of trips) {
      const a = at(t["Start Lat"], t["Start Lng"], t["Start Address"]);
      const b = at(t["End Lat"], t["End Lng"], t["End Address"]);
      const v = at(undefined, undefined, t["Via"]);
      const points = [a, v, b].filter((p): p is { lat: number; lng: number } => !!p);
      if (points.length >= 2) out.push({ points });
    }
    return out;
  }, [tab, trips, jobs, pointOf]);

  function onRoundTrip(on: boolean) {
    setRoundTrip(on);
    if (oneWay != null) setMiles(String(tripMiles(oneWay, on)));
  }

  async function saveManual() {
    setErr("");
    actedRef.current = true;
    const m = Number(miles);
    if (!Number.isFinite(m) || m <= 0) {
      setErr("Enter the miles driven (a number greater than 0).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/mileage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manual: true,
          miles: m,
          date: manualDate,
          driver,
          jobId,
          jobLabel,
          purpose: purpose.trim(),
          startAddress: savedPlace(fromPlace, fromMatch),
          endAddress: savedPlace(toPlace, toMatch),
          roundTrip,
          clientKey: manualKey,
        }),
      });
      const json: TripResult = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Could not save the trip.");
        return;
      }
      saveLastFrom(fromPlace.trim());
      const from = savedPlace(fromPlace, fromMatch);
      const to = savedPlace(toPlace, toMatch);
      const loop = roundTrip && !!from && !!to;
      setManualSummary({
        miles: json.miles ?? m,
        startAddress: from,
        endAddress: loop ? from : to,
        via: loop ? to : "",
        stops: 0,
        durationMin: 0,
        jobLabel,
        purpose: purpose.trim(),
        startLatLng: "",
        endLatLng: "",
        polyline: "",
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save the trip.");
    } finally {
      setBusy(false);
    }
  }

  function logAnother() {
    setSummary(null);
    setPurpose("");
    // The next trip starts on No job.
    setJobId("");
    setJobLabel("");
    jobByHandRef.current = false;
    setMiles("");
    setManualDate(today());
    setFromPlace("");
    setToPlace("");
    autoToRef.current = "";
    setRoundTrip(true);
    setOneWay(null);
    setRouteErr("");
    setWaypoints([]);
    setTrail([]);
    setErr("");
    setPhase("idle");
  }

  function cancelTrip() {
    actedRef.current = true;
    removeSave(tripKey);
    clearLocalTrip();
    void clearServerTrip();
    setRestoredElsewhere(false);
    setStart(null);
    setWaypoints([]);
    setTrail([]);
    setErr("");
    setPhase("idle");
  }

  // Load the logged miles. The server scopes the result to the signed-in user
  // (or all trips for an admin) and honors the month/user filters.
  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryErr("");
    try {
      const params = new URLSearchParams();
      if (filterMonth) params.set("month", filterMonth);
      if (filterUser) params.set("user", filterUser);
      const res = await fetch(`/api/mileage?${params.toString()}`);
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setHistoryErr(json.error || "Could not load miles.");
        return;
      }
      setIsAdmin(!!json.isAdmin);
      setUsers(json.users ?? []);
      setTrips(json.trips ?? []);
    } catch (e) {
      setHistoryErr(e instanceof Error ? e.message : "Could not load miles.");
    } finally {
      setLoadingHistory(false);
    }
  }, [filterMonth, filterUser]);

  useEffect(() => {
    // From lg the logged miles sit under the form, so load them on any tab.
    if (tab === "history" || tab === "record" || window.matchMedia("(min-width: 1024px)").matches) loadHistory();
  }, [tab, loadHistory]);

  // The last two years of months for the dropdown, plus the one on screen if
  // it is older than that.
  const historyMonths = useMemo(() => {
    const list = billingMonths(24);
    return !filterMonth || list.some((m) => m.value === filterMonth)
      ? list
      : [{ value: filterMonth, label: monthLabel(filterMonth) }, ...list];
  }, [filterMonth]);

  const totalMiles = useMemo(() => {
    const sum = trips.reduce((s, t) => s + (Number(t["Miles"]) || 0), 0);
    return Math.round(sum * 10) / 10;
  }, [trips]);

  // One quiet line under Start trip: this week's miles and the latest trip,
  // from the list already loaded. An admin's list holds every driver, so only
  // this driver's trips count. Null (nothing shown) until trips have loaded.
  const weekLine = useMemo(() => {
    const mine = trips.filter((t) => !isAdmin || !driver || (t["Driver"] ?? "") === driver);
    if (mine.length === 0) return null;
    const from = weekStart(today());
    const inWeek = mine.filter((t) => (t["Date"] ?? "") >= from);
    let last: Record<string, string> | null = null;
    for (const t of mine) if (!last || (t["Date"] ?? "") > (last["Date"] ?? "")) last = t;
    const miles = Math.round(inWeek.reduce((s, t) => s + (Number(t["Miles"]) || 0), 0) * 10) / 10;
    const day = last?.["Date"] ? new Date(`${last["Date"]}T12:00:00`) : null;
    const dayName = day && !Number.isNaN(day.getTime()) ? day.toLocaleDateString([], { weekday: "short" }) : "";
    const lastBits = last
      ? [dayName, last["Purpose"]?.trim(), `${Math.round((Number(last["Miles"]) || 0) * 10) / 10} mi`].filter(Boolean).join(", ")
      : "";
    return `This week: ${miles} mi \u00b7 ${inWeek.length} trip${inWeek.length === 1 ? "" : "s"} \u00b7 last: ${lastBits}`;
  }, [trips, isAdmin, driver]);

  // Admin: render the whole selected month (all drivers) to a PDF in Drive.
  async function createPdf() {
    if (!filterMonth) {
      setPdfErr("Pick a month first.");
      setPdfUrl("");
      return;
    }
    setPdfBusy(true);
    setPdfErr("");
    setPdfUrl("");
    setDraftUrl("");
    setDraftErr("");
    try {
      const res = await fetch("/api/mileage/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: filterMonth }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setPdfErr(json.error || "Could not create the PDF.");
        return;
      }
      setPdfUrl(json.pdfUrl || "");
      setDraftUrl(json.draftUrl || "");
      setDraftErr(json.draftError || "");
    } catch (e) {
      setPdfErr(e instanceof Error ? e.message : "Could not create the PDF.");
    } finally {
      setPdfBusy(false);
    }
  }

  // A new month/driver makes any generated PDF stale — clear it.
  function clearPdf() {
    setPdfUrl("");
    setPdfErr("");
    setDraftUrl("");
    setDraftErr("");
  }

  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-[calc(var(--tabbar-h)+5rem)] pt-1 pad:pt-6 lg:max-w-[1600px]">
      <PageHeader title="Miles" className="pad:mb-5 max-pad:mb-0" />

      {/* lg+: form and logged miles on the left, the map on the right. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">

      {/* The island, first: saved places in grey, start and end ringed, you in blue. */}
      {/* A phone starts on a short strip, so Record, the form and Start trip
          fit above the fold (DESIGN.md); Bigger map opens it up. */}
      <div className={`relative -mx-4 mb-1 ${mapOpen ? "h-[26vh] min-h-[160px]" : "h-[120px]"} pad:min-h-[160px] pad:mx-0 pad:mb-4 pad:h-[34vh] lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:mb-0 lg:h-[calc(100dvh-8rem)] [&_svg]:min-h-0 [&_svg]:flex-1`}>
          <LopezMap
            jobs={savedPlaces}
            marks={marks}
            trips={tripLines}
            legend={false}
            topo
            glow
            pad={0}
            className="h-full"
            label={tab === "history" ? "Map of Lopez Island with this month's logged trips" : "Map of Lopez Island with jobs, saved places and the trip's start and end"}
          />
          {/* The whole map is the button: a tap opens it full screen. */}
          <button
            type="button"
            onClick={() => setMapFull(true)}
            aria-label="Open the map full screen"
            className="absolute inset-0 cursor-zoom-in rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          />
      </div>
      <div className="mb-2 flex justify-center pad:hidden">
        <Button variant="ghost" size="xs" onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen}>
          {mapOpen ? "Smaller map ▲" : "Bigger map ▼"}
        </Button>
      </div>

      {mapFull && (
        <Dialog
          onClose={() => {
            setMapFull(false);
            setPicked(null);
          }}
          size="full"
          label="Map"
          pad={false}
          bare
        >
          {/* The whole screen: the map, with Close and the key floating over it. */}
          <div className="relative flex h-dvh flex-col bg-neutral-50 text-neutral-900 dark:bg-ink dark:text-neutral-100">
            <div
              onClick={() => setPicked(null)}
              className="min-h-0 flex-1 px-2 pb-[calc(env(safe-area-inset-bottom)+5.5rem)] pt-[calc(env(safe-area-inset-top)+3.75rem)] [&_figure]:h-full [&_svg]:min-h-0 [&_svg]:flex-1"
            >
              <LopezMap
                jobs={savedPlaces}
                marks={marks}
                trips={tripLines}
                legend={false}
                topo
                glow
                pad={12}
                onPick={setPicked}
                selectedId={picked?.ids[0] ?? null}
                className="h-full"
                label="Full screen map of Lopez Island with jobs, saved places, contour lines and the trip's start and end"
              />
            </div>
            {picked && pickedInfo && (
              <div
                role="dialog"
                aria-label="About this spot"
                className="absolute inset-x-3 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+2.25rem)] z-10 mx-auto max-w-sm overflow-hidden rounded-control border border-line bg-white shadow-lg dark:bg-ink-raised"
              >
                <MapCardPicture key={pickedInfo.src} src={pickedInfo.src} />
                <div className="flex items-start gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{pickedInfo.name || "Spot"}</p>
                    {pickedInfo.sub && <p className="text-xs text-neutral-600 dark:text-neutral-300">{pickedInfo.sub}</p>}
                    {pickedInfo.address && (
                      <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-300">{pickedInfo.address}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPicked(null)}
                    aria-label="Close"
                    className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-lg text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-white/10"
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
            <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
              <h2 className="text-base font-semibold">Map</h2>
              <Button variant="secondary" onClick={() => setMapFull(false)}>
                Close
              </Button>
            </div>
            <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs text-neutral-600 dark:text-neutral-300">
              {([
                ["var(--viz-4)", "Trip start"],
                ["var(--viz-8)", "Trip end"],
                ["var(--viz-1)", "You are here"],
              ] as const).map(([c, t]) => (
                <span key={t} className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />
                  {t}
                </span>
              ))}
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-neutral-400" />
                Saved places and jobs
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-0 w-4 border-t-2 border-amber-800/40 dark:border-amber-200/40" />
                Elevation, every 50 ft
              </span>
              <span className="ml-auto">Elevation: USGS</span>
            </div>
          </div>
        </Dialog>
      )}

      <div className="lg:col-start-1 lg:row-start-1">
      {/* Record | By hand | Logged miles — one tap apart, as on the time page. */}
      <Segmented
        label="Miles view"
        size="md"
        fill
        className="mb-4"
        value={tab}
        onChange={(t) => {
          setErr("");
          if (t === "manual") openManual();
          else setTab(t);
        }}
        options={[
          { value: "record" as const, label: phase === "active" ? "Trip ●" : "Record" },
          { value: "manual" as const, label: "By hand" },
          { value: "history" as const, label: "Logged miles" },
        ]}
      />

      {err && (
        <Banner tone="error" className="mb-4">
          {err}
        </Banner>
      )}

      {/* --------------------------------------------------------------- IDLE */}
      {tab === "record" && phase === "idle" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            {driver && (
              <p className="text-xs text-neutral-500">
                Recording as <span className="font-semibold text-neutral-700 dark:text-neutral-300">{driver}</span>
              </p>
            )}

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
              <Label htmlFor="mlg-purpose">Purpose (optional)</Label>
              <Textarea
                id="mlg-purpose"
                rows={2}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                placeholder="e.g. material pickup, client meeting"
              />
              <ChipScroller className="mt-2">
                {PURPOSE_CHIPS.map((c) => (
                  <FilterChip key={c} on={purpose === c} onClick={() => setPurpose(purpose === c ? "" : c)}>
                    {c}
                  </FilterChip>
                ))}
              </ChipScroller>
            </div>
          </Card>

          <button
            type="button"
            onClick={startTrip}
            disabled={busy || !driver}
            className="sticky bottom-[calc(var(--tabbar-h)+0.75rem)] z-10 h-12 w-full rounded-control bg-accent px-4 text-base font-bold text-accent-fg shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Getting your location…" : "Start trip"}
          </button>
          {weekLine && <p className="truncate text-xs tabular-nums text-neutral-500 dark:text-neutral-400">{weekLine}</p>}
        </div>
      )}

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

      {/* ------------------------------------------------------------- SAVING */}
      {tab === "record" && phase === "saving" && (
        <Card className="space-y-3">
          <Loading label="Saving your trip…" />
          <p className="text-sm text-neutral-500">
            You can leave this screen or close the app. This phone keeps the trip until it is saved
            and sends it again the next time the app opens.
          </p>
          {saveErr && (
            <>
              <Banner tone="warning">{saveErr}</Banner>
              <div className="flex flex-wrap gap-2">
                <Button onClick={retrySave}>Try again</Button>
                <Button variant="ghost" onClick={discardSave}>
                  Back to the trip
                </Button>
              </div>
            </>
          )}
        </Card>
      )}

      {/* --------------------------------------------------------------- DONE */}
      {tab === "record" && phase === "done" && summary && (
        <div className="space-y-4">
          <TripSummary summary={summary} />

          <button
            type="button"
            onClick={logAnother}
            className="w-full rounded-sheet bg-accent px-4 py-5 text-base font-bold text-accent-fg shadow-sm transition hover:bg-accent-hover"
          >
            Log another trip
          </button>
        </div>
      )}

      {/* ------------------------------------------------------------ HISTORY */}
      {(
        <div className={`space-y-4 ${tab === "history" ? "" : "max-lg:hidden lg:mt-8 lg:border-t lg:border-neutral-200 lg:pt-6 dark:lg:border-white/10"}`}>
          {isAdmin && (
            <Button type="button" className="w-full" onClick={() => setAdding(true)}>
              Add Miles
            </Button>
          )}
          <Card className="space-y-3">
            {isAdmin && (
              <div>
                <Label htmlFor="mlg-filter-user">Driver</Label>
                <Select
                  id="mlg-filter-user"
                  value={filterUser}
                  onChange={(e) => {
                    setFilterUser(e.target.value);
                    clearPdf();
                  }}
                >
                  <option value="">All drivers</option>
                  {users.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="mlg-filter-month">Month</Label>
              <Select
                id="mlg-filter-month"
                value={filterMonth}
                onChange={(e) => {
                  setFilterMonth(e.target.value);
                  clearPdf();
                }}
              >
                <option value="">All months</option>
                {historyMonths.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
          </Card>

          <Card className="text-center">
            <div className="text-3xl font-bold tabular-nums">
              {totalMiles} <span className="text-base font-semibold">mi</span>
            </div>
            <p className="mt-0.5 text-xs text-neutral-500">
              {trips.length} trip{trips.length === 1 ? "" : "s"}
              {isAdmin ? (filterUser ? ` · ${filterUser}` : " · all drivers") : " · you"}
            </p>
          </Card>

          {isAdmin && (
            <Card className="space-y-2">
              <button
                type="button"
                onClick={createPdf}
                disabled={pdfBusy || !filterMonth}
                className="w-full rounded-card border border-accent px-4 py-3 text-sm font-semibold text-accent transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-accent-soft"
              >
                {pdfBusy ? "Creating PDF…" : "Create PDF — all drivers, this month"}
              </button>
              {!filterMonth && (
                <p className="text-center text-xs text-neutral-500">
                  Pick a month above to export the full report.
                </p>
              )}
              {pdfErr && <Banner tone="error">{pdfErr}</Banner>}
              {pdfUrl && (
                <Banner tone="success">
                  Report ready —{" "}
                  <a
                    href={pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline"
                  >
                    open the PDF
                  </a>
                  .
                  {draftUrl && (
                    <>
                      {" "}
                      An email to Sara is waiting in Drafts —{" "}
                      <a
                        href={draftUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline"
                      >
                        open the draft
                      </a>
                      .
                    </>
                  )}
                </Banner>
              )}
              {pdfUrl && draftErr && (
                <Banner tone="error">The PDF is ready, but the email draft could not be made: {draftErr}</Banner>
              )}
            </Card>
          )}

          {historyErr && <Banner tone="error">{historyErr}</Banner>}

          {loadingHistory ? (
            <Loading label="Loading miles…" />
          ) : trips.length === 0 ? (
            <EmptyState>
              No miles logged{filterMonth || filterUser ? " for this filter" : " yet"}.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {trips.map((t, i) => (
                <TripRow
                  key={`${t["TripID"] || i}-${t["Client Key"] || ""}`}
                  t={t}
                  showDriver={isAdmin}
                  onEdit={() => setEditing(t)}
                />
              ))}
            </ul>
          )}

          {adding && (
            <AddMilesDialog
              onClose={() => setAdding(false)}
              onSaved={() => {
                setAdding(false);
                loadHistory();
              }}
            />
          )}

          {editing && (
            <TripEditDialog
              trip={editing}
              jobs={jobs}
              onClose={() => setEditing(null)}
              onSaved={(updated) => {
                // Swap the row in place; it leaves the list if its new date
                // falls outside the month on screen.
                const month = monthOf(updated["Date"] ?? "");
                setTrips((ts) =>
                  ts
                    .map((x) => (x === editing ? updated : x))
                    .filter((x) => x !== updated || !filterMonth || !month || month === filterMonth),
                );
                setEditing(null);
              }}
            />
          )}
        </div>
      )}
      </div>
      </div>

      {tab === "record" && phase === "idle" && !driver && !err && (
        <div className="mt-4">
          {employeesLoaded && !sessionUser.email && !sessionUser.name ? (
            <Banner tone="error">Sign in with Google to record miles — a trip is recorded under your name.</Banner>
          ) : (
            <Loading label="Loading…" />
          )}
        </div>
      )}
    </main>
  );
}

// The sheet's Date cell as YYYY-MM-DD. Sheets often re-reads the written
// "2026-07-22" as a date and shows it as "7/22/2026"; both come back here.
// Same rule as _mlgMonthKey in the Apps Script Mileage.js.
function isoDate(display: string): string {
  const s = display.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return "";
}

const monthOf = (display: string) => isoDate(display).slice(0, 7);

// What a logged trip shows after it is saved: the miles, the map for a GPS
// trip, and the From / Via / To / Job / Purpose lines.
// The summary screen for a save that landed, built from what was sent and what
// came back — the same for a save sent here and one the outbox sent later.
function summaryFrom(body: Record<string, unknown>, reply: SaveReply): Summary {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const st = Date.parse(str(body.startTime));
  const et = Date.parse(str(body.endTime));
  const durationMin = Number.isFinite(st) && Number.isFinite(et) ? Math.max(0, Math.round((et - st) / 60000)) : 0;
  const miles = typeof reply.miles === "number" ? reply.miles : null;
  const common = { durationMin, jobLabel: str(body.jobLabel), purpose: str(body.purpose) };
  if (body.manual === true) {
    // The zero-mile trip, saved as a round trip: From → To → From.
    const from = str(body.startAddress);
    return {
      ...common,
      miles: miles ?? (Number(body.miles) || null),
      startAddress: from,
      endAddress: from,
      via: str(body.endAddress),
      stops: 0,
      startLatLng: "",
      endLatLng: "",
      polyline: "",
    };
  }
  return {
    ...common,
    miles,
    startAddress: str(reply.startAddress),
    endAddress: str(reply.endAddress),
    via: str(reply.via),
    stops: typeof reply.stops === "number" ? reply.stops : Number(body.stops) || 0,
    startLatLng: `${body.startLat},${body.startLng}`,
    endLatLng: `${body.endLat},${body.endLng}`,
    polyline: str(reply.polyline),
    warning: typeof reply.warning === "string" && reply.warning ? reply.warning : undefined,
  };
}

function TripSummary({ summary }: { summary: Summary }) {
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
function TripEditDialog({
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

function AddMilesDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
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
function TripRow({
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
