import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";

import { withSentryConfig } from "@sentry/nextjs";

import { CHANGE_DEPTH, buildChangeList, pageRoutesFrom } from "./src/lib/buildChanges.mjs";

/**
 * Which commit this bundle came from. Vercel sets the VERCEL_GIT_* system vars
 * on every deploy; a local build falls back to git, and to "" when git can't
 * answer. Never throws — a missing stamp shows as "unknown" in the Admin build
 * footer, which is not worth failing a production build over.
 */
function git(args) {
  try {
    return execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

/**
 * The last few commits, each with the lines it changed per page (newest first),
 * so the "new version live" banner can open the most-edited page. Vercel clones
 * a shallow history, so this may hold fewer commits than asked; an empty list
 * only means the banner reloads in place. Never throws.
 */
function recentPageChanges() {
  try {
    const pageFiles = readdirSync("src/app", { recursive: true })
      .map(String)
      .filter((f) => /(^|[\\/])page\.(tsx|ts|jsx|js)$/.test(f))
      .map((f) => f.split("\\").join("/"));
    const log = git(`log -n ${CHANGE_DEPTH} --no-renames --format=@%H --numstat`);
    return JSON.stringify(buildChangeList(log, pageRoutesFrom(pageFiles)));
  } catch {
    return "[]";
  }
}

// Read once, at config load, so the value is frozen into the bundle. `env`
// entries are string substitutions made at build time — they are what lets the
// footer render the build with no API call.
const BUILD = {
  APP_BUILD_SHA: process.env.VERCEL_GIT_COMMIT_SHA || git("rev-parse HEAD"),
  APP_BUILD_REF: process.env.VERCEL_GIT_COMMIT_REF || git("rev-parse --abbrev-ref HEAD"),
  APP_BUILD_MESSAGE: (process.env.VERCEL_GIT_COMMIT_MESSAGE || git("log -1 --pretty=%s")).split("\n")[0],
  APP_BUILD_TIME: new Date().toISOString(),
  APP_BUILD_ENV: process.env.VERCEL_ENV || "local",
  APP_BUILD_CHANGES: recentPageChanges(),
};

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: BUILD,
  // Overridable so a build can be run without stomping on `.next`. Two Next
  // builds (or a build and a running `next dev`) share `.next` and wipe each
  // other's manifests, which surfaces as ENOENT on pages-manifest.json during
  // "Collecting page data". Set NEXT_DIST_DIR for a build beside a dev server.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // pdf.js (src/lib/pdfLinks.ts) is loaded from node_modules at run time rather
  // than bundled: it is a large ESM build that expects its own file layout.
  serverExternalPackages: ["pdfjs-dist"],
  // Retired routes, all to Today. /more was "The Rest", the tile launchers'
  // overflow page (the header menu carries every page since 2026-09-29);
  // /coding and /stage were deleted the same day (Today lists the bills to
  // code). Not permanent, so a browser does not cache it if a route returns.
  async redirects() {
    return [
      ...["/more", "/coding", "/stage"].map((source) => ({ source, destination: "/", permanent: false })),
      // Page Map, Digest and Change Log left the Access page (2026-12-15); old
      // ?tab= links and bookmarks land on their own pages.
      { source: "/admin/access", has: [{ type: "query", key: "tab", value: "map" }], destination: "/admin/page-map", permanent: false },
      { source: "/admin/access", has: [{ type: "query", key: "tab", value: "digest" }], destination: "/admin/digest", permanent: false },
      { source: "/admin/access", has: [{ type: "query", key: "tab", value: "changelog" }], destination: "/admin/digest?tab=changelog", permanent: false },
      // Folded into Checks, 2026-10-18 (CONSOLIDATION_PLAN.md stage 2).
      { source: "/needs-review", destination: "/invoice-review?section=flagged", permanent: false },
      { source: "/taxable-lines", destination: "/invoice-review?section=taxable", permanent: false },
      // The job workbench's labor panel holds the same list (owner, 2026-10-18).
      { source: "/labor-review", destination: "/trackingsheet", permanent: false },
      // One job's board lives on the Jobs Hub (OVERHAUL_PLAN 3.3). The query
      // rides along, so stored finding links (?jobId&ym&focus) still land.
      // Sheet sync settings is a panel on the hub now (OVERHAUL_PLAN 3.3).
      { source: "/tracking-sheet", destination: "/jobs-hub", permanent: false },
      { source: "/trackingsheet", has: [{ type: "query", key: "jobId" }], destination: "/jobs-hub", permanent: false },
      // The all-jobs month (bills, labor, drafts, company tools) is the hub's
      // Month view now (OVERHAUL_PLAN Phase 7).
      { source: "/trackingsheet", destination: "/jobs-hub", permanent: false },
      // One Incoming Bills inbox (CONSOLIDATION_PLAN.md stage 3).
      { source: "/needs-project", destination: "/email?section=stuck", permanent: false },
      { source: "/vendor-mail", destination: "/email?section=mail", permanent: false },
      // Payroll (CONSOLIDATION_PLAN.md stage 5).
      { source: "/time-off/office", destination: "/payroll?section=timeoff", permanent: false },
      { source: "/time-sync", destination: "/payroll?section=sync", permanent: false },
      { source: "/labor-import", destination: "/payroll?section=labor", permanent: false },
      // Stage 6: Actions' buttons moved beside what they update; RFIs and
      // Course retired (owner, 2026-10-18).
      { source: "/actions", destination: "/email", permanent: false },
      { source: "/rfis", destination: "/", permanent: false },
      { source: "/course", destination: "/help", permanent: false },
      { source: "/course/:seg*", destination: "/help", permanent: false },
    ];
  },
  eslint: {
    // Lint runs in CI (.github/workflows/ci.yml), NOT in the deploy path.
    //
    // By default `next build` fails on any ESLint error, which would mean a
    // stray unescaped apostrophe blocks a Vercel production deploy — including
    // the mobile build loop, where the owner is shipping a fix from a phone and
    // cannot reasonably drop into an editor to appease a style rule. Type errors
    // still fail the build (tsc is not affected by this); only lint is decoupled.
    ignoreDuringBuilds: true,
  },
};

// Source maps are uploaded to Sentry only when an auth token is present. Without
// one — every local build, every CI run, and any clone without a Sentry account
// — upload is disabled and the build proceeds normally. Error reporting itself
// is gated separately on the DSN (src/lib/sentry.shared.ts); readable stack
// traces in Sentry are the only thing the token buys.
const hasSentryAuth = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Don't add Sentry's build noise to an already-chatty Vercel log.
  silent: true,
  sourcemaps: { disable: !hasSentryAuth },

  // NOT using tunnelRoute. It would proxy the browser SDK through our own domain
  // to dodge ad/tracker blockers, but it produced no route and no rewrite in this
  // setup — and src/middleware.ts matches every path except _next/static, so an
  // untunneled /monitoring would be redirected to /login anyway. A tunnel that
  // 404s silently discards EVERY client-side report, which is strictly worse than
  // sending direct. If it's wanted later, it needs its own PUBLIC entry in the
  // middleware and a verified route in the build output.

  // Strip Sentry's own debug logging from the client bundle.
  webpack: { treeshake: { removeDebugLogging: true } },
});
