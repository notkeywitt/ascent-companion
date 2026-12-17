"use client";

import { useEffect, useMemo, useState } from "react";

import { IslandHeatMap, type HeatSet } from "@/components/IslandHeatMap";
import { Card, EmptyState, Loading, PageHeader } from "@/components/ui";
import type { MapJob } from "@/lib/lopezMap";

const WORKING = ["Active", "PreCon", "PreCon Budget"];

export function HeatMapClient() {
  const [jobs, setJobs] = useState<MapJob[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/jobs?withPhase=1")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { jobs?: MapJob[] } | MapJob[]) => alive && setJobs(Array.isArray(d) ? d : (d.jobs ?? [])))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const sets = useMemo<HeatSet[]>(() => {
    const point = (j: MapJob) => ({ id: j.id, name: j.name, lat: j.lat, lng: j.lng, weight: 1 });
    const all = jobs ?? [];
    return [
      { key: "working", label: "Jobs in progress", points: all.filter((j) => WORKING.includes(j.phase ?? "")).map(point) },
      { key: "all", label: "Every job", points: all.map(point) },
    ];
  }, [jobs]);

  return (
    <main className="w-full px-4 pad:px-7 pb-24 pt-6">
      <PageHeader
        title="Island Heat Map"
        description="Lopez Island, warmer where more jobs are. Hover a warm square to see which jobs are in it."
        className="!mb-3"
      />
      {failed ? (
        <EmptyState>The jobs could not be loaded. Refresh the page to try again.</EmptyState>
      ) : !jobs ? (
        <Loading />
      ) : (
        <Card className="mx-auto max-w-2xl">
          <IslandHeatMap
            sets={sets}
            format={(_, v) => `${v} ${v === 1 ? "job" : "jobs"}`}
          />
        </Card>
      )}
    </main>
  );
}
