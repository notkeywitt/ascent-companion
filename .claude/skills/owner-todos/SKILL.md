---
name: owner-todos
description: Sync the owner's to-do list — read which "Owner: " to-dos on the JobTread Office job the owner has ticked, record them as done in src/lib/ownerTodos.ts (and tick the matching box in docs/plans/OFFICE_CLEANUP_*.md), copy in any to-do the owner added by hand, then ship. Read-only toward JobTread. Use when the owner types /owner-todos, pastes a "Copy for Claude" block from Admin → Owner To-Dos, or asks what they have finished on their list.
argument-hint: "[pasted status block]"
---

# Sync the owner's to-do list

The owner's list lives in two places. `src/lib/ownerTodos.ts` (`OWNER_TODOS`)
is the repo's copy: what to do, its links, where it came from, and `done`.
JobTread holds the ticks: each item is a to-do on the Office job named
`Owner: <title>`. The page Admin → Owner To-Dos shows both, joined by title
(`matchKey` in the same file). Your job is to bring the repo up to date with
JobTread. You never write to JobTread.

## Step 1 — read the ticks

If the session is in the main folder, call EnterWorktree first.

**From JobTread (preferred).** Read `PAVE_GOTCHAS.md` first. The Office job's
id is `OFFICE_JOB_ID` in `src/lib/jobtread/tasks.ts`. With the JobTread query
tool, read that job's tasks: `job(id).tasks` with `id`, `name`, `description`,
`isToDo`, `progress`, paging with `nextPage` until it is empty (size 100 at
most). Keep the to-dos (`isToDo` true) whose name starts `Owner:`. A to-do is
done when `progress` is 1. Reads only: no create, update or delete.

**From a pasted block** (when JobTread can't be read, or the owner pasted
one). Each `[x] <title>` line is done, `[ ] <title>` is open. The first line
holds the date.

## Step 2 — update the repo

For each to-do, find its item in `OWNER_TODOS` with `matchKey`.

- **Done in JobTread, no `done` in the repo:** set `done: "YYYY-MM-DD"` (today,
  in Pacific time). If its `source` names a `docs/plans/OFFICE_CLEANUP_*.md`
  file, tick that item's box there (`- [ ]` → `- [x]`) and add a short
  " — done <date>" note.
- **Open in JobTread, but `done` in the repo:** the owner reopened it. Remove
  `done` (and untick the plan box if you ticked it).
- **Not in the repo at all** (added by hand on the page or in JobTread): add an
  item with a short id, the title without the prefix, `group: "Other"`, a link
  if its description holds one, `added` today, `source: "added by the owner"`,
  and `done` if it is ticked. Keep the title exactly as the to-do has it, or
  the page will show it twice.

Never delete an item, never rename one (a rename breaks the match with its
to-do), and never touch the plan docs' other text. Run
`npx vitest run src/lib/ownerTodos.test.ts`.

## Step 3 — ship and tell the owner

When nothing changed, say so in one sentence and stop. Otherwise merge
`origin/main`, then:

```
npm run ship -- --by "<model in use>" "sync owner to-dos" "<what the owner finished, in plain words>" src/lib/ownerTodos.ts <each plan doc you ticked>
```

Then tell the owner in one or two plain sentences what you learned: which
items are now done, which you added from their own list, and how many are left.
If a finished item unblocks Claude work in `docs/plans/OFFICE_CLEANUP_CLAUDE.md`,
name it in one line and ask whether to start it.
