import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { readBillingMonth } from "@/lib/billingMonth";
import { readHomeLayout } from "@/lib/homeLayoutStore";
import { DEFAULT_LAYOUT } from "@/lib/homeWidgets";
import { onboardingOpen } from "@/lib/onboarding/open";
import { PREVIEW_COOKIE, parsePreviewRole } from "@/lib/preview";
import { HomeClient } from "./HomeClient";

/**
 * The Assistant's front page — Today. The page itself is in HomeClient.tsx.
 *
 * This server half does two jobs the browser used to do after it had already
 * downloaded the page (Phase 2 of OVERHAUL_PLAN):
 *
 *   • A LEAD opens this app to clock in, so they land on Employee Time (owner,
 *     2026-09-30). FIELD lands on this Home, which carries its own Clock and
 *     Trip buttons (owner, 2026-11-30). A field or lead new hire with
 *     paperwork still open lands on Onboarding instead. Only an app OPEN
 *     redirects: a menu or bar tap to Today is a client navigation (it carries
 *     the RSC header), so the lead's Today slot and the menu still reach this
 *     page. A lead's refresh on Today lands on Time again.
 *   • The billing month for the masthead, and the office Home's widget layout
 *     (home_layouts), so neither is a request from the browser.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  let role = session?.user?.role ?? null;
  if (role === "admin") {
    // An admin previewing as a role sees that role's landing (see layout.tsx).
    role = parsePreviewRole((await cookies()).get(PREVIEW_COOKIE)?.value) ?? role;
  }

  if (role === "field" || role === "lead") {
    // Two signals, because either header can be missing: `rsc` marks an in-app
    // navigation, and `sec-fetch-dest` is "empty" for any fetch() but
    // "document" for a real page load (app open, refresh, typed URL).
    const h = await headers();
    const appOpen = !h.get("rsc") && h.get("sec-fetch-dest") !== "empty";
    // The Chrome side panel opens "/?jobId=…" to follow the JobTread job on
    // screen; that is a request for this page, not an app open.
    const asksForPage = "jobId" in (await searchParams);
    if (appOpen && !asksForPage) {
      const email = (session?.user?.email ?? "").trim().toLowerCase();
      if (email && (await onboardingOpen(email))) redirect("/onboarding");
      if (role === "lead") redirect("/employee-time");
    }
  }

  const office = role === "admin" || role === "office";
  const [month, layout] = await Promise.all([
    readBillingMonth(),
    office ? readHomeLayout(session?.user?.email ?? "") : DEFAULT_LAYOUT,
  ]);
  return <HomeClient month={{ ym: month.ym, override: month.override }} layout={layout} />;
}
