"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAccess } from "@/components/AccessProvider";
import { useUsed } from "@/components/HomeActions";
import { toast } from "@/components/Toast";
import { CountBadge } from "@/components/ui";
import { cached } from "@/lib/homeFacts";

/**
 * Admin's Feature Request circle (owner, 2026-11-14), on every page
 * (owner, 2026-11-21). It opens the request form in a sheet. Mounted once in
 * `app/layout.tsx`. The /requests page has its own form, so the circle hides there.
 * Its badge counts the open requests (owner, 2026-12-09: the count lives here,
 * not in Needs attention).
 *
 * On a phone the circle covered Save buttons, so there it is a row at the top
 * of the bottom menu instead (owner, 2026-12-13); the row calls
 * `openFeatureRequest`. The circle shows from `pad` up.
 */

const OPEN_EVENT = "ascent:feature-request-open";
/** Opens the request form sheet from anywhere (the phone menu's row). */
export const openFeatureRequest = () => window.dispatchEvent(new Event(OPEN_EVENT));

/** Open feature requests, cached per tab for ten minutes. A failed read is 0. */
export function useOpenRequests(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    cached("open-requests", 10 * 60_000, async () => {
      const r = await fetch("/api/feature-requests", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const rows = ((await r.json()).requests ?? []) as { status: string }[];
      return rows.filter((x) => x.status === "open").length;
    })
      .then((c) => alive && setN(c))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [on]);
  return n;
}

// Loaded on first use, like the Home sheet it came from.
const Sheet = dynamic(() => import("@/components/Sheet").then((m) => m.Sheet), { ssr: false });
const FeatureRequestForm = dynamic(
  () => import("@/components/FeatureRequestForm").then((m) => m.FeatureRequestForm),
  { ssr: false },
);

export function FeatureRequestFab() {
  const { can, role } = useAccess();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const used = useUsed(open);
  const shows = role === "admin" && can("requests") && path !== "/requests";
  const openCount = useOpenRequests(shows);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  if (!shows) return null;

  return (
    <>
      <button
        type="button"
        aria-label={openCount ? `New feature request (${openCount} open)` : "New feature request"}
        onClick={() => setOpen(true)}
        className="fixed bottom-[calc(var(--tabbar-h)+1rem)] right-4 z-10 hidden h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-fg shadow-lg transition hover:bg-accent-hover active:scale-95 pad:flex"
      >
        <RequestMark />
        {openCount > 0 && <CountBadge n={openCount} className="absolute -right-1 -top-1" />}
      </button>

      {used && (
        <Sheet open={open} onClose={() => setOpen(false)} title="New feature request">
          {open && (
            <FeatureRequestForm
              onDone={() => {
                setOpen(false);
                toast("Request sent");
              }}
            />
          )}
          <Link
            href="/requests"
            onClick={() => setOpen(false)}
            className="mt-3 block min-h-11 py-2 text-[12px] font-semibold text-accent"
          >
            {openCount ? `See all requests (${openCount} open)` : "See all requests"}
          </Link>
        </Sheet>
      )}
    </>
  );
}

/** A speech bubble with a plus — ask for a feature. */
function RequestMark() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
      <path d="M12 9v6M9 12h6" />
    </svg>
  );
}
