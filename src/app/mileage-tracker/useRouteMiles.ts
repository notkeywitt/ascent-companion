"use client";

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

import type { KnownPlacePoint } from "@/lib/knownPlacePoints";
import { tripMiles } from "@/lib/mileageRoute";
import { nearestSite } from "@/lib/nearestSite";
import { resolvePlace } from "@/lib/mileagePlace";
import {
  MAX_SITE_KM,
  geoError,
  getTripFix,
  jobAddr,
  jobRefLabel,
  routeTarget,
  type JobRef,
  type MileageTab,
} from "./mileageModel";

export function useRouteMiles({
  tab,
  jobs,
  knownPlaces,
  jobByHandRef,
  setJobId,
  setJobLabel,
}: {
  tab: MileageTab;
  jobs: JobRef[];
  knownPlaces: KnownPlacePoint[];
  jobByHandRef: MutableRefObject<boolean>;
  setJobId: (id: string) => void;
  setJobLabel: (label: string) => void;
}) {
  const [miles, setMiles] = useState("");
  // Optional From/To: Google figures the miles from them (/api/mileage/route-miles).
  const [fromPlace, setFromPlace] = useState("");
  const [toPlace, setToPlace] = useState("");
  const [roundTrip, setRoundTrip] = useState(true);
  // The one-way route miles from the last lookup. Null once the driver types
  // the miles or changes a place, so the round-trip switch never overwrites them.
  const [oneWay, setOneWay] = useState<number | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  const [hereBusy, setHereBusy] = useState(false);
  const lookupSeq = useRef(0);
  const lookedKeyRef = useRef("");
  const [routeErr, setRouteErr] = useState("");
  // The To that a job pick filled in, so a later job pick may replace it but
  // never replaces an address the driver typed.
  const autoToRef = useRef("");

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

  function onRoundTrip(on: boolean) {
    setRoundTrip(on);
    if (oneWay != null) setMiles(String(tripMiles(oneWay, on)));
  }

  return {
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
  };
}
