# Plan — simplify warnings, reminders and to-dos

Status: in progress — 2026-12-09 (agreed; steps 1–2 built)

The owner's complaint: Needs attention, Before you send and the to-dos all
overwhelm, are hard to understand and fix, and overlap. The LSWDD pay pop-up is
the one that works: simple, clean, dismissable but persistent.

## Why the LSWDD pop-up works (the pattern to copy)

1. One thing, said in plain words with its date and amount ("Pay LSWDD by
   Monday — 4 bills, $1,812").
2. One button, straight to the page that fixes it.
3. Later hides it until tomorrow, for that person, on every device.
4. It comes back every day until the work is actually done, then goes away by
   itself. Nobody has to close it.
5. It does not show on the page that already shows the same thing.
6. It is rare: it only exists when something is due.

## What is there today

| Surface | Where | What it holds |
|---|---|---|
| Needs attention (Home) | count button → sheet | first 5 warnings, then the work queues, then the whole morning digest |
| Needs attention (Office dashboard) | card | every warning, grouped by where it came from |
| Warnings list (`findings`) | both of the above | 15 sources: invoice-review, pre-send, stuck-vendors, needs-project, uncaptured, flagged-bills, time-sync, billing-month, supplies, digest, sunset-duplicates, sunset-unreconciled, tracking-sheet-risks, lswdd-pay, notices |
| Work queues (`homeAttention.ts`) | Home sheet, field "Needs you", Bills hub | Warnings, Stuck, Invoices to log, Time off, Requisitions, Amazon import, LSWDD import, Bills to delete, Feature requests |
| Morning digest | bottom of Home sheet (admin) | Crew activity, Time not in JobTread, Reminders, Invoice review, Draft bills past cutoff, From your email, Waiting on a reply |
| Before you send | job's tracking sheet card; also auto-run per job on the invoicing page | same checks as invoice review, per job |
| To-do lists | Home to-do card; Office dashboard to-dos | JobTread to-dos |
| Stuck vendor | app-wide pop-up + Home banner + Not-in-JobTread banner | vendors missing in JobTread |
| LSWDD pay | app-wide pop-up | pay the statement |
| Billing month | red month on Home masthead | switch the month |
| Announcements | banner / pop-up under the header | messages the office writes to the team |
| New version | banner (admin) | refresh for the new deploy |
| Toasts | corner | "Saved", "Undo" after an action |

## What is wrong

**The same problem is counted two or three times.**
- Bills with no job: the "Stuck" queue row, one warning per bill under "Bills
  with no job", and often again under "Bills not in JobTread" — all opening the
  same page.
- Invoice problems: "Invoice review" rows and "Before you send" rows come from
  the same checks for the same month, kept separately, so dismissing one leaves
  the other. The digest's "Invoice review" section repeats them a third time.
- Time: "Time sync" warnings and the digest's "Time not in JobTread".
- Vendors missing in JobTread: pop-up, Home banner and warning rows.
- Billing month: red month on Home and a warning row.

**To-dos are dressed up as warnings.** The digest copies every JobTread to-do
that is overdue or due within 7 days (up to 40) into the warnings list, plus
the digest reminders, "From your email" items and "Waiting on a reply" emails.
The same to-dos are already on the Home to-do card. This is most of the noise.

**One name, two lists.** "Needs attention" on Home is warnings + queues +
digest; on the Office dashboard it is warnings only. The "Warnings" queue row
opens the Office dashboard.

**Grouped by where it came from, not by what to do.** Headings like "Stuck
vendors", "Tracking sheet columns", "Sunset statements", "Daily digest".

**Later and ✕ mean different things in different places.** Later on the
warnings list hides a company row for the whole office; the stuck-vendor pop-up
comes back every new browser session; a Before-you-send "clear" lives on one
device; digest dismissals are a separate store; LSWDD's Later is per person.

## The proposal: three kinds, one rule each

### 1. Reminders — the LSWDD pattern, for things with a date

A card at the top of Home in the LSWDD style (title with date/amount, one line,
one button, Later). On the due day or once overdue it also pops up app-wide,
exactly as LSWDD does today (owner: pop up on due dates only). One pop-up at a
time. Goes away by itself when done.

Candidates:
- Pay LSWDD (exists — no change)
- Import last month's LSWDD / Amazon (today a quiet queue row)
- Switch the billing month (past the 10th; today the red month + a warning)
- Invoices go out on the 15th: N problems left (from the 10th; today scattered
  invoice-review rows)
- A vendor is missing in JobTread, so N bills can't land (replaces the
  stuck-vendor pop-up and banners)
- The Mac check did not run today (admin)

### 2. Needs attention — one list, one row per kind of work, with a count

Merge the warnings list, the work queues and the digest into one list. Each row
names the work and opens the page where it is done. No per-item rows on Home.
Same list wherever it is called Needs attention (Home, Office dashboard; the
Bills hub shows its bill rows; field and lead see only their own rows). Office
staff do NOT get the admin's list (owner): each row stays behind its page's own
view, as today. Feature requests leave the list and become a count on Admin
(owner).

Rows, money-first:
- Invoice problems for <month> (invoice review + Before you send, counted once)
- Bills that can't reach JobTread (no job picked + never reached + vendor missing)
- Invoice emails to log
- Bills flagged for a correction
- Draft bills past the cutoff
- Time that doesn't match JobTread
- Time off to approve
- Requisitions to order
- Bills to delete (admin)
- Sunset statements to reconcile / duplicates
- Supplies running low

The per-item detail (Later, ✕, Approve bill, Mark done) moves to the page the
row opens. The full warnings list stays reachable as "All warnings" for admin.

### 3. To-dos — only in the to-do list

Stop copying JobTread to-dos, digest reminders and email items into warnings.
Email items ("Waiting on a reply", "From your email") are dropped (owner). Crew activity is already the
Clocked in card. Then retire the digest section under Needs attention.

### Rules that apply to all three

- **Later** = hidden for you until tomorrow morning, on every device.
- **✕ Not a problem** = hidden for everyone; Hidden shows who and why.
- Labels say what to do, not which system found it.
- Red only for overdue or money at risk.
- Before you send stays on the job's page as it is; it stops adding its own
  copies to the warnings list.

Unchanged: announcements, toasts, the admin new-version banner.

## Build order (each step ships on its own)

1. **Done 2026-12-09.** The digest stops copying into the warnings list
   (`closeInboxCopies` in `src/lib/digest/run.ts` resolves the old copies; delete
   it once no "digest" rows stay open) and `email-signals` / `email-followups`
   are off in `src/lib/digest/settings.ts`. Digest reminders still show in the
   digest section until step 6 gives them a home.
2. **Done 2026-12-09.** Bills with no job and bills that never pushed are one
   Needs attention count, "Bills that can't reach JobTread" (the `stuck` row in
   `homeAttention.ts`), not one warning per bill; Before you send no longer
   writes warnings (the monthly review owns them); the digest's
   `time-not-in-jobtread` and `invoice-review-window` checks are off. Retired
   sources' old rows close on refresh (`RETIRED` in `findingSources.ts`).
   Missing vendors and the billing month are still shown twice; step 4 fixes them.
3. Rebuild Needs attention as the count-per-kind list (one loader feeding
   `TodayQueue`, the Home sheet, the Office card and the Bills hub). Item detail
   on the target pages.
4. Reminder card + app-wide pop-up for due-today items, generalised from
   `LswddPayReminder`; move Amazon/LSWDD import, billing month, send day,
   vendor missing into it; retire `StuckVendorPopup`.
5. One Later/✕ meaning everywhere (per-person snooze in the store).
6. Retire the digest section once its pieces have homes.

None of this adds a JobTread write or a new inline Fix; the two approved fixes
(Approve bill, Mark done) move with their rows.

## Owner's answers (2026-12-09)

1. Reminders pop up on the due date; a card before that.
2. Email follow-ups: dropped.
3. Feature requests: a count on Admin, not a Needs attention row.
4. Office staff do not see the admin's Needs attention list.
