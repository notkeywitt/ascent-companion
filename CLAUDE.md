# CLAUDE.md — Ascent Assistant (companion)

The human-facing app for Ascent Building Co.: a **Next.js (App Router) app on
Vercel** over **JobTread** (its "Pave" API), plus a small companion database
(Drizzle + libSQL). It replaced AppSheet. The sibling repo `ascent-appscript`
runs the automated back end (Gmail→Claude invoice ingestion, the hourly
JobTread↔Sheet↔Drive mirror).

## Read before you work

| Before you… | Read |
|---|---|
| touch `src/` | the task table in `CODEBASE_MAP.md`. It is not auto-loaded. Do not guess where a file lives. If it does not name the file: `docs/CODEBASE_DIRS.md`. Skip CODEBASE_MAP.md if the prompt already names the exact page or component |
| write UI | "Rules for writing UI" in `THEME.md`. Only that section, unless the task is a palette |
| compose or change a Pave query | `PAVE_GOTCHAS.md` (paging, the 413 rule), then only the `JT_API_REFERENCE.md` section you need (`PAVE_GOTCHAS.md` says how) |
| refactor, or ask "should we rewrite X" | `ARCHITECTURE_REVIEW.md`. Do not re-open its closed decisions. Tick its checklist as stages land |
| change how views reach JobTread | `FRONTEND_ARCHITECTURE.md` |
|                                 |                            |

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
No raw <button> tags: Always use Button, Segmented, or FilterChip from ui.tsx—even for small inline pills or icon triggers. Raw <button> elements fail the ship check.

Write every label, tooltip and helper text in plain everyday English for a
construction office team, not developers.

- Never use internal jargon: route, nav, strip tab, fold, workspace, rendered.
- Prefer short, concrete phrases.
- Examples: "Link inside the page", not "NAV to another page". "Collapse", not "Fold".

## UI & Mobile Design System
- Before creating or modifying any UI component or page, read `docs/plans/DESIGN.md`.
- Always use shared primitives from `src/components/ui.tsx`, `src/components/Sheet.tsx`, `src/components/Menu.tsx`, and `src/components/Dialog.tsx` (`Button`/`btn`, `IconButton`, `Tabs`, `Segmented`, `FilterChip`, `ChipScroller`, `Card`, `ListCard`, `ListRow`, `SectionHeading`). Do not hand-roll one-off tab bars, segmented switches, modals, or pill walls.
- **4-Skin & Theme Safety (`guidelines`, `website`, `shopmanual`, `vice`, Light + Dark):**
  - Never hardcode hex colors or raw Tailwind `gray`/`slate`/`zinc` surfaces or borders. Use semantic tokens (`bg-page`, `bg-ink`, `bg-ink-raised`, `bg-ink-overlay`, `border-line`, `border-line-soft`, `border-line-strong`, `bg-accent`, `text-accent`, `text-accent-fg`, `text-warn`, `text-danger`, `text-ok`) and the app's warm `neutral` scale for quiet text only.
  - Never hardcode `rounded-lg`, `rounded-xl`, `rounded-2xl`, or `rounded-full` on cards, buttons, inputs, or pills (true circles like avatars/dots/spinners excepted). Always use skin-aware radius tokens (`rounded-chip`, `rounded-inner`, `rounded-control`, `rounded-card`, `rounded-sheet`, `rounded-pill`) so `Shop Manual` keeps its square corners.
- **Mobile discipline (`< pad` / `< 744px`):** Subtract before adding. Never duplicate titles, month pickers, or primary action buttons in the same viewport, and never cram 4+ data points onto a single truncating row.

## Shipping

**`main` is production.** Only the lander (a GitHub Action that merges the
release queue, verifies and deploys it) pushes `main`.

Work in a worktree (a private copy of the repo folder) when the session-start
hook says so. A cloud session on a `claude/*` branch is already isolated.

If the owner says "preview first" or "don't ship yet", stop after checks pass and wait for "ship it". Otherwise, run npm run ship automatically once checks pass.

**Ship when a change is done.** Do not wait to be asked. Name each file this
change touched; leave edits you did not make, and name those files to the owner.

**Never run Prettier or any other formatter on a file.** Much of the code is
not in Prettier's layout, so it rewrites lines you did not mean to touch. Match
the style of the lines around your edit by hand.

```
npm run ship -- --by "<model in use>" "<short lowercase message>" "<one plain sentence>" <file> <file>…
```

`ship` writes the commit (`companion:` prefix, `Change-log:` and
`Co-Authored-By:` lines), runs every check and queues the branch. The sentence
shows in Admin's Change Log: write what the office will notice, with no code
words. Tell the owner one line: what is queued for production. Do not show git
output. When a check fails, fix what it names; never work around it.

- `--now` (express deploy, ahead of the batch) only when the owner says "push
  through".
- When the code ratchet says a count went DOWN, run `npm run ratchet` and name
  `src/lib/codeRatchet.baseline.json` in the ship. Never raise a count.
- A branch the lander cannot land moves to `stuck/<name>`. The session-start
  hook lists stuck branches and prints the fix.
- To look at a change: `npm run dev`. On the owner's phone: commit, then
  `npm run preview` (JobTread writes off, production companion database).
- One task per session. Default model is Sonnet. If you are on Sonnet and the
  task is a design decision, schema change, the lander, or a "Stop and ask"
  change, stop and ask the owner to switch to Opus before starting.

## Owner to-dos

When a task leaves a step only the owner can do, add it to
`src/lib/ownerTodos.ts` in the same ship and tell the owner in one line. It
shows on Admin → Owner To-Dos. To learn what the owner has finished, run
`/owner-todos`.

## Stop and ask

Get the owner's ok before you change any of these:

- who can do what (`src/auth.ts`, `src/middleware.ts`)
- the write gates (`src/lib/config.ts`) and what counts as a write (`src/lib/paveGateway.ts`)
- any JobTread write path, including a new one. New pages are read-first.
- a new inline Fix on a warnings-inbox row (`src/components/findingFix.ts`)

Claude Code asks the owner before it edits these files, and `ship` refuses them
(and any new `writesEnabled()` call) until the owner says yes. Then ship with
`--approved`.

**`COMPANION_WRITES_ENABLED` is armed in production.** Coding saves, bill
creation, invoicing, time entries and leave posting write to the live JobTread
org. You cannot see Vercel env vars from here: the `false` in `.env.example` is
a local default. Never tell the owner writes are off.

## Stack

- Pages: `src/app/<route>/page.tsx`. API routes: `src/app/api/**/route.ts`,
  the only place the grant key is used.
- Shared logic: `src/lib/` — `jobtread.ts` (typed Pave client), `config.ts`,
  `views.ts` (roles + gating), `workspaces.ts` (nav).
- Auth: Auth.js (Google). Session carries `user.role`
  (`admin`/`office`/`lead`/`field`/`bookkeeper`) plus per-user view overrides.
  `bookkeeper` is a one-page role (`ONE_PAGE_ROLES` in `src/lib/views.ts`):
  the Bookkeeper page, read-only, and nothing else.
- DB (`src/db`): companion-only data (time-off, tools, requisitions). Not
  JobTread data.
- **One nav list, one search box.** Every page sits in `WORKSPACES`
  (`src/lib/workspaces.ts`). Search is `src/components/GlobalSearch.tsx`: add a
  kind of answer there, never a second search field.

## How to build a new page

Worked example: `src/app/jobs/` (`page.tsx` → `JobsBrowser.tsx`). Match it and
`src/app/unbilled`.

1. **Read-first, server-only JobTread.** Add the read under `src/lib/jobtread/`
   (paged with `pageAll`/`pageEach`), re-export it from `src/lib/jobtread.ts`,
   and call it from `src/app/api/<name>/route.ts`. The browser only fetches that
   route. There is no generic gateway; do not add one back.
2. **Server page → client component** that fetches the route.
3. **Gate it.** Add a `VIEW` in `src/lib/views.ts` listing every API route the
   page calls in its `paths`, and a tab in `src/lib/workspaces.ts`.
4. Build on ui.tsx primitives. Mobile-first (< pad, thumb-sized targets), expanding cleanly at pad: / lg: / xl: for iPad and desktop without breaking phone layouts.

## JobTread rules

- Writes go through `writesEnabled()` (`src/lib/config.ts`).
- **JobTread is the source of truth.** The appscript hourly loop mirrors it to
  the Sheet and Drive. Do not add a write path that races the mirror.
- **Only admin deletes a bill, and only one not in QuickBooks.** The rules and
  why are at the top of `src/lib/deleteBill.ts`. Read them before touching any
  delete, void or move.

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

- A plan or audit goes in `docs/plans/`. When it is done, move its still-true
  rules to the doc that owns the topic, then delete it. Open work goes to the
  `ARCHITECTURE_REVIEW.md` checklist (code) or `src/lib/roadmap.ts` (features,
  shown on `/roadmap`).
- Code comments that cite a deleted plan (`OVERHAUL_PLAN`, …) are history:
  `git log --oneline -1 -- docs/plans/<NAME>.md` names the commit that deleted
  it; `git show <commit>^:docs/plans/<NAME>.md` prints it.
- Keep a code comment that records a live API probe, with its date. Delete one
  that says what the code used to be; git holds that.  
  Parallel-session rule: During routine UI or bug-fix tasks, read CODEBASE_MAP.md as needed, but do not edit CODEBASE_MAP.md, ARCHITECTURE_REVIEW.md, or files in docs/plans/ unless explicitly asked—editing shared docs across parallel sessions causes release-queue merge conflicts.
