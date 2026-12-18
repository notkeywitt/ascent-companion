# Refactor slices — ascent-companion

Status: in progress — 2026-12-18 (Slice 1 done)

Measured 2026-12-18 on `main` (`04d3af5f`). Read-only survey; nothing in `src/` changed.

## Inventory

**Size.** 1,542 tracked files, 12.9 MB (the brief's 10.1 MB / 1,176 is stale).

| Area | Bytes | Files |
|---|---:|---:|
| `src/app` | 5.15 MB | 666 |
| `src/lib` | 4.60 MB | 618 |
| `src/components` | 1.11 MB | 125 |
| `package-lock.json` | 380 KB | 1 |
| `src/db` | 221 KB | 3 |
| `src/data` (changelog) | 210 KB | 1 |
| `scripts` | 210 KB | 37 |
| docs + root `.md` | ~600 KB | ~55 |
| tests (`*.test.*`, inside the rows above) | 1.17 MB | 240 |

**Routes.** 102 pages (`src/app/**/page.tsx`), 317 API endpoints (`src/app/api/**/route.ts`).
List them with `git ls-files 'src/app/**/page.tsx' 'src/app/api/**/route.ts'`.

**Top 15 files by bytes**

| Bytes | Lines | File |
|---:|---:|---|
| 380,041 | — | `package-lock.json` (keep) |
| 210,131 | — | `src/data/changelog.json` |
| 164,052 | 4,298 | `src/app/employee-time/EmployeeTimeClient.tsx` |
| 146,857 | 3,599 | `src/app/trackingsheet/Board.tsx` |
| 135,458 | 2,702 | `src/db/schema.ts` |
| 118,627 | 2,597 | `src/app/trackingsheet/BillCodingCard.tsx` |
| 109,943 | — | `docs/CODEBASE_DIRS.md` |
| 102,021 | — | `CODEBASE_MAP.md` |
| 96,355 | 2,521 | `src/app/mileage-tracker/MileageClient.tsx` |
| 86,174 | 2,297 | `src/app/leads/LeadsBoard.tsx` |
| 83,802 | 2,149 | `src/db/index.ts` |
| 83,756 | 1,964 | `src/app/bill/[docId]/BillView.tsx` |
| 82,112 | — | `JT_API_REFERENCE.md` |
| 79,633 | 1,914 | `src/components/TimeEntryList.tsx` |
| 75,491 | — | `docs/mockups/mobile-redesign.html` |

Also over 1,500 lines: `src/lib/jobtread/sunsetStatements.ts` (1,903),
`src/app/tools/page.tsx` (1,830), `src/lib/jobtread/jobCostDetail.ts` (1,722),
`src/app/labor-import/LaborImport.tsx` (1,504).

**External contracts found**

- **Apps Script web app.** One client, `src/lib/appsScript.ts`
  (`callAppsScript`, `callAppsScriptOrThrow`, `callAppsScriptResponse`, `kickJtSync`),
  reached through `APPS_SCRIPT_SYNC_URL` + `APPS_SCRIPT_SYNC_SECRET`. About 100 files
  call it with ~150 action names (`listTools`, `logTimeEntry`, `voidBill`,
  `listSystemLogs`, `finalizeTrackingSheet`, …). Action names are a wire contract with
  `ascent-appscript` `WebApp.js`: never rename one from this side only.
- **`System_Logs`.** Read only through `/api/logs` → action `listSystemLogs`; shown on `/logs`.
- **`SpreadsheetApp`.** Not referenced in this repo (Apps Script only).
- **AppSheet.** Retired 2026-07-10. Only comments mention it
  (`config.ts`, `add-bill/route.ts`, `homeJobBoard.ts`, `reconciliationFlags.ts`,
  `invoiceReview/checks/shared.ts`, `ExpenditureBrowser.tsx`, `roadmap.ts`). No live
  AppSheet table or bot contract remains.
- **Sheet ID `1EnJPCq2…Qjh0jMUA`.** Zero hits in the repo. It lives in env or in
  `ascent-appscript`.
- **Drive sync.** `.github/workflows/sync-to-drive.yml` packs `src/app/**/*.tsx`,
  `src/components/**` and config after each landing. Splitting a component keeps it
  inside that glob; moving one into `src/lib/` drops it from the pack.
- **Gemini packs.** `scripts/gemini-pack.sh` (run by `ship`) caps each pack at 1.8 MB,
  warns at 2.0 MB. Last run: `companion-1a-core` **2.18 MB (over)**,
  `3b-pages-rest` 1.86 MB and `3a-pages-money` 1.83 MB (over the 1.8 MB soft cap).

**Static JSON inside `src/`**

| File | Bytes | Read by | Written by |
|---|---:|---|---|
| `src/data/changelog.json` | 210 KB | `admin/ChangeLogPanel.tsx` (lazy `import()`), `lib/changelog.test.ts` | lander: `scripts/land.sh` → `scripts/changelog/generate.mjs` |
| `src/lib/pageMap.generated.json` | 36 KB | `admin/PageTemplatesPanel.tsx`, `admin/pageMapModel.ts`, `lib/pageMap.test.ts` | generator script |
| `src/lib/codeRatchet.baseline.json` | 13 KB | `scripts/code-ratchet.mjs`, `lib/codeRatchet.test.ts` | `npm run ratchet` |
| `src/lib/billing-vectors.json` | 5 KB | `lib/billing.test.ts` (golden vectors shared with appscript) | by hand |

## Read this before you start

1. **Splitting a file does not shrink the repo.** Slices 2–4 move bytes, they do not
   remove them. Realistic byte drop for the whole plan is ~0.4–0.6 MB, nearly all in
   Slice 1. The real wins are files a person (or Gemini) can read in one go, and packs
   under 1.8 MB.
2. **Closed decisions** in `ARCHITECTURE_REVIEW.md` still hold: no Apps Script rewrite,
   no move off Vercel/Next, no Postgres, no repo merge.
3. **Stop-and-ask files** (`src/auth.ts`, `src/middleware.ts`, `src/lib/config.ts`,
   `src/lib/paveGateway.ts`, any JobTread write path, `src/components/findingFix.ts`)
   are out of scope for every slice unless the owner approves.
4. One slice per session, one ship per slice. After each, run `npm run ratchet` if the
   "files over 1,500 lines" count drops, and ship the baseline with it.

## Slices

### Slice 1 — Archive docs and trim static data · Priority 1 (low risk, biggest byte drop)

**Done 2026-12-18.** Mockups, course, setup kit and `QBO_MONEY_AUDIT.md` are in the
Drive archive and gone from the repo (−~232 KB). The audit's still-true QuickBooks
rules moved to `PAVE_GOTCHAS.md`; its open bookkeeper checks are owner to-do
`qbo-audit-cleanup`. `generate.mjs` caps the Change Log at 12 months, but the log only
starts 2026-11-06, so it drops nothing until Nov 2027 (it grows ~150 KB a month).
`AscentWidget.zip` stays: `public/widget-install.sh` (the one-line Mac install)
downloads it, and taking it out means changing `src/middleware.ts` (stop-and-ask).

- **Include:** `docs/mockups/**`, `docs/course/**`, `public/AscentWidget.zip`,
  `docs/ascentbot-setup-kit.md`, `docs/plans/QBO_MONEY_AUDIT.md`,
  `src/data/changelog.json`, `scripts/changelog/**`, `scripts/land.sh`,
  `src/app/admin/ChangeLogPanel.tsx`, `src/lib/changelog.*`
- **Ignore:** `src/**` except the four changelog files above; `docs/plans/DESIGN.md`;
  `CODEBASE_MAP.md`, `docs/CODEBASE_DIRS.md`, `ARCHITECTURE_REVIEW.md` (shared docs,
  edit only when asked)
- **Owner decisions (2026-12-18):**
  - Move this plan to `docs/plans/refactor-slices.md` in the same ship as Slice 1.
  - Mockups, course, setup kit: copy to Drive folder "Ascent Companion – Archive"
    (id `1LBpYuRSJqgeRLSQaVbCmG-3QqESkAW6d`, same shared drive as Z_Live_Codebase),
    then remove from the repo.
  - Change Log cap approved, scope locked: only `scripts/changelog/generate.mjs`
    changes (12-month cap). `scripts/land.sh` commit/push behaviour stays as is.
    Verify with `npm test -- changelog` and an Admin → Change Log search.
- **Work:**
  - Mockups, course, setup kit: copy to Drive archive, then delete from the repo.
  - `AscentWidget.zip`: check who downloads it from `/AscentWidget.zip` first; if
    only the owner, build it from `desktop-widget/` on demand instead.
  - `QBO_MONEY_AUDIT.md`: per CLAUDE.md, move its still-true rules to the owning doc,
    then delete.
  - Changelog: cap `changelog.json` at the last ~12 months in `generate.mjs`; older
    entries stay in git. The lander owns this file, so the change goes in
    `generate.mjs`, not by hand. Lander change: ask the owner and use Opus.
- **Coupled contracts:** lander commit step (`land.sh` lines 134–142); Admin → Change Log
  search; `changelog.test.ts` shape check.
- **Target:** −~350–450 KB; no doc over 60 KB except the two map files.
- **Verify:** `npm test -- changelog` · `npm run build` · open Admin → Digest & Change
  Log → Change Log, search an old title · `npm run pack` sizes.

### Slice 2 — Split the two largest page components · Priority 2

- **Include:** `src/app/employee-time/**`, `src/app/trackingsheet/**`,
  `src/components/TimeEntryList.tsx`
- **Ignore:** `src/app/api/**`, `src/lib/**`, `src/db/**`, `**/*.test.*`
- **Work:** cut `EmployeeTimeClient.tsx` (4,298 lines) and `Board.tsx` (3,599) into
  sibling files by panel or tab, in the same folder. Pure moves: same props, same
  fetches, no behaviour change. Pull shared math into the existing
  `trackingsheet/boardMath.ts`. Keep `isDivisionLevelCode` in one place (Stage 8 item).
- **Coupled contracts:** API routes these pages call stay byte-identical
  (`/api/employee-time/**`, `/api/trackingsheet/**`, `/api/tracking-sheet/**`);
  their `VIEW.paths` in `src/lib/views.ts` must not change; time entries are a live
  JobTread write; tracking-sheet finalize/rollover hit Apps Script actions
  (`finalizeTrackingSheet`, `rolloverTrackingSheet`, `readTrackingSheet`, …).
- **Target:** no file in the slice over 1,200 lines. Byte drop ≈ 0.
- **Verify:** `npm run typecheck` · `npm run lint` · `npm test` · `npm run build` ·
  `npm run dev`, then on a phone width: clock in/out view, approve a week,
  tracking-sheet board loads and codes a bill (writes off locally).
- **Carryover (2026-12-18):** the split brought `EmployeeTimeClient.tsx` (1,091),
  `Board.tsx` (447) and `TimeEntryList.tsx` (735) under target. Two files in the
  slice's folders are still over 1,200 lines and were left for a later pass, same
  pure-move rules:
  - `src/app/employee-time/WeekCompare.tsx` — 1,262 lines
  - `src/app/trackingsheet/DraftWorkbench.tsx` — 1,481 lines (its private
    `isDivisionLevelCode` copy is gone; it imports the one in `boardMath.ts`)

### Slice 3 — Split the next tier of pages and trim the pages packs · Priority 3

- **Include:** `src/app/trackingsheet/BillCodingCard.tsx`,
  `src/app/mileage-tracker/**`, `src/app/leads/**`, `src/app/bill/[docId]/**`,
  `src/app/tools/page.tsx`, `src/app/labor-import/**`
- **Ignore:** `src/app/api/**`, `src/lib/**`, `src/db/**`, `**/*.test.*`
- **Work:** same rules as Slice 2. `tools/page.tsx` (1,830 lines) should become the
  standard server page → client component shape from `src/app/jobs/`.
  Replace raw `<button>`/`<input>` with `ui.tsx` primitives only in lines already being
  moved (ratchet counts drop for free).
- **Coupled contracts:** bill page edits go through bill-field routes (JobTread writes,
  stop-and-ask if touched); mileage and tools have DB flags
  (`COMPANION_MILEAGE_DB_READS`, `COMPANION_TOOLS_DB_READS`) and Apps Script actions
  (`listMileage`, `listTools`, `updateTool`, …); leads research hook.
- **Target:** no page file over 1,200 lines; `companion-3a` and `3b` packs each
  ≤ 1.8 MB (move a folder between the two pack globs in `gemini-pack.sh` if needed).
- **Verify:** as Slice 2, plus `npm run pack` sizes and a smoke pass of
  `/mileage-tracker`, `/leads`, `/bill/<id>`, `/tools`, `/labor-import`.
- **Done (2026-12-18):** every page file in the slice is under 1,200 lines
  (largest: `BillView.tsx` 1,179, `MileageClient.tsx` 1,144, `ToolsClient.tsx`
  1,101). `tools/page.tsx` is now a server page over `ToolsClient.tsx`. The pages
  packs could not both fit 1.8 MB by moving folders (3.73 MB together), so
  `gemini-pack.sh` gained `companion-3c-pages-field` (time clock, time off, tools,
  tool schedule, mileage, leads): 3a 1.57 MB, 3b 1.35 MB, 3c 0.86 MB. Raw
  `<button>`/`<input>` swaps were skipped to keep the moves pure.

### Slice 4 — Split oversized `src/lib` and fix the core pack · Priority 4

- **Include:** `src/lib/jobtread/sunsetStatements.ts`,
  `src/lib/jobtread/jobCostDetail.ts`, `src/lib/views.ts`, `src/lib/lopezMap.ts`,
  `scripts/gemini-pack.sh`
- **Ignore:** `src/lib/config.ts`, `src/lib/paveGateway.ts`, `src/auth.ts`,
  `src/middleware.ts`, `src/app/**`
- **Work:** split the two JobTread readers by query vs. shaping; keep the public
  exports re-exported from `src/lib/jobtread.ts` so no caller changes. Split the
  `companion-1a-core` pack (2.18 MB today) in `gemini-pack.sh`, e.g. move
  `src/lib/jobtread/**` fully into `1b` and add `src/lib/*.test.ts` to the tests pack.
  `lopezMap.ts` (61 KB) is data: check whether it can be JSON or leave it.
- **Coupled contracts:** Pave paging and the 413 rule (`PAVE_GOTCHAS.md`); every
  export of `src/lib/jobtread.ts`; `views.ts` is the permission map — moving code is
  fine, changing any `paths` entry is stop-and-ask.
- **Target:** no lib file over 1,500 lines; every Gemini pack ≤ 1.8 MB.
- **Verify:** `npm run typecheck` · `npm test` · `npm run build` · `npm run pack`
  (no WARNING line) · smoke `/payments` sunset statements and a job's cost detail.

### Slice 5 — API route consolidation · Priority 5 (stop-and-ask)

- **Include:** `src/app/api/bill-duedate/**`, `bill-issuedate/**`, `bill-number/**`,
  `bill-status/**`, `bill-tax/**`, `bill-fields/**`, plus their callers
  (`git grep -l "/api/bill-"`)
- **Ignore:** everything else in `src/app/api/**`
- **Work:** the Stage 8 "One bill-field route" item: one helper, one route, callers
  moved in the same commit. These are live JobTread writes: owner's ok, Opus,
  ship with `--approved`.
- **Coupled contracts:** `COMPANION_WRITES_ENABLED` is armed in production;
  `writesEnabled()`; the duplicate-write guard in `pave()`; `views.ts` paths for every
  page that calls a bill route.
- **Target:** −5 routes, ~−20 KB.
- **Verify:** `npm test` (paveGateway + route tests) · `npm run build` · `npm run
  preview` on a phone, edit a due date on a test bill with writes off.

### Slice 6 — One schema · Priority 6 (stop-and-ask, last)

- **Include:** `src/db/schema.ts`, `src/db/index.ts`, `drizzle.config.*` (new)
- **Ignore:** everything else
- **Work:** the Stage 8 "One schema" item. Generate SQL from `schema.ts` with
  drizzle-kit, diff it against `applySchema` in `index.ts` (122 tables), fix
  differences, then replace `applySchema`. Removes ~1,500 duplicated lines.
- **Coupled contracts:** the preview uses the **production** companion database;
  every table the DB-read flags depend on (tools, mileage, requisitions, time-off,
  leave). No JobTread or Apps Script contract.
- **Target:** `src/db/index.ts` under 700 lines; −~60 KB.
- **Verify:** `npm run typecheck` · `npm test` · `npm run build` · run the generated
  migration against a copy of the production database first, compare row counts.

## Not in any slice

- `package-lock.json`: required for reproducible installs.
- Tests (1.17 MB): keep; they are the safety net for every slice above.
- `CODEBASE_MAP.md`, `docs/CODEBASE_DIRS.md`: update once after the last split
  slice, in one session, so parallel sessions do not conflict.
