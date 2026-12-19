"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";

import { CastIcon, castLabel } from "@/components/KloiCast";
import { castKloi, toggleKloi, useKloi } from "@/lib/kloi";
import { useAccess } from "@/components/AccessProvider";
import { AppearanceCard } from "@/components/AppearanceCard";
import { Sheet } from "@/components/Sheet";
import { DesktopAlertsCard } from "@/components/DesktopAlertsCard";
import { ICONS, PinIcon } from "@/components/NavIcons";
import { openFeatureRequest, useOpenRequests } from "@/components/FeatureRequestFab";
import { useCopy, useCopyEdit } from "@/components/CopyProvider";
import { CountBadge, ListCard, ListRow, SectionLabel, btn } from "@/components/ui";
import {
  BAR_PIN_EVENT,
  BAR_PIN_KEY,
  EXTRA_LINKS,
  MENU_SINGLE_WORKSPACES,
  menuRows,
  TODAY,
  WORKSPACES,
  locate,
  reachableTabs,
  type BarItem,
  type WorkspaceTab,
} from "@/lib/workspaces";

/**
 * The header's ☰ menu — every page this person can open, by workspace, from
 * any page, for every role at every width. It replaced the desktop-only side
 * drawer, the home launchers, "The Rest" (/more) and All Pages (2026-09-29):
 * one list (src/lib/workspaces.ts), one menu.
 *
 * The current workspace opens at the top, so the next step of a job is one tap.
 * "Pin" lets a person put one page on the bottom bar, per device (it takes the
 * bar's last slot).
 * The footer carries the pages that belong to no workspace (the Assistant,
 * LopezRocks) and the account: Appearance, desktop alerts, and Sign out — the
 * per-device settings that used to sit at the foot of the home page.
 *
 * `account` is the sidebar's version (from `pad` up, where ☰ is hidden): an
 * "Account" item that opens the same drawer with only the footer — the
 * Assistant, Appearance, alerts and Sign out. The sidebar already lists the
 * pages, and pinning is a phone-bar thing.
 *
 * On a phone the menu has no button of its own: TabBar's swipe-up drawer opens
 * it (`open` + `onOpenChange`; owner, 2026-11-15). The header's ☰ is gone.
 *
 * The menu is a `Sheet` (OVERHAUL_PLAN 3.3): a bottom sheet on a phone, a side
 * panel from `pad` up. Sheet portals to <body>, which it must: the header
 * carries `backdrop-blur`, and a filtered element would contain the overlay.
 */

const MenuIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    className="h-5 w-5"
    aria-hidden
  >
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

const AccountIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    className="h-[19px] w-[19px] shrink-0"
    aria-hidden
  >
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </svg>
);

const ThemesIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="h-[19px] w-[19px] shrink-0"
    aria-hidden
  >
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H16a5 5 0 0 0 5-5c0-3.9-4-7-9-7Z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10" cy="7" r="1" />
    <circle cx="14.5" cy="7" r="1" />
  </svg>
);

/** The rail's pages in its own groups (a `gap` starts a new one), less the
 *  pages already on the bottom bar: the same key, or any of the same pages (a
 *  bar slot and a rail row can name one page under two keys). An emptied
 *  group is dropped. */
function railGroups(pages: BarItem[], bar: BarItem[] = []): BarItem[][] {
  const path = (href: string) => href.split("?")[0];
  const onBar = new Set(bar.flatMap((b) => [b.href, ...b.covers].map(path)));
  const barKeys = new Set(bar.map((b) => b.key));
  const covered = (t: BarItem) => barKeys.has(t.key) || [t.href, ...t.covers].some((h) => onBar.has(path(h)));
  const groups: BarItem[][] = [];
  for (const t of pages) {
    if (t.gap || groups.length === 0) groups.push([]);
    if (!covered(t)) groups[groups.length - 1].push(t);
  }
  return groups.filter((g) => g.length > 0);
}

export function AppMenu({
  qs = "",
  account = false,
  pages = false,
  themeOnly = false,
  top,
  railPages,
  barItems,
  open: openProp,
  onOpenChange,
}: {
  qs?: string;
  /** Phone drawer: icon rows (the rail's items) shown first, above the lists. */
  top?: React.ReactNode;
  /** Admin and office phone drawer: the page list is the desktop rail's, in its
   *  order, one row per item, no sub pages (owner, 2026-12-01). */
  railPages?: BarItem[];
  /** The bottom bar's slots: the drawer's top row already shows them, so the
   *  page list leaves them out (pinning still lists all). */
  barItems?: BarItem[];
  /** Controlled by the phone bar's drawer: no trigger button is drawn. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  account?: boolean;
  /** Account drawer only: also list one row per workspace. The office phone has
   *  no ☰ (owner, 2026-10-18), so this is its way to an off-bar page. */
  pages?: boolean;
  /** Phone drawer for field staff (owner, 2026-11-21): the theme selector and nothing else. */
  themeOnly?: boolean;
}) {
  const access = useAccess();
  const c = useCopy();
  const copyEdit = useCopyEdit();
  const pathname = usePathname();
  const controlled = openProp !== undefined;
  const [openState, setOpenState] = useState(false);
  const open = controlled ? openProp : openState;
  const setOpen = (v: boolean) => (controlled ? onOpenChange?.(v) : setOpenState(v));
  const kloi = useKloi();
  const [pinning, setPinning] = useState(false);
  const [pin, setPinState] = useState("");
  // Admin's phone drawer opens with New feature request: on a phone the
  // floating circle covered Save buttons (owner, 2026-12-13).
  const requestRow =
    controlled && access.role === "admin" && access.can("requests") && pathname !== "/requests";
  const openRequests = useOpenRequests(requestRow);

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

  // A menu whose whole job is to navigate has to close when it does.
  useEffect(() => {
    setOpenState(false);
    onOpenChange?.(false);
    setPinning(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    try {
      setPinState(localStorage.getItem(BAR_PIN_KEY) ?? "");
    } catch {
      /* storage blocked — pinning just will not stick */
    }
  }, [open]);

  const togglePin = (view: string) => {
    const next = pin === view ? "" : view;
    try {
      if (next) localStorage.setItem(BAR_PIN_KEY, next);
      else localStorage.removeItem(BAR_PIN_KEY);
    } catch {
      /* storage blocked — nothing to keep */
    }
    setPinState(next);
    setPinning(false);
    window.dispatchEvent(new Event(BAR_PIN_EVENT));
  };

  const here = locate(pathname)?.workspace.id;
  const workspaces = WORKSPACES.map((w) => ({ ...w, tabs: reachableTabs(w, access.can) }))
    .filter((w) => w.tabs.length > 0)
    .sort((a, b) => Number(b.id === here) - Number(a.id === here));
  const extras = EXTRA_LINKS.filter((t) => access.can(t.view));
  // The boids sim sits under the admin-only `art` view (it reads every bill line).
  const showBoids = !pinning && access.can("art");
  const row = (t: WorkspaceTab) =>
    pinning && t.view ? (
      <ListRow
        key={t.href}
        onClick={() => togglePin(t.view)}
        label={c(`home.dest.${t.view}.label`) || t.label}
        chevron={false}
        trailing={
          <span
            aria-hidden
            className={`shrink-0 text-sm ${pin === t.view ? "text-accent dark:text-accent-soft" : "text-neutral-400 dark:text-neutral-500"}`}
          >
            {pin === t.view ? "★" : "☆"}
          </span>
        }
      />
    ) : (
      <ListRow
        key={t.href}
        href={t.href + qs}
        label={c(`home.dest.${t.view}.label`) || t.label}
        desc={c(`home.dest.${t.view}.desc`) || t.desc}
        className={pathname === t.href ? "bg-accent/5" : ""}
      />
    );

  const signOutBlock = (
    <div className="border-t border-line pt-4 text-center">
      <p className="text-xs text-neutral-500">
        Signed in — access level: <span className="font-semibold">{access.role}</span>
      </p>
      {access.role === "admin" && deployedAt && (
        <p title={process.env.APP_BUILD_SHA?.slice(0, 7)} className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
          deployed {deployedAt}
        </p>
      )}
      <button
        type="button"
        onClick={() => signOut({ callbackUrl: "/login" })}
        className={btn("secondary", "md", "mt-3")}
      >
        Sign out
      </button>
    </div>
  );

  return (
    <>
      {controlled ? null : account ? (
        // Styled as one of the sidebar's own items (TabBar's rail links).
        // Themes sits right below Account and opens the same drawer, so people
        // see the themes exist (owner, 2026-11-23).
        <>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="flex w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight text-neutral-500 transition hover:text-accent active:bg-accent/15 dark:text-neutral-400 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px]"
        >
          <AccountIcon />
          <span className="rail-label min-w-0">Account</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="flex w-full flex-col items-center gap-1 rounded-card px-1 py-2 text-center text-[11px] font-semibold leading-tight text-neutral-500 transition hover:text-accent active:bg-accent/15 dark:text-neutral-400 wide:flex-row wide:gap-3 wide:px-2 wide:text-left wide:text-[13px]"
        >
          <ThemesIcon />
          <span className="rail-label min-w-0">Themes</span>
        </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Menu"
          aria-expanded={open}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-control text-neutral-500 transition hover:text-accent active:bg-accent/10"
        >
          <MenuIcon />
        </button>
      )}

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        expandable={false}
        label={account ? "Account" : "Menu"}
        title={
          <div className="flex items-center gap-3">
            <span className="flex-1">{account ? "Account" : "Menu"}</span>
            {!account && !themeOnly && (
              <button
                type="button"
                onClick={() => setPinning((was) => !was)}
                className="text-[11px] font-semibold text-accent hover:underline dark:text-accent-soft"
              >
                {pinning ? "Done" : "Pin to bar"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close menu"
              className="text-lg leading-none text-neutral-500 transition hover:text-accent"
            >
              ✕
            </button>
          </div>
        }
      >
        {themeOnly ? (
          <div className="space-y-4 py-1">
            <AppearanceCard />
            {signOutBlock}
          </div>
        ) : (
        <div className="space-y-4 py-1">
          {pinning && (
            <p className="text-[12px] text-neutral-500 dark:text-neutral-400">
              Tap a page to put it on the bottom bar, in the last slot. This device only.
            </p>
          )}
          {!pinning && requestRow && (
            <ListCard>
              <ListRow
                onClick={() => {
                  setOpen(false);
                  openFeatureRequest();
                }}
                label="New feature request"
                desc="Ask for a change or a new feature"
                badge={openRequests > 0 ? <CountBadge n={openRequests} /> : undefined}
              />
            </ListCard>
          )}
          {!pinning && (!account || pages || railPages) && top}
          {!pinning &&
            railPages &&
            railGroups(railPages, barItems).map((group) => (
              <ListCard key={group[0].key}>
                {group.map((t) => {
                  const Icon = ICONS[t.key] ?? PinIcon;
                  return (
                    <ListRow
                      key={t.key}
                      href={t.href + qs}
                      icon={<Icon />}
                      label={t.label}
                      // Only the row for this page. `here` is undefined off
                      // every workspace (Home), and so is a single page's
                      // `workspace`: compared bare, every one of them lit.
                      className={(t.workspace && here === t.workspace) || pathname === t.href ? "bg-accent/5" : ""}
                    />
                  );
                })}
              </ListCard>
            ))}
          {!pinning && !account && !railPages && <ListCard>{row(TODAY)}</ListCard>}

          {!account &&
            (pinning || !railPages) &&
            workspaces.map((w) =>
              MENU_SINGLE_WORKSPACES.has(w.id) ? (
                <ListCard key={w.id}>
                  {pinning ? (
                    row(w.tabs[0])
                  ) : (
                    <ListRow
                      href={w.tabs[0].href + qs}
                      label={w.title}
                      desc={w.desc}
                      className={pathname === w.tabs[0].href ? "bg-accent/5" : ""}
                    />
                  )}
                </ListCard>
              ) : (
                <div key={w.id} className="space-y-1.5">
                  <SectionLabel>{w.title}</SectionLabel>
                  <ListCard>{(pinning ? w.tabs : menuRows(w.id, w.tabs)).map(row)}</ListCard>
                </div>
              ),
            )}

          {account && pages && !railPages && !pinning && (
            <div className="space-y-1.5">
              <SectionLabel>Pages</SectionLabel>
              <ListCard>
                {workspaces.map((w) => (
                  <ListRow
                    key={w.id}
                    href={w.tabs[0].href + qs}
                    label={w.title}
                    desc={w.desc}
                    className={here === w.id ? "bg-accent/5" : ""}
                  />
                ))}
              </ListCard>
            </div>
          )}

          {(!pinning || extras.length > 0 || showBoids) && (
            <div className="space-y-1.5">
              <SectionLabel>More</SectionLabel>
              <ListCard>
                {!pinning && (
                  <ListRow
                    onClick={toggleKloi}
                    label={kloi.playing ? "Pause KLOI" : "Listen to KLOI"}
                    desc={
                      kloi.failed
                        ? "The stream did not start. Try again."
                        : "Lopez Island's radio station, live"
                    }
                    chevron={false}
                    trailing={
                      <span
                        aria-hidden
                        className="shrink-0 text-base text-accent dark:text-accent-soft"
                      >
                        {kloi.playing ? "❚❚" : "▶"}
                      </span>
                    }
                  />
                )}
                {!pinning && (kloi.castReady || kloi.castDevice) && (
                  <ListRow
                    onClick={castKloi}
                    label={castLabel(kloi.castDevice)}
                    desc={
                      kloi.castDevice
                        ? "KLOI plays on the speaker, not this phone"
                        : "Play KLOI on a Chromecast or Google speaker"
                    }
                    chevron={false}
                    trailing={
                      <span aria-hidden className="shrink-0 text-accent dark:text-accent-soft">
                        <CastIcon />
                      </span>
                    }
                  />
                )}
                {extras.map(row)}
                {showBoids && (
                  <ListRow
                    href="/art/flock"
                    label="Boids"
                    desc="The job flock, a live simulation of the company's rows"
                    className={pathname.startsWith("/art/flock") ? "bg-accent/5" : ""}
                  />
                )}
              </ListCard>
            </div>
          )}

          {copyEdit.canEdit && (
            <ListCard>
              <ListRow
                onClick={() => {
                  copyEdit.setEditing(!copyEdit.editing);
                  setOpen(false);
                }}
                label={copyEdit.editing ? "Stop editing page text" : "Edit page text"}
                desc="Tap any outlined text on a page to reword it. Admin only."
                chevron={false}
              />
            </ListCard>
          )}

          <div className="space-y-1">
            <AppearanceCard />
            <DesktopAlertsCard />
          </div>

          {signOutBlock}
        </div>
        )}
      </Sheet>
    </>
  );
}
