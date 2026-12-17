"use client";

import { useEffect, useMemo, useState } from "react";

import { IslandHeatMap } from "@/components/IslandHeatMap";
import { JobHeatGrid } from "@/components/JobHeatGrid";
import { Card, EmptyState, Loading, PageHeader } from "@/components/ui";
import type { MapJob } from "@/lib/lopezMap";
import { recentHeatSets, type RecentActivity } from "@/lib/recentActivity";

export function HeatMapClient() {
  const [jobs, setJobs] = useState<MapJob[] | null>(null);
  const [recent, setRecent] = useState<RecentActivity | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/jobs?withPhase=1")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { jobs?: MapJob[] } | MapJob[]) => alive && setJobs(Array.isArray(d) ? d : (d.jobs ?? [])))
      .catch(() => alive && setFailed(true));
    fetch("/api/jobs-hub/recent-activity")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: RecentActivity) => alive && setRecent(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const sets = useMemo(() => (jobs && recent ? recentHeatSets(jobs, recent) : []), [jobs, recent]);

  return (
    <main className="w-full px-4 pad:px-7 pb-24 pt-6">
      <PageHeader
        title="Island Heat Map"
        description="Lopez Island, warmer where more time was logged or more money was spent in the last 30 days. The list shows each job's bills and hours."
        className="!mb-3"
      />
      {failed ? (
        <EmptyState>The jobs could not be loaded. Refresh the page to try again.</EmptyState>
      ) : !jobs || !recent ? (
        <Loading />
      ) : (
        <div className="mx-auto grid max-w-2xl gap-3 2xl:max-w-6xl 2xl:grid-cols-2">
          <Card>
            <IslandHeatMap points={sets[0]?.points ?? []} money={recent.money} />
          </Card>
          <Card>
            <JobHeatGrid jobs={jobs} recent={recent} />
          </Card>
        </div>
      )}
    </main>
  );
}
