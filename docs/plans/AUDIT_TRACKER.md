# Ascent System Audit Tracker

Status: in progress — 2026-11-28

Six-phase code audit of `companion` and `ascent-appscript`. Claude reads the
code and writes each phase report. Gemini reviews the report and directs fixes.

Audit baseline: `companion` at `origin/main` (production), commit `9fece544`.

## Phases

- [ ] **Phase 1:** API Routes & Write-Gates (`companion` — `src/app/api/**`) — *In Progress*
- [ ] **Phase 2:** Apps Script Sync, Locks & Triggers (`ascent-appscript`)
- [ ] **Phase 3:** Core Logic, Auth, Middleware & DB (`companion` — `src/lib/**`, `src/db/**`, middleware)
- [ ] **Phase 4:** Money, Billing & Reports (`companion` money pages + `ascent-appscript` reports)
- [ ] **Phase 5:** Config, Secrets & Deploy Safety (configs, env handling, ship scripts)
- [ ] **Phase 6:** Remaining UI & Critical Test Coverage

## Completed / Deferred Log

| Date | Phase | Finding | Decision | Notes |
|------|-------|---------|----------|-------|
| 2026-11-28 | 1 | — | Started | Read-only audit of 279 route files at `origin/main`. |
| 2026-11-28 | 1 | — | Report delivered | 1 Critical, 6 High, 17 Medium, 14 Low. Awaiting Gemini review. No code changed. |
| 2026-11-28 | 1 | — | Note | Local `main` was 273 commits behind production. Audit read `origin/main`. Pull before any fix. |
| 2026-12-08 | 1 | 1, 2, 3, 5, 6, 7, part of 4 and 23 | Fixed, landed | `db3a915c` "harden write gates…" (via `phase1-write-gate-hardening`). Gate added to 7 of the 8 finding-4 routes. |
| 2026-12-08 | 1 | 4 | Still open | `/api/jobs-hub/scan-bills` POST still has no `writesEnabled()`. |
| 2026-12-08 | 1 | — | Note | Production now has 293 route files (279 at audit). 14 new routes are not yet audited. |
| 2026-12-08 | — | — | Note | Local `main` fast-forwarded to production `5fca54dd`. `stuck/main-42ea7dfe` landed as `b65a9ff8`. |
| 2026-11-28 | 1 | Owner decisions needed | Open | (a) Should `lead` keep every bill-write route through the `recode` view? (b) Should `writesEnabled()` also cover Sheets/Drive/Gmail writes? |
