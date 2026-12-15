"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useAccess } from "@/components/AccessProvider";
import { useUsed } from "@/components/HomeActions";
import { toast } from "@/components/Toast";
import { Button, CountBadge } from "@/components/ui";
import { cached } from "@/lib/homeFacts";

/**
 * Admin's Feature Request sheet (owner, 2026-11-14), on every page
 * (owner, 2026-11-21). Mounted once in `app/layout.tsx`; it owns the sheet and
 * listens for `openFeatureRequest`. The /requests page has its own form, so
 * the triggers hide there. The badge counts the open requests (owner,
 * 2026-12-09: the count lives here, not in Needs attention).
 *
 * There is no floating circle any more: it covered Save buttons, status
 * columns and totals. On a phone the trigger is a row at the top of the bottom
 * menu (owner, 2026-12-13). From `pad` up it is `RequestTrigger`, a small
 * button in the top bar beside Add doc. Both call `openFeatureRequest`.
 */

const OPEN_EVENT = "ascent:feature-request-open";
export interface RequestPrefill {
  title: string;
  detail: string;
}
/** Opens the request form sheet from anywhere (the phone menu's row). With a
 *  prefill (Page Map's plan), the form opens already filled in. */
export const openFeatureRequest = (prefill?: RequestPrefill | React.MouseEvent) =>
  window.dispatchEvent(
    new CustomEvent<RequestPrefill | undefined>(OPEN_EVENT, {
      // Used as an onClick handler too: a click event is not a prefill.
      detail: prefill && "title" in prefill && typeof prefill.title === "string" ? (prefill as RequestPrefill) : undefined,
    }),
  );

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

/** Top-bar button for desktop (from `pad`): opens the request sheet. */
export function RequestTrigger() {
  const { can, role } = useAccess();
  const path = usePathname();
  const shows = role === "admin" && can("requests") && path !== "/requests";
  const openCount = useOpenRequests(shows);
  if (!shows) return null;
  return (
    <Button
      variant="secondary"
      onClick={openFeatureRequest}
      title="Request a change"
      aria-label={openCount ? `Request a change (${openCount} open)` : "Request a change"}
      className="relative hidden shrink-0 pad:inline-flex"
    >
      <RequestMark />
      {openCount > 0 && <CountBadge n={openCount} className="absolute -right-2 -top-2" />}
    </Button>
  );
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
  const [prefill, setPrefill] = useState<RequestPrefill | undefined>();
  const used = useUsed(open);
  const shows = role === "admin" && can("requests") && path !== "/requests";
  const openCount = useOpenRequests(shows);

  useEffect(() => {
    const show = (e: Event) => {
      setPrefill((e as CustomEvent<RequestPrefill | undefined>).detail);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  if (!shows) return null;

  return (
    <>
      {used && (
        <Sheet open={open} onClose={() => setOpen(false)} title="New feature request">
          {open && (
            <FeatureRequestForm
              initial={prefill}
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
