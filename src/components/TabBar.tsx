"use client";

import { RailWidgetButton } from "@/components/RailWidgetButton";
import { openNotesBug } from "@/components/NotesBug";
import { useEffect, useRef, useState } from "react";
import { Sheet } from "@/components/Sheet";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useAccess } from "@/components/AccessProvider";
import { useCopy } from "@/components/CopyProvider";
import { LinkPendingOverlay } from "@/components/LinkPending";
import { CastIcon } from "@/components/KloiCast";
import { castKloi, toggleKloi, useKloi } from "@/lib/kloi";
import { AppMenu } from "@/components/AppMenu";
import { BoidsIcon, ClipboardIcon, ICONS, PinIcon, RadioIcon, RocksIcon } from "@/components/NavIcons";
import { carryJobAndMonth } from "@/lib/urlParam";
import { confirmLeaveIfDirty } from "@/lib/useUnsavedChanges";
import {
  BAR_PIN_EVENT,
  BAR_PIN_KEY,
  MENU_SINGLE_WORKSPACES,
  WORKSPACES,
  activeBarKey,
  barFor,
  drawerFor,
  RAIL_OFF_VIEWS,
  railFor,
  reachableTabs,
  type BarItem,
} from "@/lib/workspaces";

/**
 * Bottom tab bar — up to five slots, docked at thumb height.
 *
 * The slots come from BARS in src/lib/workspaces.ts, per role: Today, a whole
 * WORKSPACE (Invoicing goes to its first tab the person can open), or one
 * page (Miles). Every slot is gated on the same view ids as the middleware, so
 * a slot someone cannot open is simply absent. EVERY role gets a bar, leads
 * included (owner, 2026-09-29): it is the way home from any page, and the
 * header's ☰ menu carries everything else.
 *
 * THE DRAWER (owner, 2026-10-29/30; on `Sheet` since 2026-11-13, OVERHAUL_PLAN
 * 3.3): the ☰ menu (`AppMenu`), since 2026-11-15. A swipe up on the bar opens
 * it at half height; it drags up to full. A swipe down, a tap outside, Escape or any
 * navigation closes it. Phone only: the rail already lists everything.
 *
 * PINNED: a person can pin one page from the ☰ menu (per device). It takes the
 * bar's last slot; see `barFor`.
 *
 * FROM `pad` UP IT IS A RAIL down the left edge (owner, 2026-09-29): the bar's
 * slots, then every other workspace — the height the phone bar lacks. From 2xl
 * (1536px) it widens into a sidebar that also lists the current workspace's
 * pages, and the tab strip under the header steps aside. Same slots, same
 * gates; the rail's width is --rail-w in globals.css.
 */

export function TabBar() {
  const kloi = useKloi();
  const pathname = usePathname();
  const search = useSearchParams();
  const access = useAccess();
  const isHereRoot = (href: string) => pathname === href || pathname.startsWith(href + "/");
  const c = useCopy();

  // The device's pinned page. Read in an effect, not at render: the bar is
  // server-rendered, and a first render that read storage would not match it.
  const [pin, setPin] = useState("");
  useEffect(() => {
    const read = () => {
      try {
        setPin(localStorage.getItem(BAR_PIN_KEY) ?? "");
      } catch {
        /* storage blocked — no pin */
      }
    };
    read();
    window.addEventListener(BAR_PIN_EVENT, read);
    return () => window.removeEventListener(BAR_PIN_EVENT, read);
  }, []);

  // The drawer. It closes on any navigation, a back swipe included.
  const [open, setOpen] = useState(false);
  // The rail can slide away for a full-width page (owner, 2026-11-01). The
  // layout's inline script set the attribute before paint; this mirrors it.
  const [railHidden, setRailHidden] = useState(false);
  useEffect(() => {
    setRailHidden(document.documentElement.dataset.rail === "hidden");
  }, []);
  const toggleRail = () => {
    const next = !railHidden;
    setRailHidden(next);
    if (next) document.documentElement.dataset.rail = "hidden";
    else delete document.documentElement.dataset.rail;
    try {
      // Collapsed is the default; "0" records a pinned-open rail.
      if (next) localStorage.removeItem("railHidden");
      else localStorage.setItem("railHidden", "0");
    } catch {}
  };
  useEffect(() => setOpen(false), [pathname]);
  // PEEK (owner, 2026-11-14): a mouse resting on the narrow or hidden rail
  // opens the full sidebar OVER the page; --rail-w does not change, so the
  // page does not move. Mouse only: a tap on an iPad is not a hover. A short
  // delay each way, so a mouse crossing the rail does not flash it open.
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const peekLater = (on: boolean, e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(on), on ? 150 : 250);
  };
  useEffect(() => () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
  }, []);
  // A swipe up on the bar opens the drawer, like a sheet's handle.
  const touchY = useRef<number | null>(null);
  // How far the finger has pulled the bar up (px). The bar follows it, with a
  // rubber-band ease, so the swipe reads as a handle, then springs back.
  const [lift, setLift] = useState(0);

  // The bar is chrome for the signed-in app; these two pages have none.
  if (pathname === "/login" || pathname === "/privacy") return null;

  const baseItems = barFor(access.role, access.can, pin, access.bar);
  const baseMore = drawerFor(access.role, access.can, pin, access.menu, access.bar);
  // A page picked from the drawer takes the bar's centre slot, lit, so the
  // collapsed bar names the current page. The slot it displaces takes its place
  // in the drawer, so nothing becomes unreachable. A page a bar slot already
  // covers keeps the plain bar.
  const hereIn = (i: BarItem) => i.covers.some((href) => isHereRoot(href));
  const onBar = baseItems.some((i) => (i.key === "today" ? pathname === "/" : hereIn(i)));
  const drawerIdx = onBar || baseItems.length < 3 ? -1 : baseMore.findIndex(hereIn);
  const centre = Math.floor(baseItems.length / 2);
  const items = baseItems.slice();
  const more = baseMore.slice();
  if (drawerIdx >= 0) {
    items[centre] = baseMore[drawerIdx];
    more[drawerIdx] = baseItems[centre];
  }
  const rail = railFor(access.role, access.can, pin, access.menu);
  // One slot is decoration, and it would cost every page 56px to say nothing.
  if (items.length < 2) return null;
  const active = activeBarKey(items, pathname);
  const railActive = activeBarKey(rail, pathname);
  // Carry the selected job across, so hopping to a page from a job keeps it.
  const jobId = (search.get("jobId") ?? "").trim();
  const qs = jobId ? `?jobId=${encodeURIComponent(jobId)}` : "";

  // A single-page slot takes the short bar word the office can reword; a
  // workspace or Today says its own name.
  const labelOf = (t: BarItem) =>
    !t.workspace && t.view ? c(`home.quick.${t.view}.label`) || t.label : t.label;
  // The job picker and the bill editor both guard unsaved work; a slot is a
  // navigation like any other, so it asks the same question.
  const guard = (e: React.MouseEvent) => {
    if (!confirmLeaveIfDirty()) e.preventDefault();
  };

  return (
    <>
      {/* PHONE: edge to edge along the bottom, translucent glass that follows
          the theme (cream in light, near-black in dark), a hairline top line, the home indicator's inset as padding
          INSIDE the bar. The bar is --tabbar-h in globals.css.
          The glass is a LAYER, not the nav's own backdrop-filter, and the tab
          has no tab. Its marks are ink-dark in
          light and white in dark. */}
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 touch-none rounded-t-sheet border-t border-line bg-white pb-[env(safe-area-inset-bottom)] text-neutral-900 shadow-xl dark:bg-ink-overlay dark:text-white print:hidden pad:hidden"
        // `touch-none`: a drag that starts on the bar must not pan the window.
        // The bar sits outside #app-shell, so iOS scrolls the window instead
        // and the whole app, bar included, slides up. Taps and this swipe still work.
        onTouchStart={(e) => (touchY.current = e.touches[0].clientY)}
        onTouchMove={(e) => {
          const start = touchY.current;
          if (start === null) return;
          const up = Math.max(0, start - e.touches[0].clientY);
          setLift(Math.min(28, up * 0.45));
        }}
        onTouchEnd={(e) => {
          const start = touchY.current;
          touchY.current = null;
          setLift(0);
          if (start !== null && start - e.changedTouches[0].clientY > 30)
            setOpen(true);
        }}
        onTouchCancel={() => {
          touchY.current = null;
          setLift(0);
        }}
        style={{
          transform: lift ? `translateY(${-lift}px)` : undefined,
          transition: lift ? "none" : "transform 220ms cubic-bezier(.2,.9,.3,1.2)",
        }}
      >
        {/* The grabber: wider and darker while a finger pulls, so the bar
            reads as something that slides up. */}
        <div className="flex justify-center pt-1.5" aria-hidden>
          <div
            className={`h-1 rounded-pill transition-all duration-150 ${
              lift > 0
                ? "w-14 bg-neutral-500 dark:bg-neutral-300"
                : "w-10 bg-neutral-300 dark:bg-neutral-600"
            }`}
          />
        </div>
        <div
          className="relative grid"
          style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        >
          {items.map((t) => {
            const on = t.key === active;
            const Icon = ICONS[t.key] ?? PinIcon;
            return (
              <Link
                key={t.key}
                href={t.href + qs}
                aria-current={on ? "page" : undefined}
                onClick={guard}
                // `active:` is the PRESS (paints the instant a finger lands); the
                // overlay below is the WAIT (only while the navigation is in flight).
                className={`relative flex h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-[11px] font-semibold leading-tight transition active:bg-black/5 dark:active:bg-white/10 ${
                  on
                    ? "text-neutral-900 dark:text-white"
                    : "text-neutral-500 hover:text-neutral-900 dark:text-white/60 dark:hover:text-white"
                }`}
              >
                {/* The active mark is a short rule above the icon, in the text colour. */}
                <span
                  aria-hidden
                  className={`h-0.5 w-4 shrink-0 rounded-pill ${on ? "bg-current" : "bg-transparent"}`}
                />
                <Icon />
                {labelOf(t)}
                <LinkPendingOverlay spinnerClassName="h-5 w-5" />
              </Link>
            );
          })}
        </div>
      </nav>

      {/* The drawer: the ☰ menu, opened by a swipe up on the bar. Phone only. */}
      <div className="pad:hidden">
        {(() => {
          // The drawer's top row is the closed bar, item for item (owner,
          // 2026-12-01), and the page list under it is the desktop rail's.
          const top = (
            <nav
              aria-label="Bar"
              className="grid border-b border-line pb-1"
              style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
            >
              {items.map((t) => {
                const on = t.key === active;
                const Icon = ICONS[t.key] ?? PinIcon;
                return (
                  <Link
                    key={t.key}
                    href={t.href + qs}
                    aria-current={on ? "page" : undefined}
                    onClick={guard}
                    className={`relative flex h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-[11px] font-semibold leading-tight transition active:bg-black/5 dark:active:bg-white/10 ${
                      on
                        ? "text-neutral-900 dark:text-white"
                        : "text-neutral-500 hover:text-neutral-900 dark:text-white/60 dark:hover:text-white"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`h-0.5 w-4 shrink-0 rounded-pill ${on ? "bg-current" : "bg-transparent"}`}
                    />
                    <Icon />
                    {labelOf(t)}
                    <LinkPendingOverlay spinnerClassName="h-5 w-5" />
                  </Link>
                );
              })}
            </nav>
          );
          const railPages = rail.map((t) => ({ ...t, label: labelOf(t) }));
          // The bar's own pages already sit in the drawer's top row.
          const barItems = items;
          // The bookkeeper has one page: the menu keeps only the theme, like field's.
          if (access.role === "field" || access.role === "bookkeeper")
            return <AppMenu themeOnly open={open} onOpenChange={setOpen} />;
          return access.role === "office" ? (
            <AppMenu account qs={qs} top={top} railPages={railPages} barItems={barItems} open={open} onOpenChange={setOpen} />
          ) : (
            <AppMenu qs={qs} top={top} railPages={railPages} barItems={barItems} open={open} onOpenChange={setOpen} />
          );
        })()}
      </div>

      {/* iPAD AND UP: a rail down the left edge with every workspace; from 2xl
          a sidebar that also lists the current workspace's pages. Its width is
          --rail-w in globals.css, which is what the page moves right by. */}
      <nav
        aria-label="Workspaces"
        data-peek={peek || undefined}
        onPointerEnter={(e) => peekLater(true, e)}
        onPointerLeave={(e) => peekLater(false, e)}
        className={`rail-nav fixed inset-y-0 left-0 z-30 hidden w-[88px] flex-col gap-0.5 overflow-y-auto border-r border-line bg-page/95 px-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur transition-[width] duration-200 ease-out data-[peek]:shadow-xl dark:bg-ink/95 print:hidden pad:flex wide:w-[232px] wide:px-2`}
      >
        {rail.map((t) => {
          const on = t.key === railActive;
          const Icon = ICONS[t.key] ?? PinIcon;
          return (
            <div key={t.key} className={`group ${t.gap ? "mt-5" : ""}`}>
              <Link
                href={t.href + qs}
                aria-current={on ? "page" : undefined}
                onClick={guard}
                className={`relative flex flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight transition active:bg-accent/15 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px] ${
                  on
                    ? `bg-accent/10 text-accent dark:text-accent-soft`
                    : "text-neutral-500 hover:text-accent dark:text-neutral-400"
                }`}
              >
                <Icon />
                <span className="rail-label min-w-0">{labelOf(t)}</span>
                <LinkPendingOverlay spinnerClassName="h-5 w-5" />
              </Link>
            </div>
          );
        })}
        {/* Account — Appearance, alerts, the Assistant and Sign out. The ☰ menu
            held them, and it is hidden from `pad` up. */}
        <div className="mt-auto pt-2">
          {/* LopezRocks, above Account (owner, 2026-11-02): it left the home
              page when Admin and Office moved to the Jobs page. */}
          {/* Notes: opens the floating Notes card (NotesBug). Desktop only. */}
          <button
            type="button"
            onClick={openNotesBug}
            title="Jot a note, bug or feature request"
            className="relative mb-1 hidden w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight text-neutral-500 transition hover:text-accent active:bg-accent/15 dark:text-neutral-400 lg:flex wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px]"
          >
            <ClipboardIcon />
            <span className="rail-label min-w-0">Notes</span>
          </button>
          <button
            type="button"
            onClick={toggleKloi}
            aria-pressed={kloi.playing}
            title={
              kloi.failed
                ? "The stream did not start. Try again."
                : "Lopez Island's radio station, live"
            }
            className={`relative mb-1 flex w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight transition active:bg-accent/15 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px] ${
              kloi.playing
                ? "bg-accent/10 text-accent dark:text-accent-soft"
                : "text-neutral-500 hover:text-accent dark:text-neutral-400"
            }`}
          >
            <RadioIcon playing={kloi.playing} />
            <span className="rail-label min-w-0">
              {kloi.playing ? "Pause KLOI" : "Listen to KLOI"}
            </span>
          </button>
          {(kloi.castReady || kloi.castDevice) && (
            <button
              type="button"
              onClick={castKloi}
              aria-pressed={!!kloi.castDevice}
              title={kloi.castDevice ? `Stop casting to ${kloi.castDevice}` : "Play KLOI on a Chromecast or Google speaker"}
              className={`relative mb-1 flex w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight transition active:bg-accent/15 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px] ${
                kloi.castDevice
                  ? "bg-accent/10 text-accent dark:text-accent-soft"
                  : "text-neutral-500 hover:text-accent dark:text-neutral-400"
              }`}
            >
              <CastIcon />
              <span className="rail-label min-w-0">{kloi.castDevice ? "Stop cast" : "Cast KLOI"}</span>
            </button>
          )}
          {access.can("lopezrocks") && (
            <Link
              href="/lopezrocks"
              aria-current={isHereRoot("/lopezrocks") ? "page" : undefined}
              onClick={guard}
              className={`relative mb-1 flex flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight transition active:bg-accent/15 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px] ${
                isHereRoot("/lopezrocks")
                  ? "bg-accent/10 text-accent dark:text-accent-soft"
                  : "text-neutral-500 hover:text-accent dark:text-neutral-400"
              }`}
            >
              <RocksIcon />
              <span className="rail-label min-w-0">LopezRocks</span>
              <LinkPendingOverlay spinnerClassName="h-5 w-5" />
            </Link>
          )}
          {access.can("art") && (
            <Link
              href="/art/flock"
              aria-current={isHereRoot("/art/flock") ? "page" : undefined}
              onClick={guard}
              className={`relative mb-1 flex flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight transition active:bg-accent/15 wide:flex-row wide:gap-3 wide:px-3 wide:text-left wide:text-[13px] ${
                isHereRoot("/art/flock")
                  ? "bg-accent/10 text-accent dark:text-accent-soft"
                  : "text-neutral-500 hover:text-accent dark:text-neutral-400"
              }`}
            >
              <BoidsIcon />
              <span className="rail-label min-w-0">Boids</span>
              <LinkPendingOverlay spinnerClassName="h-5 w-5" />
            </Link>
          )}
          <AppMenu account />
          {/* The desktop widget's launcher sits beside the Hide arrow (owner,
              2026-11-11). Narrow rail: two small buttons in a row. */}
          <div className="rail-foot mt-1 flex h-[4.75rem] items-start justify-center gap-0.5 wide:justify-start">
            <RailWidgetButton />
            <button
              type="button"
              onClick={toggleRail}
              aria-label={railHidden ? "Show the labels" : "Hide the labels"}
              title={railHidden ? "Show the labels" : "Hide the labels"}
              className="flex flex-1 items-center justify-center rounded-card py-2 text-[15px] text-neutral-500 hover:text-accent dark:text-neutral-400 wide:justify-start wide:px-2"
            >
              {railHidden ? "›" : "‹"}
            </button>
          </div>
        </div>
      </nav>
    </>
  );
}
