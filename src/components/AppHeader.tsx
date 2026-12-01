"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { AscentLogo } from "@/components/AscentLogo";
import { GlobalSearch } from "@/components/GlobalSearch";
import { HEADER_TITLE_SLOT } from "@/components/HeaderTitle";
import { LinkPendingOverlay } from "@/components/LinkPending";
import { useCopy } from "@/components/CopyProvider";
import { locate } from "@/lib/workspaces";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useAccess } from "@/components/AccessProvider";
import { btn } from "@/components/ui";

/**
 * Sticky top chrome, on one line: the ☰ menu (every page, src/lib/workspaces.ts;
 * the office role gets the Account item instead),
 * the Ascent logo, the app's one search box, and Add bill.
 *
 * THE LOGO IS THE LIGHT/DARK SWITCH. It was a home link beside a separate ☀/☾
 * button; the bar's Today slot and the menu both carry home from every page, so
 * the mark takes the switch and the row loses a control.
 *
 * SEARCH is the widest item because "take me to a thing" is the question you ask
 * before any page can help you. It used to live on a second line under an
 * app-wide job picker; the picker now sits on Tracking Sheets, as that page's
 * own title, where the job in context actually means something. Job-scoped pages
 * still read `?jobId` from the URL — they just don't carry the control that sets
 * it.
 *
 * EXCEPT for the FIELD role. A crew member's whole app is the five pages on the
 * bottom bar — a box that searches vendors and bills is a keyboard in the way
 * of the one thing they came to do. Leads keep it.
 */
export function AppHeader() {
  const pathname = usePathname();
  const search = useSearchParams();
  const access = useAccess();
  const c = useCopy();
  const jobId = search.get("jobId") ?? "";

  // Admin-only deploy stamp: when the bundle in THIS tab was built, frozen in
  // by next.config.mjs (same source as the /admin build footer). A tab opened
  // before a deploy keeps its old stamp until it reloads — which is the point.
  // Formatted after mount: the server renders UTC, the phone Pacific, and a
  // differing string is a hydration error.
  const [deployedAt, setDeployedAt] = useState("");
  useEffect(() => {
    const d = new Date(process.env.APP_BUILD_TIME || "");
    if (!Number.isNaN(d.getTime())) {
      setDeployedAt(
        d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      );
    }
  }, []);

  /* THIS BAR'S HEIGHT IS NOT A CONSTANT — the row's controls are view-gated, and
     the browser's own font settings move it. Anything that has to start below it
     therefore has to be told, so the measurement is published as `--appheader-h`
     and every sticky column reads it (globals.css has the two utility classes).
     A hardcoded offset was under the real height, and sticky panels scrolled up
     under the bar. */
  // A callback ref rather than an effect: the bar is unmounted on /login and
  // remounted on the way out of it, and this fires on exactly those two events.
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const publish = () =>
      document.documentElement.style.setProperty(
        "--appheader-h",
        `${Math.round(el.getBoundingClientRect().height)}px`,
      );
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    observer.current = ro;
  }, []);

  if (pathname === "/login" || pathname === "/privacy") return null;

  // /add-bill keeps the job in context when there is one, so the button lands on
  // the job you are looking at rather than an empty form.
  // The page's name, for a phone's title area, when the page sets none itself.
  const found = locate(pathname);
  const fallbackTitle = pathname === "/" ? "Home" : found ? c(`home.dest.${found.tab.view}.label`) || found.tab.label : "";

  const addHref = jobId ? `/add-bill?jobId=${encodeURIComponent(jobId)}` : "/add-bill";

  return (
    /* `pt-[env(safe-area-inset-top)]`: the page is drawn edge to edge
       (`viewportFit: "cover"`, layout.tsx), and iOS does not always keep the
       web view below the status bar — newer iOS Home Screen apps and a
       rotation both draw under it. Without this pad the row slid under the
       clock and battery. The inset is 0 where nothing covers the top, and the
       pad is inside the measured box, so --appheader-h includes it.
       No fill (owner, 2026-11-21): the skin's page and its texture show
       through. The blur keeps the row readable over content scrolled under. */
    <div
      ref={measure}
      className="sticky top-0 z-20 pt-[env(safe-area-inset-top,0px)] border-b border-black/10 backdrop-blur dark:border-white/10 print:hidden"
    >
      <div className="relative flex items-center gap-1.5 px-2 py-2 sm:gap-2 pad:gap-3 pad:px-6">
        {/* No back button: back is a swipe right from the screen's left
            edge (SwipeBack, installed app). A browser tab has its own. */}
        {/* `inline-flex` on the BUTTON, not just the logo: a <button> lays its
            child out in a line box, and an inline-level logo then sits on that
            box's text baseline. The line-height strut adds its descender space
            BELOW the mark, which pushed the lockup 3.5px above centre. A flex
            container makes no line box, so the mark centres on its own height. */}
        <ThemeToggle className="inline-flex shrink-0 items-center rounded-control p-1 transition active:bg-accent/10">
          {/* Wordmark hidden on narrow / side-panel widths; icon always shows. */}
          <AscentLogo className="hidden sm:inline-flex" />
          <AscentLogo wordmark={false} className="sm:hidden" />
        </ThemeToggle>
        {/* PHONE: the page's title sits here (HeaderTitle portals into it; the
            name from lib/workspaces shows when a page sets none). From `pad`
            the page draws its own heading and this area is gone. */}
        <div id={HEADER_TITLE_SLOT} className="flex min-w-0 flex-1 items-center pl-1 pad:hidden">
          <span className="truncate text-[17px] font-bold leading-tight tracking-tight [&:not(:only-child)]:hidden">
            {fallbackTitle}
          </span>
        </div>
        {/* From `pad`, the flexible item — it absorbs whatever the buttons leave.
            The spacer keeps the rest right-aligned for the field role, which has
            no search box. On a phone the search is an icon that opens a field. */}
        {access.role === "field" ? <div className="hidden min-w-0 flex-1 pad:block" /> : <GlobalSearch />}
        {/* /add-bill rides the "bill-manage" gate — without the same check
            here the middleware bounces the person back to home. */}
        {access.can("bill-manage") && (
          <Link
            href={addHref}
            aria-label="Add a bill or estimate"
            className={btn("outline", "md", "relative ml-auto shrink-0 whitespace-nowrap")}
          >
            {/* The words cost the search box a third of its width on a phone;
                the plus alone carries it there. Outline, not a fill: a solid
                button was the brightest thing on every screen in dark. */}
            ＋<span className="hidden sm:inline"> Add doc</span>
            <LinkPendingOverlay spinnerClassName="h-4 w-4" />
          </Link>
        )}
      </div>
      {access.role === "admin" && deployedAt && (
        <p
          title={process.env.APP_BUILD_SHA?.slice(0, 7)}
          className="-mt-1.5 px-3 pb-1 text-right text-[10px] leading-none text-neutral-500 dark:text-neutral-400"
        >
          deployed {deployedAt}
        </p>
      )}
    </div>
  );
}
