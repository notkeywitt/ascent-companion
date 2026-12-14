"use client";

import { Suspense } from "react";
import Link from "next/link";
import { btn } from "@/components/ui";
import { useAccess } from "@/components/AccessProvider";
import { HomeJobBoard } from "@/components/HomeJobBoard";
import { FieldHome } from "@/components/FieldHome";
import { HomeLeadBoard } from "@/components/HomeLeadBoard";
import { HomeMasthead, type MastheadMonth } from "@/components/HomeMasthead";
import { OfficeHome } from "@/components/OfficeHome";
import { RemindersCard } from "@/components/Reminders";
import { TodayQueue } from "@/components/TodayQueue";
import { YearRibbon } from "@/components/YearRibbon";
import type { HomeLayout } from "@/lib/homeWidgets";

/**
 * The Assistant's front page — Today. The server half is page.tsx: it sends a
 * lead on to Employee Time and passes in the billing month and the person's
 * widget layout.
 *
 * ADMIN and OFFICE get OfficeHome (OVERHAUL_PLAN Phase 4, 2026-11-13): one
 * "Needs attention" count, the This week widget, one to-do list, the phone's four
 * action buttons and the desktop widgets. Nothing on it repeats a page: the
 * stuck-vendor and no-job banners became rows under "Needs attention" (the
 * stuck-vendor pop-up still finds you on any page), and the Jobs page's
 * map and list stay on /jobs-hub.
 *
 * FIELD and LEAD both get FieldHome (owner, 2026-12-14): the Today card, the
 * Clock and Trip buttons, notifications, the map strip with the radio and
 * LopezRocks, and the request row. A lead's own parts ride in it — the masthead
 * on top, then reminders, Needs you and the job board under the map; each
 * self-gates on its own view, so nothing a lead could open before is lost.
 * Field opens the app on this Home; a lead opens on Time and reaches it by
 * tapping Home.
 */

function Home({ month, layout }: { month: MastheadMonth; layout: HomeLayout }) {
  const access = useAccess();

  /* ADMIN and OFFICE: their own Home. */
  if (access.role === "admin" || access.role === "office") {
    return (
      <main className="w-full px-4 pb-[calc(var(--tabbar-h)+2.5rem)] pt-3 pad:px-7 pad:pt-5">
        {/* The year ribbon runs faded behind the masthead's line, under the billing month. */}
        <HomeMasthead month={month} backdrop={<YearRibbon />} />
        <OfficeHome layout={layout} />
      </main>
    );
  }
  if (access.role === "field") return <FieldHome />;
  return <FieldHome top={<HomeMasthead month={month} />} extras={<LeadExtras />} />;
}

/** LEAD (and a session with no role): what the lead Home carried besides the field parts. */
function LeadExtras() {
  const access = useAccess();

  return (
    <>
      {/* Reminders with a date, then what needs this person — one row per kind
          of work, each with its count. */}
      <RemindersCard className="" />
      <TodayQueue />

      {/* Budget + calendar position for a lead's own job, as one wide panel.
          Self-hiding (see HomeJobBoard). */}
      <HomeJobBoard />

      {/* The pipeline — self-gating on the `leads` view, so a lead phone
          without it never fetches it. */}
      <HomeLeadBoard />

      {/* No views at all — don't leave a blank page. This happens when the
          session carries no identity/role (e.g. signed in with the temporary
          shared password rather than Google). Offer a way back to Google. */}
      {access.views.size === 0 && (
        <div className="rounded-card border border-dashed border-neutral-300 px-6 py-8 text-center dark:border-neutral-700">
          <p className="text-sm font-semibold">No views are available for your account yet.</p>
          <p className="mx-auto mt-2 max-w-sm text-xs text-neutral-500">
            If you signed in with the temporary password, sign in with Google to load your access.
            Otherwise, ask an admin to grant you access.
          </p>
          <Link href="/login" className={btn("primary", "md", "mt-4")}>
            Sign in with Google
          </Link>
        </div>
      )}
    </>
  );
}

export function HomeClient({ month, layout }: { month: MastheadMonth; layout: HomeLayout }) {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-neutral-500">Loading…</main>}>
      <Home month={month} layout={layout} />
    </Suspense>
  );
}
