# OFFICE_CLEANUP_PLAN.md — master plan: paperwork, Drive and email

Status: draft — 2026-12-13, for the owner

This plan comes from a read-only review of the office mailbox (last 90 days) and
the office Drive on 2026-12-13. It covers three areas:

1. **Paperwork** the construction industry expects you to keep: subcontractor
   insurance, lien waivers, the injury log, the safety program, renewals and
   job closeout.
2. **Organizing the Drive.**
3. **Organizing the email.**

Every task is in exactly one of three sub-plans, sorted by who does it:

| Sub-plan | Who does it | What it holds |
|---|---|---|
| [OFFICE_CLEANUP_APP.md](OFFICE_CLEANUP_APP.md) | The app (built by Claude, shipped through the release queue) | New tools, warnings and checklists so the work stays done |
| [OFFICE_CLEANUP_CLAUDE.md](OFFICE_CLEANUP_CLAUDE.md) | Claude, one step at a time, each with your yes first | Drafting, sorting, labeling and one-time cleanup jobs |
| [OFFICE_CLEANUP_OWNER.md](OFFICE_CLEANUP_OWNER.md) | You (or the office manager) | Decisions, signatures, calls, and settings only you can reach |

Everything from the review that falls outside these three areas (security,
bills, client billing) is one checklist in
[OFFICE_CLEANUP_OTHER.md](OFFICE_CLEANUP_OTHER.md). Several items there are
urgent this week, so look at it first.

## Two things that shape the order

**Some email labels and Drive folders run the automation.** The automatic bill
pickup, the hourly JobTread mirror and the invoicing filing all rely on certain
label names and folders. Those are listed in the Claude plan under "Do not
touch". No cleanup step renames, merges or deletes them. Any change to them is
an Apps Script change that you approve first.

**Claude cannot move or delete most Drive files directly.** The Drive tool
Claude uses can only change files it created itself, even though office@ owns
everything. So each Drive cleanup works in two steps. First Claude writes a
"move map", a spreadsheet of every file and where it should go, for you to
approve. Then either the office does the moves by hand, or Claude writes a
one-time Apps Script job that you approve and run.

## Order of work

### Week 1: decisions and quick wins

- You make the decisions in the Owner plan, section 1: which handbook is the
  real one, the job numbering style, the lien waiver forms and the warranty
  terms. Most later steps wait on these.
- Claude drafts the new email label set and the Drive move map (Claude plan,
  C13 and C7) for you to review.
- You set up the unsubscribes and electrical@ forwarding (Owner plan O13 and O14).

### Weeks 2–4: cleanup

- Claude runs the approved email label cleanup and the inbox triage.
- The Drive move map is carried out, and duplicates are archived.
- Claude prepares the paperwork drafts (APP safety program revisions, warranty
  letter, lien waiver templates, SOP consolidation). You review and sign.
- The app gets its first features: lien waivers and job closeout (App plan
  A1 and A4), since those need your forms first.

### Month 2: keep it clean

- The remaining app features ship (injury log, first-aid roster, the inbox
  health line, the job folder setup).
- The company files move to a shared drive (Owner plan O11 and Claude plan C11),
  done last because it touches everything.
- Monthly: a 30-minute pass through the warnings inbox and renewals list.

## How to track it

Each sub-plan has checkboxes. Tick them as items land. When every box is
ticked, the still-true rules move to the doc that owns them (the SOPs page, the
handbook, `THEME.md`/`CLAUDE.md` for app rules), open app features go to
`src/lib/roadmap.ts`, and these five files are deleted.

## How Claude checks progress

Every step for you or the bookkeeper is also on Admin → Owner To-Dos, which
ticks a to-do on the Office job named "Owner: <the step>". The list itself is
`src/lib/ownerTodos.ts`; each item's `source` names the plan and item it came
from. To learn what you finished, Claude runs `/owner-todos`: it reads those
Office job to-dos from JobTread, records the done ones in the list, ticks the
matching box in these plans and ships. The page's "Copy for Claude" button gives
the same status as text to paste into any chat.
