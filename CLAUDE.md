# CLAUDE.md — Ascent Assistant (companion)

The human-facing app for Ascent Building Co.: a **Next.js (App Router) app on
Vercel** over **JobTread** (its "Pave" API), plus a small companion database
(Drizzle + libSQL). It replaced AppSheet. The sibling repo `ascent-appscript`
runs the automated back end (Gmail→Claude invoice ingestion, the hourly
JobTread↔Sheet↔Drive mirror).

## Read before you work

| Before you… | Read |
|---|---|
| touch `src/` | the task table in `CODEBASE_MAP.md`. It is not auto-loaded. Do not guess where a file lives. If it does not name the file: `docs/CODEBASE_DIRS.md` |
| write UI | "Rules for writing UI" in `THEME.md`. Only that section, unless the task is a palette |
| compose or change a Pave query | `PAVE_GOTCHAS.md`, then only the `JT_API_REFERENCE.md` section you need (`PAVE_GOTCHAS.md` says how) |
| refactor, or ask "should we rewrite X" | `ARCHITECTURE_REVIEW.md`. Do not re-open its closed decisions. Tick its checklist as stages land |
| change how views reach JobTread | `FRONTEND_ARCHITECTURE.md` |

## Write like this

Write for the business owner, not a developer. I know how Ascent's workflow,
JobTread, and this app behave, but I do not speak developer jargon.

- **Plain English, normal sentences.** Write like a clear, direct coworker—not
  a telegraph and not an academic paper. Short paragraphs (2–4 sentences).
- **Talk about what the app and office see, not the code.** Leave out file
  names, function names, and dev terms (hydration, hook, worktree, schema,
  middleware) unless I ask for them or they change my decision. If a technical
  term is unavoidable, explain what it means in plain words right there.
- **No process narration.** Don't walk me through what files you opened or what
  you tried before finding the answer.
- **For a routine finished task:** Give me 1–2 sentences—what changed for the
  office, and that it is queued for production.
- **For a bug, trade-off, or "Stop and ask" decision, use this shape:**
  - **What's happening:** the plain facts in 1–2 sentences.
  - **What it means for you:** how this affects the office, JobTread, or live data.
  - **Risk (if any):** stated plainly, once.
  - **My recommendation:** what you suggest I do, and what you need from me to proceed.

**Example — don't write:**
> `paveGateway.ts` mutation detection (stops write retries) bypassed the
> idempotency token (duplicate-bill guard). Refactored `route.ts` to gate via
> `writesEnabled()`. Queued `ready/fix-bill-retry`.

**Write:**
> Fixed a bug where a slow JobTread response could create a duplicate bill.
> Bills will now only submit once, even if the connection hiccups. Queued for
> production.

## UI copy

Write every label, tooltip and helper text in plain everyday English for a
construction office team, not developers.

- Never use internal jargon: route, nav, strip tab, fold, workspace, rendered.
- Prefer short, concrete phrases.
- Examples: "Link inside the page", not "NAV to another page". "Collapse", not "Fold".

## Shipping

**`main` is production.** Only the lander (a GitHub Action that merges the
release queue, verifies and deploys it) pushes `main`. Never push `main`. Never
bypass the pre-push hook with `--no-verify`.

Work in a worktree (a private copy of the repo folder) when the session-start
hook says so. A cloud session on a `claude/*` branch is already isolated.

**Ship when a change is done.** Do not wait to be asked.

```
git add <each file this change touched>
git commit -m "companion: <message>" \
  --trailer "Change-log: <one plain sentence>" \
  --trailer "Co-Authored-By: <model in use> <noreply@anthropic.com>"
npm run ship
```

`ship` does not add a `Co-Authored-By:` trailer. Commit yourself, as above, so
each trailer is its own argument. Then run `npm run ship` with no arguments: it
queues what is committed. (`ship -- "<message>" "<sentence>"` also works, but it
can add only the `Change-log:` trailer.)

The `Change-log:` line shows in Admin's Change Log. Write what the office will
notice, with no code words.

`ship` checks for binary-looking text files, runs typecheck and tests, refreshes
the Gemini audit copy (`~/Desktop/gemini-code`, via `scripts/gemini-pack.sh`),
and queues the branch as `ready/<name>`. Tell the owner one line:
what is queued for production. Do not show git output.

- Stage only the files this change touched, by name. Never `git add -A` or
  `git commit -a`. Leave edits you did not make, and name those files.
- `--now` (express deploy, ahead of the batch) only when the owner says "push
  through". Commit as above, then: `npm run ship -- --now`. With staged files
  it also takes the message and sentence:
  `npm run ship -- --now "companion: <message>" "<one plain sentence>"`.
- Commit message: short, lowercase, imperative, prefixed `companion:`.
- **The code ratchet** (`src/lib/codeRatchet.test.ts`) fails when a retired
  habit grows: `any`, raw `<button>`/`<input>`, `process.env` outside
  `config.ts`, a local money formatter, a hand-tinted warning box, a new file
  over 1,500 lines. Fix what it names. When it says a count went DOWN, run
  `npm run ratchet` and stage `src/lib/codeRatchet.baseline.json`. Never raise
  a count to make it pass.
- Never force-push `main`. Never rewrite history on `main`.
- A branch the lander cannot land moves to `stuck/<name>`. The session-start
  hook lists stuck branches and prints the fix.
- To look at a change: `npm run dev`. On the owner's phone: commit, then
  `npm run preview` (JobTread writes off). The preview uses the production
  companion database: do not preview an `applySchema` change unless asked.
- One task per session. Default model is Sonnet. If you are on Sonnet and the
  task is a design decision, schema change, the lander, or a "Stop and ask"
  change, stop and ask the owner to switch to Opus before starting.

## Stop and ask

Get the owner's ok before you change any of these. Do not ship them on your own.

- `src/auth.ts`, `src/middleware.ts` (who can do what)
- `src/lib/config.ts` (the write gates)
- `src/lib/paveGateway.ts` (decides what counts as a write, so a write is never retried)
- Any JobTread write path, including a new one. New pages are read-first.
- A new inline Fix on a warnings-inbox row (`src/components/findingFix.ts`).

**`COMPANION_WRITES_ENABLED` is armed in production.** Coding saves, bill
creation, invoicing, time entries and leave posting write to the live JobTread
org. You cannot see Vercel env vars from here: the `false` in `.env.example` is
a local default. Never tell the owner writes are off.

Do not read `HANDOFF.md` unless the owner asks.

## Stack

- Pages: `src/app/<route>/page.tsx`. API routes: `src/app/api/**/route.ts`,
  the only place the grant key is used.
- Shared logic: `src/lib/` — `jobtread.ts` (typed Pave client), `config.ts`,
  `views.ts` (roles + gating), `workspaces.ts` (nav).
- Auth: Auth.js (Google). Session carries `user.role`
  (`admin`/`office`/`lead`/`field`) plus per-user view overrides.
- DB (`src/db`): companion-only data (time-off, tools, requisitions). Not
  JobTread data.
- **One nav list, one search box.** Every page sits in `WORKSPACES`
  (`src/lib/workspaces.ts`), which feeds the menu, the bar and search. Search is
  `src/components/GlobalSearch.tsx`. Add a kind of answer there; never a second
  search field.

## How to build a new page

1. **Read JobTread through a purpose-built route.** Add the read under
   `src/lib/jobtread/` (page with `pageAll`/`pageEach`), re-export it from
   `src/lib/jobtread.ts`, and call it from `src/app/api/<name>/route.ts`. A value
   two parts read at load time goes in `jobtread/core.ts`. Worked example:
   `src/app/jobs/`. There is no generic gateway; do not add one back.
2. **Server page → client component.** `page.tsx` renders a `"use client"`
   component that fetches the route (`jobs/page.tsx` → `JobsBrowser.tsx`).
3. **Gate it.** Add a `VIEW` in `src/lib/views.ts` (a new id defaults to
   office+admin). List every API route the page calls in its `paths`. A route
   on no view gets a 403, and `apiGate.test.ts` fails. Add a tab in
   `src/lib/workspaces.ts`.
4. **Build on `ui.tsx` primitives.** Mobile-first (`max-w-2xl`, thumb-sized
   targets), theme-aware. Match `src/app/jobs`, `src/app/unbilled`.
5. **Ship.** Run `npm run build` first when you add a page or a route.

## JobTread rules

- The browser never composes a Pave query. The grant key (`JT_GRANT_KEY`) is
  server-only. Never call `https://api.jobtread.com/pave` from client code.
- Writes go through `writesEnabled()` (`src/lib/config.ts`).
- Never hand-write a page loop. Use `pageAll` / `pageEach`.
- Never nest a heavy connection (`customFieldValues`, `costItems`) in a paged
  one. Fetch it in a second phase.
- **JobTread is the source of truth.** The appscript hourly loop mirrors it to
  the Sheet and Drive. Do not add a write path that races the mirror.

## Only admin deletes a bill, and only one not in QuickBooks

Owner, 2026-12-01. Voiding a draft walks it through `pending`, and JobTread
pushes it to QuickBooks in that instant, so voided drafts landed in QuickBooks.

- **Office and lead mark** a bill for deletion (`/api/bill-deletions`). **Admin
  deletes** it (`/api/delete-bill`, Bills → Deletions). Both check the ROLE.
- A delete saves the whole bill to `bill_deletions` first, then calls appscript
  `deleteBill` (`_jtDeleteDocument`). All steps: `src/lib/deleteBill.ts`.
- A bill in QuickBooks is never deleted here (the QuickBooks lock). The
  bookkeeper deletes it in QuickBooks; JobTread then voids it.
- A move to another job or vendor deletes the old draft (appscript
  `_jtRetireDocument`). A submitted bill not in QuickBooks is still voided
  (`/api/bill-void`, admin, refuses a draft).
- Never add `deleteDocument`, `deletePayment` or `deleteDocumentPayment` to a
  route. The one delete lives in appscript `_jtDeleteDocument`.

Deleting one bill **line** is allowed (`/api/delete-line`). Any path that
removes a line keeps the `getLineJournalSnapshot` record of it.

## When a task needs the Apps Script repo

Pages backed by Sheets, Drive, Gmail or Calendar; a new Assistant action
(`WebApp.js`); a void; the billing-period rule; Drive PDF filing; Gmail
ingestion. `CODEBASE_MAP.md` names the file.

1. Read this repo's side first.
2. If the fix needs appscript, say so, then `add_repo` (owner `notkeywitt`,
   repo `ascent-appscript`).
3. Read its `CLAUDE.md` before you edit. It has its own hard rules.
4. A push there deploys nothing. The owner approves the deploy.

## Docs

- No new `.md` at the repo root. Put the fact in the doc that owns the topic.
- A plan or audit goes in `docs/plans/`, with a status line under its title
  (`Status: draft | agreed | in progress | done — YYYY-MM-DD`). A test enforces it.
- When a plan is done, move its still-true rules to the owning doc, then delete it.
  Open work goes to the `ARCHITECTURE_REVIEW.md` checklist (code) or
  `src/lib/roadmap.ts` (features, shown on `/roadmap`). Code comments that
  cite a deleted plan (`OVERHAUL_PLAN`, `CONSOLIDATION_PLAN`, …) are history.
  To read one: `git log --oneline -1 -- docs/plans/<NAME>.md` names the commit
  that deleted it; `git show <commit>^:docs/plans/<NAME>.md` prints it.
- Keep a code comment that records a live API probe, with its date. Delete one
  that says what the code used to be; git holds that.
