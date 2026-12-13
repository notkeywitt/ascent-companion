# OFFICE_CLEANUP_APP.md — what the app takes on

Status: draft — 2026-12-13, for the owner. Part of
[OFFICE_CLEANUP_PLAN.md](OFFICE_CLEANUP_PLAN.md).

These are changes to the app (and its Apps Script back end) so the paperwork,
Drive and email stay organized without anyone having to remember. Each one ships
through the release queue the usual way. None of them writes to JobTread.
Sizes: S = about a day, M = a few days, L = a week or more.

The app already handles several of these. The subcontractor insurance register,
the renewals list, change orders, the preconstruction checklist, the punch list,
the house manual, the SOPs page, the handbook page and new-hire paperwork are
all built. Permits and inspections are planned in `PERMITS_PLAN.md`. The items
below fill what's still missing.

## Paperwork

- [x] **A1. Lien waivers per subcontractor payment** (M) — built 2026-12-13
  (Bills → Lien Waivers). On Auto only the 7 vendors whose JobTread Type is
  Subcontractor are tracked: set the rest, and suppliers like Sunset, to Yes
  on the Vendors page (Owner plan O20).
  - For each subcontractor bill: conditional waiver requested and received
    before payment, and unconditional waiver received once the payment clears.
  - The waiver PDF is filed in the job's Drive folder.
  - A warning appears in the warnings inbox when a sub is paid without a
    conditional waiver, or 30 days after payment with no unconditional one.
  - Why: the review found no lien waivers anywhere in Drive. This protects you
    and the homeowner from a sub or supplier putting a lien on the house.
  - Waits on: you picking the waiver forms (Owner plan O2).
  - Add to `src/lib/roadmap.ts` when approved.

- [x] **A2. Incident reports and the yearly injury log** — built 2026-12-13.
  The Feb 1–7 summary reminder is a card on Home (owner's choice). The printed
  300A leaves address, industry code, average employees and hours to fill in
  by hand. (M, extends roadmap
  `safety-forms`)
  - Incident and near-miss report on the phone, filed to Drive the same way
    safety meetings are.
  - Each recordable injury goes into a yearly injury log, in the same shape as
    L&I's form 300.
  - A reminder on Feb 1 to print and post the yearly summary (form 300A),
    which must stay up from Feb 1 to Apr 30.
  - Why: no injury log or incident forms were found.

- [x] **A3. First-aid and CPR card roster** — built 2026-12-13 (Employees →
  First Aid Cards). (S, roadmap `cert-roster`, already
  listed)
  - Each employee's card with its expiry date, warned 30 days out.
  - Why: L&I expects a first-aid-trained person on every job site. The cards
    are scanned in Office Management with no expiry tracking.

- [x] **A4. Job closeout checklist** (M) — built 2026-12-13 (Jobs → Closeout),
  plus a "One-year walk-through booked" item that clears the 11-month warning.
  - One checklist per job, beside the punch list:
    - final punch list signed off
    - final inspection passed
    - final lien waivers from every sub (ties to A1)
    - warranty letter sent, with the warranty start date
    - house manual published
    - deposit used up and final invoice sent
    - closeout photos
  - A reminder 11 months after the warranty starts, to book the one-year
    walk-through.
  - Why: today there's no standard way a job is finished. The only warranty
    files found were vendor warranty PDFs.
  - Waits on: your warranty terms (Owner plan O4).

- [x] **A5. Insurance certificates: "filed but no expiry date"** (S) — built
  2026-12-13. Nothing writes to the AppSheet Vendors folder any more.
  - When the back end files a subcontractor's insurance certificate (COI) PDF
    and the vendor still has no expiry date in JobTread, show it on the Vendors
    page and in the warnings inbox. Today a filed certificate with no date just
    sits there.
  - Retire the second drop-off spot for certificates (the leftover AppSheet
    Vendors folder) so they land in one place.
  - Why: 14 certificates were filed by hand Oct 26 to Nov 6, but the old
    tracker was never updated. The new register only warns if someone types in
    the date.

## Drive

- [x] **A6. New job folder made from the template** (M) — built and deployed
  2026-12-13 ("Make job folder" on the job card).
  - When a job is set up, the app makes its Drive folder from the job
    template, named in the numbering style you choose (Owner plan O3), for
    example "2026-04 Berger".
  - Today folders are copied by hand, and the template (last changed 2023)
    is missing about 20 folders live jobs use.
  - Waits on: the updated template (Claude plan C10) and your numbering
    choice.

- [x] **A7. One name style for change orders** (S) — not app work. The app
  doesn't name these documents; they're typed by hand in Drive. Now a habit for
  the office (Owner plan O17).

## Email

- [x] **A8. "Processed" labels that mean processed** (S, Apps Script) —
  deployed 2026-12-13. "Processed" stays (it stops double reads); each new
  Sunset email also gets "In JobTread" or "Not in JobTread". No code ever used
  "ALLPHASE Processed".
  - Today "Sunset Invoices/Processed" is put on Sunset mail when it is read in,
    not when the bill reaches JobTread, so 710 "processed" emails are still
    unread. "ALLPHASE Processed" was on none of the ~50 All-Phase emails.
  - Change it so the label goes on only after the bill is in JobTread, and fix
    the All-Phase path once its mail arrives in office@ (Owner plan O14).
  - An Apps Script change. You approve the deploy.

- [x] **A9. Screen out spam web leads, and alert on real ones** — spam screen
  deployed 2026-12-13 ("_Lead Spam"; "_Lead Not Spam" overrules). Lead
  alerts built 2026-12-13: AscentBot posts each new real lead to the Chat
  space you choose, and the twice-daily run checks for leads. Nothing posts
  until someone asks AscentBot in that space to post new web leads there
  (Owner plan O21). (S, Apps Script
  plus the app)
  - The web-form pickup labeled four "family office" solicitations, and one
    using the company's own info@ address, as "_Lead Captured".
  - Add a spam screen. Send the office a phone alert for each real lead, so
    every lead gets a same-day reply (one waited three days).
  - Pairs with the roadmap item "Leads import on a timer".

- [x] **A10. Inbox health line in the weekly summary** (S) — built 2026-12-13
  - The weekly office summary adds three numbers:
    - inbox emails older than 30 days
    - overdue or past-due notices that arrived this week
    - vendors or clients who wrote twice without a reply
  - Why: the inbox has become the to-do list (184 threads, 48 older than a
    month), and that's how overdue notices slip through.
