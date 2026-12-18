"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ChipScroller, FilterChip } from "@/components/ui";
import { weekStart } from "@/lib/timeEntryDates";
import { JobPicker } from "@/components/JobPicker";
import type { KnownPlacePoint } from "@/lib/knownPlacePoints";
import {
  AUTO_END_MINUTES,
  autoEndPurpose,
  clearLocalTrip,
  clearServerTrip,
  downsample,
  fetchServerTrip,
  msUntilAutoEnd,
  pickTrip,
  pushTrip,
  readLocalTrip,
  writeLocalTrip,
  type ActiveTrip,
} from "@/lib/mileageTrip";
import {
  SAVE_EVENT,
  flushOutbox,
  pendingSave,
  queueSave,
  removeSave,
  sendSave,
  type SaveEvent,
} from "@/lib/mileageOutbox";
import { tripMiles } from "@/lib/mileageRoute";
import { setUrlParam } from "@/lib/urlParam";
import { resolvePlace } from "@/lib/mileagePlace";
import {
  Banner,
  Card,
  Button,
  Label,
  Loading,
  PageHeader,
  Segmented,
  Textarea,
} from "@/components/ui";
import {
  MAX_INTERMEDIATES,
  PURPOSE_CHIPS,
  SERVER_DEBOUNCE_MS,
  SERVER_MAX_WAIT_MS,
  TRAIL_MIN_GAP_KM,
  fmtDuration,
  genKey,
  geoError,
  getTripFix,
  haversineKm,
  jobAddr,
  jobRefLabel,
  readLastFrom,
  routeTarget,
  saveLastFrom,
  savedPlace,
  summaryFrom,
  thisMonth,
  today,
  type Employee,
  type JobRef,
  type MileageTab,
  type Project,
  type StartFix,
  type Summary,
  type TripResult,
  type Waypoint,
} from "./mileageModel";
import { TripSummary } from "./TripParts";
import { MileageMap } from "./MileageMap";
import { useMileageMap } from "./useMileageMap";
import { useRouteMiles } from "./useRouteMiles";
import { MileageHistory } from "./MileageHistory";
import { ManualForm } from "./ManualForm";
import { ActiveTripPanel } from "./ActiveTripPanel";

// The page's pieces, each in its own file in this folder: mileageModel.ts
// (types and plain helpers), TripParts.tsx (the trip summary, the logged-miles
// row and the edit dialogs), MileageMap.tsx + useMileageMap.ts (the island
// map), useRouteMiles.ts (By hand's From/To miles), ManualForm.tsx,
// ActiveTripPanel.tsx and MileageHistory.tsx (the tabs' screens).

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
  // The hand-entered trip just saved; the By hand tab shows it until "Add more".
  const [manualSummary, setManualSummary] = useState<Summary | null>(null);
  const [manualDate, setManualDate] = useState(today());
  const [manualKey, setManualKey] = useState(""); // idempotency key for a manual save
  const jobByHandRef = useRef(false); // the person picked the Job themselves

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

  // By hand's From, To and Miles, and the lookup that fills the miles in.
  const {
    miles,
    setMiles,
    fromPlace,
    setFromPlace,
    toPlace,
    setToPlace,
    roundTrip,
    setRoundTrip,
    oneWay,
    setOneWay,
    routeBusy,
    hereBusy,
    routeErr,
    setRouteErr,
    lookedKeyRef,
    autoToRef,
    fromMatch,
    toMatch,
    onPickManualJob,
    useHereAsFrom,
    onRoundTrip,
  } = useRouteMiles({ tab, jobs, knownPlaces, jobByHandRef, setJobId, setJobLabel });

  const loopMatch = useMemo(() => resolvePlace(loopDest, jobs), [loopDest, jobs]);

  // --- The map --------------------------------------------------------------
  const { marks, tripLines } = useMileageMap({
    tab,
    phase,
    start,
    jobs,
    jobId,
    trail,
    trips,
    knownPlaces,
    fromPlace,
    toPlace,
    fromMatch,
    toMatch,
  });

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

  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-[calc(var(--tabbar-h)+5rem)] pt-1 pad:pt-6 lg:max-w-[1600px]">
      <PageHeader title="Miles" className="pad:mb-5 max-pad:mb-0" />

      {/* lg+: form and logged miles on the left, the map on the right. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,32rem)_minmax(0,1fr)] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">

      <MileageMap tab={tab} jobs={jobs} knownPlaces={knownPlaces} marks={marks} tripLines={tripLines} />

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

      <ManualForm
        tab={tab}
        manualSummary={manualSummary}
        resetManual={resetManual}
        saveManual={saveManual}
        busy={busy}
        driver={driver}
        useHereAsFrom={useHereAsFrom}
        hereBusy={hereBusy}
        fromPlace={fromPlace}
        setFromPlace={setFromPlace}
        toPlace={toPlace}
        setToPlace={setToPlace}
        setOneWay={setOneWay}
        jobs={jobs}
        fromMatch={fromMatch}
        toMatch={toMatch}
        routeBusy={routeBusy}
        miles={miles}
        setMiles={setMiles}
        roundTrip={roundTrip}
        onRoundTrip={onRoundTrip}
        routeErr={routeErr}
        oneWay={oneWay}
        jobId={jobId}
        onPickJob={onPickJob}
        onPickManualJob={onPickManualJob}
        purpose={purpose}
        setPurpose={setPurpose}
        manualDate={manualDate}
        setManualDate={setManualDate}
      />

      <ActiveTripPanel
        tab={tab}
        phase={phase}
        start={start}
        restoredElsewhere={restoredElsewhere}
        nowMs={nowMs}
        cancelTrip={cancelTrip}
        setManualSummary={setManualSummary}
        openManual={openManual}
        setManualDate={setManualDate}
        elapsed={elapsed}
        nearestToStart={nearestToStart}
        trail={trail}
        waypoints={waypoints}
        jobId={jobId}
        jobs={jobs}
        onPickJob={onPickJob}
        purpose={purpose}
        setPurpose={setPurpose}
        addWaypoint={addWaypoint}
        busy={busy}
        addingStop={addingStop}
        endTrip={endTrip}
        loopEnd={loopEnd}
        setLoopEnd={setLoopEnd}
        saveLoop={saveLoop}
        loopDest={loopDest}
        setLoopDest={setLoopDest}
        loopMatch={loopMatch}
        loopErr={loopErr}
      />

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

      <MileageHistory
        tab={tab}
        jobs={jobs}
        trips={trips}
        setTrips={setTrips}
        isAdmin={isAdmin}
        users={users}
        filterUser={filterUser}
        setFilterUser={setFilterUser}
        filterMonth={filterMonth}
        setFilterMonth={setFilterMonth}
        loadingHistory={loadingHistory}
        historyErr={historyErr}
        loadHistory={loadHistory}
      />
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
