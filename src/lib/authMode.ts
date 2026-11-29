/**
 * One answer to "is any sign-in method configured at all?".
 *
 * PURE module — safe on the edge runtime and in a route handler alike.
 *
 * Several places need this to keep `npm run dev` usable on a laptop with no
 * Google OAuth client: src/middleware.ts, /api/pave, /api/digest/run,
 * /api/invoice-review/run, /api/invoice-review/learn, and the root layout. They
 * each spelled the test out by hand, and each had to be edited when the shared
 * password was retired. One function now, so the next change is one line.
 *
 * This is a fail-open branch: every caller treats `true` as "let it through".
 * So it answers `true` ONLY under `next dev` (NODE_ENV "development"). A
 * production or preview deployment that lost AUTH_GOOGLE_ID gets `false`, and
 * every caller refuses: middleware sends the person to /login, the API helpers
 * answer 401/403. Finding H-4 of the September 2026 security review, closed
 * 2026-11-28 with the owner's ok. The check sits here, not in middleware, so
 * every caller above gets it at once.
 */

/** True when no sign-in method is configured on a local dev machine. */
export function noAuthConfigured(): boolean {
  return process.env.NODE_ENV === "development" && !process.env.AUTH_GOOGLE_ID;
}
