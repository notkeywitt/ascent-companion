"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";

import { useAccess } from "@/components/AccessProvider";
import { useCopy } from "@/components/CopyProvider";
import { NoticeText } from "@/components/NoticeText";
import { Button, Card, Loading, SectionHeading, btn, inputCls } from "@/components/ui";
import { KloiCastButton } from "@/components/KloiCast";
import { toggleKloi, useKloi } from "@/lib/kloi";
import type { MapJob } from "@/lib/lopezMap";
import { pendingSave } from "@/lib/mileageOutbox";
import { fetchServerTrip, pickTrip, readLocalTrip, type ActiveTrip } from "@/lib/mileageTrip";
import { useNearestJobs } from "@/lib/nearestJob";
import { LS_CLOCK } from "@/lib/timeClockShared";

const LopezMap = dynamic(() => import("@/components/LopezMap").then((m) => m.LopezMap));

interface HomeJob extends MapJob {
  customer?: string;
}
interface HomeNotice {
  id: number;
  title: string;
  body: string;
}

/** Where the person's time clock stands, as Home's Clock button reads it. */
type ClockState =
  | { kind: "unknown" } // not read yet, or the read failed
  | { kind: "out" }
  | { kind: "in"; jobId: string; since: string } // since: org-local "YYYY-MM-DDTHH:MM:SS"
  | { kind: "break" };

/**
 * The field Home (owner, 2026-11-15): the island map with every job on it, the
 * job you are clocked into (else the nearest one) ringed; the Clock and Trip
 * buttons (owner, 2026-11-30); the radio and LopezRocks side by side; your
 * notices; and a box to send a request or a bug without leaving the page. Every
 * part self-hides when its view or data is missing. A field phone reads only
 * /api/jobs, /api/employee-time/clock, /api/mileage/active and /api/notices
 * here, all open to every role.
 */
export function FieldHome() {
  const access = useAccess();
  const c = useCopy();
  const kloi = useKloi();
  const [jobs, setJobs] = useState<HomeJob[] | null>(null);
  const [clock, setClock] = useState<ClockState>({ kind: "unknown" });
  const [trip, setTrip] = useState<ActiveTrip | null>(null);
  const [notices, setNotices] = useState<HomeNotice[] | null>(null);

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

  // The clock and the open trip, read on load and again whenever the app comes
  // back on screen: a crew member who clocked in and pocketed the phone must
  // come back to Clock out, not to the Clock in they left.
  useEffect(() => {
    const read = () => {
      fetch("/api/employee-time/clock", { cache: "no-store" })
        .then((r) => r.json())
        .then((j: { ok?: boolean; openEntry?: { jobId?: string; startedAt?: string } | null }) => {
          if (j.ok === false) return setClock({ kind: "unknown" });
          const e = j.openEntry;
          if (e) return setClock({ kind: "in", jobId: e.jobId ?? "", since: e.startedAt ?? "" });
          // On a break there is no open entry in JobTread; the Time page keeps
          // the break on the phone.
          setClock(onBreakHere() ? { kind: "break" } : { kind: "out" });
        })
        .catch(() => setClock({ kind: "unknown" }));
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
  }, []);
  const clockedId = clock.kind === "in" ? clock.jobId || null : null;

  // Clocked in: that job. Otherwise the nearest, once the phone gives a fix.
  const { nearest } = useNearestJobs(jobs ?? [], !clockedId && !!jobs);
  const highlightId = clockedId ?? nearest?.id ?? null;

  return (
    <main className="w-full max-w-2xl space-y-4 px-4 pb-10 pt-3 pad:pt-5">
      <div className="-mx-3 h-[38vh] min-h-[220px] [&_svg]:min-h-0 [&_svg]:flex-1">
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

      <ClockAndTrip clock={clock} trip={trip} />

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={toggleKloi}
          aria-pressed={kloi.playing}
          className={btn("secondary", "md", "min-h-12 w-full")}
        >
          {kloi.castDevice && kloi.playing ? `❚❚ Pause KLOI on ${kloi.castDevice}` : kloi.playing ? "❚❚ Pause KLOI" : kloi.failed ? "KLOI — try again" : "▶ KLOI radio"}
        </button>
          <KloiCastButton className={btn("secondary", "md", "col-span-2 min-h-12 w-full")} />
        {access.can("lopezrocks") ? (
          <Link href="/lopezrocks" className={btn("secondary", "md", "min-h-12 w-full")}>
            Lopez Rocks
          </Link>
        ) : (
          <span />
        )}
      </div>

      <section>
        <SectionHeading className="mb-2">Notifications</SectionHeading>
        <Card className="space-y-2">
          {notices === null ? (
            <Loading />
          ) : notices.length === 0 ? (
            <p className="text-sm text-neutral-500">Nothing new.</p>
          ) : (
            notices.map((n) => (
              <div key={n.id}>
                <p className="text-sm font-semibold">{n.title}</p>
                {n.body && (
                  <p className="text-sm text-neutral-600 dark:text-neutral-300">
                    <NoticeText body={n.body} />
                  </p>
                )}
              </div>
            ))
          )}
        </Card>
      </section>

      {access.can("requests") && <RequestBox examples={c("home.request.examples")} />}
    </main>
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

/** "since 7:02 am", with the day when it was not today ("since Nov 29, 7:02 am"). */
function since(stamp: string): string {
  const d = new Date(stamp);
  if (!stamp || Number.isNaN(d.getTime())) return "";
  const time = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "am" : "pm"}`;
  if (d.toDateString() === new Date().toDateString()) return `since ${time}`;
  return `since ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

/**
 * Clock in / Clock out and Start trip / Stop trip (owner, 2026-11-30). Each is
 * a link, labelled by where things stand:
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
      ? { href: "/employee-time?clock=out", label: "Clock out", sub: since(clock.since), stop: true }
      : clock.kind === "break"
        ? { href: "/employee-time", label: "End break", sub: "", stop: false }
        : clock.kind === "out"
          ? { href: "/employee-time", label: "Clock in", sub: "", stop: false }
          : { href: "/employee-time", label: "Time clock", sub: "", stop: false };
  const tripBtn = trip
    ? { href: "/mileage-tracker?end=1", label: "Stop trip", sub: since(trip.startTime), stop: true }
    : { href: "/mileage-tracker?start=1", label: "Start trip", sub: "", stop: false };

  return (
    <div className="grid grid-cols-2 gap-3">
      {[showClock && clockBtn, showTrip && tripBtn].map(
        (b, i) =>
          b && (
            <Link
              key={i}
              href={b.href}
              className={btn(b.stop ? "danger" : "primary", "lg", `min-h-14 w-full flex-col ${showClock && showTrip ? "" : "col-span-2"}`)}
            >
              <span className="text-base">{b.label}</span>
              {b.sub && <span className="text-[11px] font-normal">{b.sub}</span>}
            </Link>
          ),
      )}
    </div>
  );
}

/** One box: type it, send it. The first line is the title; the rest is the detail. */
function RequestBox({ examples }: { examples: string }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "sent" | "error">("idle");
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
      setState("sent");
    } catch {
      setState("error");
    }
  }

  return (
    <section>
      <SectionHeading className="mb-2">Make a request for an app update or report a bug.</SectionHeading>
      <form onSubmit={send} className="space-y-2">
        <textarea
          rows={4}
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
        {state === "sent" && <p className="text-[12px] text-neutral-500">Sent. Thank you.</p>}
        <Button type="submit" className="w-full" disabled={!text.trim() || state === "saving"}>
          {state === "saving" ? "Sending…" : "Send"}
        </Button>
      </form>
    </section>
  );
}
