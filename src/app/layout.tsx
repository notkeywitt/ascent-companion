import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AppHeader } from "@/components/AppHeader";
import { TabBar } from "@/components/TabBar";
import { ToastHost } from "@/components/Toast";
import { AccessProvider } from "@/components/AccessProvider";
import { FlockSaver } from "@/components/FlockSaver";
import { CopyProvider } from "@/components/CopyProvider";
import { CopyInPlace } from "@/components/CopyInPlace";
import { StuckVendorPopup, StuckVendorsProvider } from "@/components/StuckVendors";
import { StuckBillsHost } from "@/components/StuckBillDialog";
import { RemindersPopup } from "@/components/Reminders";
import { BillMoveProvider } from "@/components/BillMove";
import { NoticeCenter } from "@/components/Notices";
import { NewVersionNotice } from "@/components/NewVersionNotice";
import { UsageBeacon } from "@/components/UsageBeacon";
import { MileageOutbox } from "@/components/MileageOutbox";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { cookies } from "next/headers";
import { auth, roleBaseFor } from "@/auth";
import { ALL_VIEW_IDS, resolveAllowedViews, type Role } from "@/lib/views";
import { loadCopyOverrides } from "@/lib/copyService";
import { loadRoleMenu } from "@/lib/roleMenuService";
import { loadRoleBar } from "@/lib/roleBarService";
import { PREVIEW_COOKIE, parsePreviewRole } from "@/lib/preview";
import { PreviewBanner } from "@/components/PreviewBanner";
import { SplashScreen } from "@/components/SplashScreen";
import { TimeBug } from "@/components/TimeBug";
import { NotesBug } from "@/components/NotesBug";
import { FeatureRequestFab } from "@/components/FeatureRequestFab";
import { PullToRefresh } from "@/components/PullToRefresh";
import { AppScrollKeeper } from "@/components/AppScrollKeeper";
import { SwipeBack } from "@/components/SwipeBack";
import { RouteLoadingScreen } from "@/components/RouteLoadingScreen";
import { noAuthConfigured } from "@/lib/authMode";
import { loadUserSkin } from "@/lib/userSkin";
import { SKIN_SET_ATTR } from "@/lib/palette";

// Brand web typeface (Brand Guidelines p.22 — Roboto is the sanctioned web
// alternative to the print primary, LL Medium). Exposed as a CSS var wired into
// Tailwind's `font-sans` so the whole app renders in it.
//
// The font files live in the repo (src/app/fonts, SIL Open Font License), not
// on Google Fonts: a `next/font/google` build downloads them, and a failed
// download failed a production build on 2026-10-29. One variable file covers
// every weight from 100 to 900.
const roboto = localFont({
  src: "./fonts/roboto-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-roboto",
  display: "swap",
});

// Monospace is still wanted where columns must line up (log output, CSV import
// previews), but the browser default for `font-mono` is Courier, which reads as
// a different typeface entirely. Roboto Mono keeps the alignment inside the
// brand family, so nothing in the app renders as Courier.
// Shop Manual skin only (THEME.md, "Skins"). Jost is a free (SIL OFL) revival
// of Futura, the face of the 1970s shop textbook the skin is drawn from.
// `preload: false`: a device on another skin never downloads it.
const jost = localFont({
  src: "./fonts/jost-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-jost",
  display: "swap",
  preload: false,
});

// Vice skin only (THEME.md, "Skin 4"). Anton is a free (SIL OFL) condensed
// caps face for titles, close to the GTA VI title cards. Not preloaded.
const anton = localFont({
  src: "./fonts/anton-latin-400-normal.woff2",
  weight: "400",
  variable: "--font-anton",
  display: "swap",
  preload: false,
});

const robotoMono = localFont({
  src: "./fonts/roboto-mono-latin-wght-normal.woff2",
  weight: "100 700",
  variable: "--font-roboto-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Ascent Assistant",
  description: "JobTread coding, unbilled expenses, and invoice staging",
  appleWebApp: {
    capable: true,
    title: "Ascent",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // The default is Website · Dark on every device, so the status bar is its
  // ground (#0A0A0A) whatever the OS prefers. The server cannot see a device
  // that chose light, so that device keeps a dark status bar.
  themeColor: "#0A0A0A",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Resolve the signed-in user's role + view set once, server-side, and hand it
  // to the (client) nav so it renders only what they can see. When neither auth
  // mechanism is configured (local dev) the app is open, so treat as admin/all.
  // Office-edited page copy (Admin → Page Text). Read alongside the session so
  // edited wording is server-rendered — no client fetch, no flash of old text.
  // Falls back to {} (i.e. the shipped English) if the DB is unreachable.
  // The two reads do not depend on each other, so they run together.
  const [session, copyOverrides] = await Promise.all([auth(), loadCopyOverrides()]);
  // The skin an admin pushed to this person (/admin → Skins), or null. Applied
  // once per push per device; the person can change it after. The REAL
  // signed-in email, so a role preview does not change it.
  const setSkin = await loadUserSkin(session?.user?.email);
  const devOpen = noAuthConfigured();
  let role: Role = "field";
  let views: string[] = [];
  if (session?.user) {
    role = session.user.role ?? "field";
    views = [
      ...resolveAllowedViews(role, session.user.viewsAllow, session.user.viewsDeny, session.user.roleBase),
    ];
  } else if (devOpen) {
    role = "admin";
    views = ALL_VIEW_IDS;
  }

  // Role preview: an admin can view the app AS another role to check that
  // role's home page (see src/lib/preview.ts). The cookie is honored ONLY when
  // the signed-in user is really an admin — a lesser role can't self-elevate,
  // and because preview only narrows the launcher it never grants real access
  // (middleware still runs against the true session). We swap in the role's
  // live view set (role defaults included) so the launcher renders exactly as
  // that role would see it.
  let previewRole: Role | null = null;
  // The REAL role, before any preview narrows it: editing page text in place
  // stays an admin's tool whichever role they are looking through.
  const isAdmin = role === "admin";
  if (role === "admin") {
    const store = await cookies();
    previewRole = parsePreviewRole(store.get(PREVIEW_COOKIE)?.value);
    if (previewRole) {
      role = previewRole;
      views = previewRole === "admin" ? [...ALL_VIEW_IDS] : await roleBaseFor(previewRole);
    }
  }
  // The role's side-menu edit (Admin → Access → Side Menu), after any preview,
  // so a preview shows that role's menu. Falls back to the shipped menu.
  const menu = await loadRoleMenu(role);
  // The role's saved bottom bar (Admin → Access → Bottom Bar).
  const bar = await loadRoleBar(role);

  return (
    <html lang="en" className={`${roboto.variable} ${robotoMono.variable} ${jost.variable} ${anton.variable}`}
      {...(setSkin ? { [SKIN_SET_ATTR]: setSkin } : {})}
    >
      <head>
        {/* Theme, palette and any theme-editor draft, set on <html> BEFORE the
            first paint. All three are per-device choices held in localStorage,
            so the server cannot know them and a React effect would run one
            frame too late — the page would flash the wrong ground. See
            src/lib/palette.ts and src/lib/paletteDraft.ts for the three keys,
            src/components/AppearanceCard.tsx and /theme for the controls.

            The draft loop writes the same inline custom properties `applyDraft`
            does, which is what carries an open draft across a navigation. It
            validates each value as a 6-digit hex before writing, so a hand-
            mangled localStorage entry cannot inject a declaration.

            Website · Dark is the default for every device (owner, 2026-10-16):
            no stored theme means dark, whatever the OS prefers. The
            `appearanceReset` stamp cleared every device's stored theme and
            palette ONCE, so everyone started there; a choice made after it
            sticks. Bump the date to reset everyone again. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var e=document.documentElement;if(localStorage.getItem('appearanceReset')!=='2026-10-16'){localStorage.removeItem('theme');localStorage.removeItem('palette');localStorage.setItem('appearanceReset','2026-10-16');}var t=localStorage.getItem('theme');var d=t!=='light';if(d)e.classList.add('dark');var a=e.getAttribute('" + SKIN_SET_ATTR + "');if(a&&localStorage.getItem('skinPushed')!==a){localStorage.setItem('palette',a.split('@')[0]);localStorage.setItem('skinPushed',a);}var p=localStorage.getItem('palette');if(p!=='guidelines'&&p!=='shopmanual'&&p!=='vice')p='website';e.setAttribute('data-palette',p);if(localStorage.getItem('railHidden')!=='0')e.setAttribute('data-rail','hidden');var j=localStorage.getItem('paletteDraft');if(j){var s=JSON.parse(j)[p];if(s){var v=Object.assign({},s.shared,s[d?'dark':'light']);for(var k in v){var m=/^#?([0-9a-f]{6})$/i.exec(v[k]);if(m){var n=parseInt(m[1],16);e.style.setProperty('--'+k,(n>>16&255)+' '+(n>>8&255)+' '+(n&255));}}}}}catch(e){}})();",
          }}
        />
      </head>
      <body className="min-h-screen font-sans antialiased">
        {/* The app-open cover: the loading line, painted before anything else
            and cleared once the app is interactive and the page has streamed
            in (src/app/loading.tsx marks that wait). */}
        <SplashScreen />
        {/* The same screen for a page transition — from the tap until the next
            page renders, at double speed. The app-open cover handles the hard
            loads this can't see (a typed URL, a refresh, a cold PWA start). */}
        <RouteLoadingScreen />
        {/* Role preview lens (admin-only) — narrows the whole app to a given
            role's views and carries the way back. Rendered above the header so
            it's always the first thing in view while a preview is active. */}
        {previewRole && <PreviewBanner role={previewRole} />}
        {/* Track page views for signed-in users (Admin → Activity). The route
            no-ops without a session, so it's inert in dev-open mode too. */}
        {session?.user && <UsageBeacon />}
        {/* A mileage trip saved just before the app closed: sent again here, on
            whatever page opens next (src/lib/mileageOutbox.ts). */}
        {session?.user && <MileageOutbox />}
        <CopyProvider overrides={copyOverrides} canEdit={isAdmin}>
        {/* Admin: edit registry text where it sits (the menu's "Edit page text"). */}
        <CopyInPlace />
        <AccessProvider role={role} views={views} menu={menu} bar={bar}>
            {/* Bills whose vendor has no JobTread account are imported but never
                pushed, and the failure is otherwise invisible. The provider checks
                once per load (only for users who can act on it); the popup finds
                them on whatever page they opened, and the Home banner keeps it
                visible after the popup is dismissed. */}
            <StuckVendorsProvider>
            {/* Moving a bill between jobs is a 30-90s void+recreate in Apps
                Script. The provider owns that request from up here so the page
                that started it can be closed or navigated away from, and its
                progress banner follows the user to whatever page they open. */}
            <BillMoveProvider>
              {/* Everything the help overlay treats as "the page": the header,
                  the content and the tab bar, in ONE element it can scale into
                  its stage with a single transform. Nothing else belongs in
                  here — the overlay's own chrome must not scale with it. */}
              {/* Desktop screen saver: the Job Flock after five idle minutes,
                  for people who can open the art pages (src/components/FlockSaver.tsx). */}
              {(session?.user || devOpen) && <FlockSaver />}
              <div id="app-shell">
              <Suspense fallback={null}>
                <AppHeader />
              </Suspense>
              {/* Notices — announcements office/admin push to the team. The
                  banner stack sits here, in the flow under the header, so it
                  reads as app chrome on every page rather than as part of the
                  page's own content; the popup surface it also owns is fixed,
                  so it does not care where it is mounted. */}
              {session?.user && <NoticeCenter />}
              {/* Admin: says when a newer build is live, so a refresh is not a guess. */}
              {isAdmin && <NewVersionNotice />}
              {/* A box-less wrapper, kept from the retired refresh boundary:
                  admin-written page guides (src/lib/pageGuide.ts) locate an
                  element by its tag path under #app-shell, and removing this
                  level would move every one of them. */}
              <div className="contents">{children}</div>
              {/* Bottom tab bar — the fast path between the pages opened all
                  day. Gated on the same view ids as the launcher, so it only
                  ever shows destinations this role can actually reach. */}
              <Suspense fallback={null}>
                <TabBar />
              </Suspense>
              <StuckVendorPopup />
              {/* Fix a bill that can't reach JobTread over any page: opened by
                  Needs attention's stuck row and the Stuck list. */}
              {(session?.user || devOpen) && <StuckBillsHost />}
              {/* Reminders with a date ("Pay LSWDD by Monday") pop up on their due date. */}
              {session?.user && <RemindersPopup />}
              </div>
              {/* The floating time clock — desktop only, while you are on the
                  clock. Outside #app-shell. */}
              {(session?.user || devOpen) && <TimeBug />}
              {/* The floating Notes card — desktop only, opened by the rail's Notes button. */}
              {(session?.user || devOpen) && <NotesBug />}
              {/* Admin's Feature Request circle, on every page. */}
              {(session?.user || devOpen) && <FeatureRequestFab />}
              {/* Pull down from the top to reload — installed app only. Outside
                  #app-shell for the same reason as the help mark. */}
              <PullToRefresh />
              {/* Installed app only: the page scrolls inside #app-shell, so
                  page-to-page scroll (top on a new page, back to where you
                  were) is done here, not by the browser. */}
              <Suspense fallback={null}>
                <AppScrollKeeper />
              </Suspense>
              {/* Swipe right from the left edge to go back — installed app
                  only. It replaced the header's back button. */}
              <SwipeBack />
              {/* Save confirmations from toast() (components/Toast). Outside
                  #app-shell like the help mark. */}
              <ToastHost />
            </BillMoveProvider>
            </StuckVendorsProvider>
        </AccessProvider>
        </CopyProvider>
        {/* Vercel Web Analytics and Speed Insights (Phase 2 of OVERHAUL_PLAN).
            Both are no-ops until the owner turns them on in the Vercel project. */}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
