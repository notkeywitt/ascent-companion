"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";

import { useAccess } from "@/components/AccessProvider";
import { useCopy } from "@/components/CopyProvider";
import { NoticeText } from "@/components/NoticeText";
import { ClockIcon, RouteIcon } from "@/components/NavIcons";
import { Sheet } from "@/components/Sheet";
import { toast } from "@/components/Toast";
import { Button, Card, ListCard, ListRow, Loading, SectionHeading, btn, inputCls } from "@/components/ui";
import { KloiCastButton } from "@/components/KloiCast";
import { toggleKloi, useKloi } from "@/lib/kloi";
import type { MapJob } from "@/lib/lopezMap";
import { pendingSave } from "@/lib/mileageOutbox";
import { fetchServerTrip, pickTrip, readLocalTrip, type ActiveTrip } from "@/lib/mileageTrip";
import { useNearestJobs } from "@/lib/nearestJob";
import { orgDay } from "@/lib/orgTime";
import { LS_CLOCK } from "@/lib/timeClockShared";
import { weekStart } from "@/lib/timeEntryDates";

const LopezMap = dynamic(() => import("@/components/LopezMap").then((m) => m.LopezMap));

interface HomeJob extends MapJob {
  customer?: string;
}
interface HomeNotice {
  id: number;
  title: string;
  body: string;
}

/** Where the person's time clock stands, as Home reads it. */
type ClockState =
  | { kind: "unknown" } // not read yet, or the read failed
  | { kind: "out" }
  | { kind: "in"; jobId: string; jobLabel: string; since: string } // since: org-local "YYYY-MM-DDTHH:MM:SS"
  | { kind: "break" };

/** Closed time already logged today and this week (minutes), from the person's own timesheet. */
type Logged = { today: number; week: number } | null;

/**
 * The Home for FIELD and LEAD (owner, 2026-12-14), top to bottom:
 *   1. Today: clocked in or out, the job and how long, today's and this week's
 *      hours, and a running trip. The whole card opens the Time page.
 *   2. Clock in / Clock out and Start trip / Stop trip, side by side.
 *   3. Notifications, only when there is one.
 *   4. The island map as a short strip (Bigger map opens it), then KLOI and
 *      LopezRocks; then `extras` — what the caller adds for a lead (reminders,
 *      Needs you, the job board).
 *   5. One row that opens the request / bug form in a sheet.
 * From `lg` up the map moves to a sticky right-hand column. Every part
 * self-hides when its view or data is missing. A field phone reads only
 * /api/jobs, /api/employee-time/clock, /api/employee-time/history,
 * /api/mileage/active and /api/notices here, all open to every role.
 */
export function FieldHome({ top, extras }: { top?: React.ReactNode; extras?: React.ReactNode }) {
  const access = useAccess();
  const c = useCopy();
  const kloi = useKloi();
  const [jobs, setJobs] = useState<HomeJob[] | null>(null);
  const [clock, setClock] = useState<ClockState>({ kind: "unknown" });
  const [trip, setTrip] = useState<ActiveTrip | null>(null);
  const [logged, setLogged] = useState<Logged>(null);
  const [notices, setNotices] = useState<HomeNotice[] | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const seesTime = access.can("employee-time");

  useEffect(() => {
    fetch("/api/jobs?withPhase=1")
      .then((r) => r.json())
      .then((j) => setJobs(j.jobs ?? []))
      .catch(() => setJobs([]));
    fetch("/api/notices")
      .then((r) => r.json())
      .then((j) => setNotices(j.notices ?? []))
      .catch(() => setNotices([]));
  }, []);

  // The clock, the open trip and the week's hours, read on load and again
  // whenever the app comes back on screen: a crew member who clocked in and
  // pocketed the phone must come back to Clock out, not to the Clock in they left.
  useEffect(() => {
    const read = () => {
      fetch("/api/employee-time/clock", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: { ok?: boolean; openEntry?: { jobId?: string; jobLabel?: string; startedAt?: string } | null }) => {
          if (j.ok === false) return setClock({ kind: "unknown" });
          const e = j.openEntry;
          if (e) return setClock({ kind: "in", jobId: e.jobId ?? "", jobLabel: e.jobLabel ?? "", since: e.startedAt ?? "" });
          // On a break there is no open entry in JobTread; the Time page keeps
          // the break on the phone.
          setClock(onBreakHere() ? { kind: "break" } : { kind: "out" });
        })
        .catch(() => setClock({ kind: "unknown" }));
      if (seesTime) {
        // Monday to today, the same read the Time page's week uses. The open
        // entry counts 0 here; the card adds its running time itself.
        const today = orgDay(new Date().toISOString());
        fetch(`/api/employee-time/history?start=${weekStart(today)}&end=${today}`, { cache: "no-store" })
          .then((r) => r.json())
          .then((j: { ok?: boolean; entries?: { date: string; minutes: number }[]; totalMinutes?: number }) => {
            if (j.ok === false) return setLogged(null);
            const entries = j.entries ?? [];
            setLogged({
              today: entries.filter((e) => e.date === today).reduce((n, e) => n + (e.minutes || 0), 0),
              week: j.totalMinutes ?? entries.reduce((n, e) => n + (e.minutes || 0), 0),
            });
          })
          .catch(() => setLogged(null));
      }
      // This phone's copy answers at once; the server's carries a trip started
      // on another device. A trip whose End is still sending is not open.
      const open = (t: ActiveTrip | null) => (t && !pendingSave(t.tripKey) ? t : null);
      const local = open(readLocalTrip());
      setTrip(local);
      void fetchServerTrip().then((server) => setTrip(pickTrip(local, open(server))));
    };
    read();
    const onShow = () => document.visibilityState === "visible" && read();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [seesTime]);
  const clockedId = clock.kind === "in" ? clock.jobId || null : null;

  // Clocked in: that job. Otherwise the nearest, once the phone gives a fix.
  const { nearest } = useNearestJobs(jobs ?? [], !clockedId && !!jobs);
  const highlightId = clockedId ?? nearest?.id ?? null;
  const clockedName = clock.kind === "in" ? clock.jobLabel || jobs?.find((j) => j.id === clock.jobId)?.name || "" : "";

  return (
    <main className="w-full max-w-2xl px-4 pb-10 pt-3 pad:px-7 pad:pt-5 lg:max-w-[1400px]">
      {top}
      {/* lg+: the day's work on the left, the island sticky on the right. */}
      <div className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:grid-rows-[auto_1fr] lg:gap-x-8 lg:gap-y-4 lg:space-y-0 xl:grid-cols-[minmax(0,1fr)_minmax(0,36rem)]">
        <div className="space-y-4 lg:col-start-1 lg:row-start-1">
          {seesTime && <TodayCard clock={clock} jobName={clockedName} trip={trip} logged={logged} />}
          <ClockAndTrip clock={clock} trip={trip} />

          {!!notices?.length && (
            <section>
              <SectionHeading className="mb-2">Notifications</SectionHeading>
              <Card className="space-y-2">
                {notices.map((n) => (
                  <div key={n.id}>
                    <p className="text-sm font-semibold">{n.title}</p>
                    {n.body && (
                      <p className="text-sm text-neutral-600 dark:text-neutral-300">
                        <NoticeText body={n.body} />
                      </p>
                    )}
                  </div>
                ))}
              </Card>
            </section>
          )}
        </div>

        <div className="space-y-3 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
          {/* A phone starts on a short strip, so the card and the two big
              buttons stay in view (DESIGN.md); Bigger map opens it up. */}
          <div
            className={`-mx-3 ${mapOpen ? "h-[38vh] min-h-[220px]" : "h-[120px]"} pad:mx-0 pad:h-[34vh] pad:min-h-[220px] lg:h-[calc(100dvh-14rem)] [&_svg]:min-h-0 [&_svg]:flex-1`}
          >
            {jobs ? (
              <LopezMap
                jobs={jobs}
                selectedId={highlightId}
                legend={false}
                pad={6}
                className="h-full"
                label="Map of Lopez Island with job locations"
              />
            ) : (
              <Loading />
            )}
          </div>
          <div className="-mt-2 flex justify-center pad:hidden">
            <Button variant="ghost" size="xs" onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen}>
              {mapOpen ? "Smaller map ▲" : "Bigger map ▼"}
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" size="md" onClick={toggleKloi} aria-pressed={kloi.playing} className="min-h-11 w-full">
              {kloi.castDevice && kloi.playing ? `❚❚ Pause KLOI on ${kloi.castDevice}` : kloi.playing ? "❚❚ Pause KLOI" : kloi.failed ? "KLOI — try again" : "▶ KLOI radio"}
            </Button>
            {access.can("lopezrocks") ? (
              <Link href="/lopezrocks" className={btn("secondary", "md", "min-h-11 w-full")}>
                Lopez Rocks
              </Link>
            ) : (
              <span />
            )}
            <KloiCastButton className={btn("secondary", "md", "col-span-2 min-h-11 w-full")} />
          </div>
        </div>

        <div className="space-y-4 lg:col-start-1 lg:row-start-2">
          {extras}
          {access.can("requests") && (
            <>
              <ListCard>
                <ListRow onClick={() => setAskOpen(true)} label="Request an update or report a bug" />
              </ListCard>
              <Sheet open={askOpen} onClose={() => setAskOpen(false)} title="Request an update or report a bug" expandable={false}>
                <RequestForm
                  examples={c("home.request.examples")}
                  onSent={() => {
                    setAskOpen(false);
                    toast("Sent. Thank you.");
                  }}
                />
              </Sheet>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

/** "6h 05m" — hours and minutes for the Today card. */
function hm(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Minutes from an org-local stamp to now; 0 when the stamp will not read. */
function minutesSince(stamp: string, now: number): number {
  const t = new Date(stamp).getTime();
  return stamp && Number.isFinite(t) ? Math.max(0, (now - t) / 60000) : 0;
}

/**
 * The Today card: the clock's state (a quiet dot and Clocked out, or a green
 * dot, Clocked in, the job and how long), today's and this week's hours, and a
 * running trip. The running clock is added to the logged hours and ticks once
 * a minute. Tapping it opens the Time page.
 */
function TodayCard({ clock, jobName, trip, logged }: { clock: ClockState; jobName: string; trip: ActiveTrip | null; logged: Logged }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const running = clock.kind === "in" ? minutesSince(clock.since, now) : 0;
  // Only the part of a running clock that falls today counts toward today.
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const runningToday = Math.min(running, (now - midnight.getTime()) / 60000);

  const state =
    clock.kind === "in"
      ? { dot: "bg-ok", label: "Clocked in" }
      : clock.kind === "break"
        ? { dot: "bg-warn", label: "On a break" }
        : clock.kind === "out"
          ? { dot: "bg-neutral-400 dark:bg-neutral-500", label: "Clocked out" }
          : { dot: "bg-neutral-300 dark:bg-neutral-600", label: "Time clock" };

  return (
    <Link
      href="/employee-time"
      aria-label={`${state.label}. Open the Time page`}
      className="group block rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Card className="space-y-3 transition group-hover:border-accent">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${state.dot}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold tracking-tight">{state.label}</span>
            {clock.kind === "in" && (
              <span className="block truncate text-[13px] text-neutral-500 dark:text-neutral-400">
                {jobName ? `${jobName} · ` : ""}
                <span className="tabular-nums">{hm(running)}</span>
              </span>
            )}
          </span>
          <span aria-hidden className="shrink-0 text-lg leading-none text-neutral-300 transition group-hover:text-accent dark:text-neutral-600">
            ›
          </span>
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-line-soft pt-3">
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">Today</dt>
            <dd className="text-lg font-semibold tabular-nums">{logged ? hm(logged.today + runningToday) : "—"}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">This week</dt>
            <dd className="text-lg font-semibold tabular-nums">{logged ? hm(logged.week + running) : "—"}</dd>
          </div>
        </dl>
        {trip && (
          <p className="flex items-center gap-2 text-[13px]">
            <span aria-hidden className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-ok" />
            <span>
              Trip recording <span className="tabular-nums text-neutral-500 dark:text-neutral-400">· {hm(minutesSince(trip.startTime, now))}</span>
            </span>
          </p>
        )}
      </Card>
    </Link>
  );
}

/** True when the Time page left a break running on this phone. */
function onBreakHere(): boolean {
  try {
    const raw = localStorage.getItem(LS_CLOCK);
    return !!raw && !!(JSON.parse(raw) as { breakStartedAt?: string | null }).breakStartedAt;
  } catch {
    return false;
  }
}

/**
 * Clock in / Clock out and Start trip / Stop trip (owner, 2026-11-30; one
 * primary style with an icon each, 2026-12-14 — the Today card above says
 * which state you are in). Each is a link, labelled by where things stand:
 *   Clock in   → the Time page, ready to clock in.
 *   Clock out  → the Time page with its Clock out sheet open (?clock=out).
 *   Start trip → Miles, which starts recording at once (?start=1).
 *   Stop trip  → Miles, which ends the open trip at once (?end=1).
 * Each hides when the person cannot open its page.
 */
function ClockAndTrip({ clock, trip }: { clock: ClockState; trip: ActiveTrip | null }) {
  const access = useAccess();
  const showClock = access.can("employee-time");
  const showTrip = access.can("mileage");
  if (!showClock && !showTrip) return null;

  const clockBtn =
    clock.kind === "in"
      ? { href: "/employee-time?clock=out", label: "Clock out", icon: <ClockIcon /> }
      : clock.kind === "break"
        ? { href: "/employee-time", label: "End break", icon: <ClockIcon /> }
        : clock.kind === "out"
          ? { href: "/employee-time", label: "Clock in", icon: <ClockIcon /> }
          : { href: "/employee-time", label: "Time clock", icon: <ClockIcon /> };
  const tripBtn = trip
    ? { href: "/mileage-tracker?end=1", label: "Stop trip", icon: <RouteIcon /> }
    : { href: "/mileage-tracker?start=1", label: "Start trip", icon: <RouteIcon /> };

  return (
    <div className="grid grid-cols-2 gap-3">
      {[showClock && clockBtn, showTrip && tripBtn].map(
        (b, i) =>
          b && (
            <Link
              key={i}
              href={b.href}
              className={btn("primary", "lg", `min-h-[52px] w-full gap-2 text-base ${showClock && showTrip ? "" : "col-span-2"}`)}
            >
              {b.icon}
              {b.label}
            </Link>
          ),
      )}
    </div>
  );
}

/** One box: type it, send it. The first line is the title; the rest is the detail. */
function RequestForm({ examples, onSent }: { examples: string; onSent: () => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  // Picked after mount: a random pick on the server would not match the browser's.
  const [hint, setHint] = useState("");
  const lines = useMemo(() => examples.split("\n").map((l) => l.trim()).filter(Boolean), [examples]);
  useEffect(() => {
    if (lines.length) setHint(lines[Math.floor(Math.random() * lines.length)]);
  }, [lines]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || state === "saving") return;
    setState("saving");
    const [first, ...rest] = body.split("\n");
    try {
      const res = await fetch("/api/feature-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: first.slice(0, 200), detail: [first.slice(200), ...rest].join("\n").trim() }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setText("");
      setState("idle");
      onSent();
    } catch {
      setState("error");
    }
  }

  return (
    <form onSubmit={send} className="space-y-2">
      <textarea
        rows={5}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (state !== "saving") setState("idle");
        }}
        placeholder={hint}
        aria-label="Request or bug report"
        className={inputCls}
      />
      {state === "error" && <p className="text-[12px] text-danger">The request did not save. Try again.</p>}
      <Button type="submit" size="lg" className="w-full" disabled={!text.trim() || state === "saving"}>
        {state === "saving" ? "Sending…" : "Send"}
      </Button>
    </form>
  );
}
