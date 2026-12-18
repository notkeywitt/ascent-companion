"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { MapMark, MapTrip } from "@/components/LopezMap";
import type { KnownPlacePoint } from "@/lib/knownPlacePoints";
import { resolvePlace, type PlaceMatch } from "@/lib/mileagePlace";
import { isLatLng, jobAddr, jobRefLabel, type JobRef, type MileageTab, type StartFix, type Waypoint } from "./mileageModel";

export function useMileageMap({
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
}: {
  tab: MileageTab;
  phase: string;
  start: StartFix | null;
  jobs: JobRef[];
  jobId: string;
  trail: Waypoint[];
  trips: Record<string, string>[];
  knownPlaces: KnownPlacePoint[];
  fromPlace: string;
  toPlace: string;
  fromMatch: PlaceMatch;
  toMatch: PlaceMatch;
}) {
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

  return { marks, tripLines };
}
