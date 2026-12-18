"use client";

import { useMemo, useState } from "react";

import dynamic from "next/dynamic";

import { Button, Dialog } from "@/components/ui";
import type { MapJob } from "@/lib/lopezMap";
import type { MapMark, MapPick, MapTrip } from "@/components/LopezMap";
import type { KnownPlacePoint } from "@/lib/knownPlacePoints";
import { jobAddr, jobRefLabel, type JobRef, type MileageTab } from "./mileageModel";
import { MapCardPicture } from "./TripParts";

// The island map carries the coastline and road paths; load it on its own.
const LopezMap = dynamic(() => import("@/components/LopezMap").then((m) => m.LopezMap), {
  ssr: false,
  loading: () => <div className="h-full" />,
});

export function MileageMap({
  tab,
  jobs,
  knownPlaces,
  marks,
  tripLines,
}: {
  tab: MileageTab;
  jobs: JobRef[];
  knownPlaces: KnownPlacePoint[];
  marks: MapMark[];
  tripLines: MapTrip[];
}) {
  const [mapFull, setMapFull] = useState(false);
  /** Phone only: the map at its full strip height, not the short one it starts at. */
  const [mapOpen, setMapOpen] = useState(false);
  // The dot tapped on the full screen map (its info card).
  const [picked, setPicked] = useState<MapPick | null>(null);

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

  return (
    <>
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
    </>
  );
}
