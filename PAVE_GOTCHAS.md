# PAVE_GOTCHAS.md — the expensive Pave rules

Moved from `CLAUDE.md` so they load only when a task composes a Pave query.

`JT_API_REFERENCE.md` is the full schema + query grammar. Key rules when composing
queries:

- **`where` is an expression tree, not tuples:**
  `{"and":[{"=":[{"field":"type"},{"value":"vendorBill"}]}]}` — a bare 2-element
  array is parsed as a field PATH and errors.
- **Page size cap is 100**, and pagination is a **cursor**: request `nextPage: {}`
  and feed the returned token back as `page`. `offset` 400s; `size: 250` silently
  returns 0.
- **Never hand-write the page loop. Use `pageAll` / `pageEach`** (`src/lib/jobtread.ts`).
  Forty hand-written copies each picked their own stop limit and each ended
  SILENTLY on reaching it, so a busy job returned a short list and a total that
  was quietly too low. The shared walk **throws** instead. Two options, and the
  difference is the whole point:
  - `maxPages` is a **runaway guard** — reaching it means the answer would be
    wrong, so it throws (default 100 pages). Raise it for a genuinely large
    connection; never lower it to bound a read.
  - `stopAfterPages` is a **deliberate sample** — "the newest page is all I
    want" — and returns quietly. `readLastUsed` is the one real user.
  A call site that catches a failed query and retries with a smaller field set
  must re-throw `PaveTooManyPagesError` first: too much data is not a bad field
  name, and the retry only overflows again.
- **413 rule:** do NOT nest a heavy connection (`customFieldValues`, `costItems`)
  inside another **paged** connection — it returns HTTP 413. Fetch it in a **second
  phase** and join by id (examples: `getJobPhaseMap` and `getVendorEmails` in
  `src/lib/jobtread.ts`).
- **Budget vs. actual:** a job's budget leaves are `costItems` with `document == null`
  (skip JT's `Uncategorized <code>` rollups); actual spend is the cost of lines on
  **approved** `vendorBill` documents. CSI **division** = first two digits of the
  cost-code number; `costCode.parentCostCode` is JobTread's own division name.
- **Mutations return** a `created<X>` node (creates) or bare `root` (updates/deletes,
  re-read by id). A **write** of an unfamiliar field should be probed against the
  live API first — trust the reference for shape, verify behavior for writes.

## Behaviour seen live (the reference does not say it)

**Payments and deposits** (probed 2026-10-05):

- A payment has no job. A job reaches its payments only through
  `organization.documentPayments` where `document.job.id` is the job.
- A payment applied in JobTread's web app starts `isLinkedToQbo: false`.
  JobTread linked only the first application of each deposit.
- Payments taken in QuickBooks arrive with `source: "qbo"`. Their
  `amountUnapplied` is usually money QuickBooks applied to an invoice JobTread
  never held. **`amountUnapplied` is not a deposit balance.**
- A deposit draw is a CD-coded line on a DRAFT invoice. Never add it with
  `createLine`: that sets `taxRate` to 0. Recognise a deposit by cost code CD,
  never by its name. CD posts to QuickBooks item 38.

**Documents and QuickBooks** (seen live 2026-12-01/02, QuickBooks money audit):

- When JobTread sends a document to QuickBooks it fills in `qboId` and writes
  no event. `qboId` is the only trace. `purchase:N` is an Expense, a bare
  number is a Bill, `vendorCredit:N` is a credit.
- **Leaving draft is what pushes.** A draft walked to void (draft → pending →
  denied) is pushed in the "pending" instant. Delete a draft; never void it.
- **Voiding in JobTread does not remove the QuickBooks copy.** A void document
  with a `qboId` stays in QuickBooks until the bookkeeper removes it there.
- When the bookkeeper deletes a bill in QuickBooks, JobTread voids its copy
  ("Bill deleted in QuickBooks Online"). It cannot record that for a bill that
  was already void in JobTread.
- **"Don't push" set while still a draft keeps a document out of QuickBooks**
  through any later status change. Turning it on for a document already in
  QuickBooks does not pull it back out.
- JobTread refuses a second live bill with the same vendor and invoice number.
  So moves and vendor changes stay delete-first (owner, 2026-12-02): they only
  touch a draft never in QuickBooks, and the sheet row holds what is needed to
  re-push if the recreate fails.

**Tasks and schedules** (probed 2026-11-10 and 2026-11-19):

- Pave has no equipment, resource or inventory object.
- A `task` has no `costCode`, no `costItem` and no `customFieldValues`.
  `createTasksFromBudget` keeps no link back to the budget.
- `taskType` exists (36 types), but almost no live task has one set.
- Gantt order is `task.position` within `parentTask.position`.
- A document links to a task with `updateDocument { taskId }`. JobTread takes
  only a DRAFT document (bill, expense, estimate, bid request).
- `scheduledDocuments.taskId` on `createDocument` is a different thing: it
  bills an invoice when a task finishes. Do not mix the two.
- `updateTask` with no flags notifies the assignees and shifts dependent tasks.

## Reading `JT_API_REFERENCE.md`

It is over 1,100 lines. Never read it whole. Find the entity or mutation, then
read about 40 lines from there.

- An entity: `grep -n '^#### \`document\`' JT_API_REFERENCE.md`
- A mutation: `grep -n 'createTimeEntry' JT_API_REFERENCE.md`
- Query grammar, filters, paging: the "Fundamentals" section (lines near the top).
- Runtime quirks before a write: the last section, "Cross-references".

Each domain is a `## ` heading: Grants/Org/Accounts, Jobs/Budget, Documents &
Payments, Tasks/Schedule/Time, Logs/Forms/Automation, Custom Fields/Files.

`JT_API_REFERENCE.md` here is a synced copy; the canonical lives in
`ascent-appscript` (regenerated by walking the live schema via the JobTread MCP
connector). If the connector is available in your session, introspect to confirm an
unfamiliar field; otherwise trust the reference.

