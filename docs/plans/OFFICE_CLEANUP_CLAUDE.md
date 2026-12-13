# OFFICE_CLEANUP_CLAUDE.md — what Claude does, with your yes first

Status: draft — 2026-12-13, for the owner. Part of
[OFFICE_CLEANUP_PLAN.md](OFFICE_CLEANUP_PLAN.md).

Claude can do each of these in a session, but only after you approve that step.
The pattern is always the same:

1. Claude reads and drafts.
2. Claude shows you exactly what it will change.
3. You say yes.
4. Claude makes the change and reports back.

Nothing is deleted. Anything removed goes to an "_Archive" folder or label,
so it can be put back.

## Do not touch: the automation depends on these

Claude never renames, merges or deletes these, and no filter may hide them.
Changing one is an Apps Script change you approve first.

**Email labels** (read by the automatic bill pickup and lead capture):

- Processed
- Added to JT
- Not an Invoice
- _Invoice to Log
- _todo
- _Lead Captured
- PAID
- Sunset Invoices/Processed
- Sunset Statements
- ALLPHASE Processed
- LSWDD/Processed
- Processed Invoices (Entered in QB & Client Folders)
- **every "_JT Invoice <Customer> – <Job>" label.** These are job tags the
  15-minute bill scan reads. An empty one is normal, so they are not clutter.
  (This corrects the review, which counted 22 of them as clutter.)

**Inbox placement:** the invoice logging looks for attachments *in the inbox*.
No filter may skip the inbox for vendor mail until that is changed on purpose.

**Drive folders:**

- appsheet/data and everything in it (the live Project Database and photos)
- the 2) Invoicing tree, including its _trash and _ORPHANED_FOR_DELETION
  folders
- each job's Tracking Sheet
- 5) Labor Reports
- Safety Meetings
- Mileage Reports
- Office Weekly Summaries
- Plaud
- the Ascent AppScript folder
- **House Manual Files, which must stay at the top level** (it is found by
  name there)

Moving most of these is safe, because the script finds them by their Drive ID.
Renaming or deleting them is not.

## Paperwork

- [ ] **C1. Revise the accident prevention program (APP)**
  - Claude drafts a new copy of "Ascent APP 2025" with the "Sample Company"
    wording replaced by Ascent's real details: names, job-site rules,
    first-aid people, emergency numbers, and the safety meeting schedule the
    app already runs.
  - Changes are marked for your review. You sign the policy letter (O7).

- [ ] **C2. Draft lien waiver forms**
  - Four short forms: conditional and unconditional, for progress payments
    and for the final payment.
  - Washington has no required state form, so these are drafts for your
    attorney to approve (O2). They feed the app's lien waiver log (A1).

- [ ] **C3. Draft the warranty letter and closeout package**
  - A warranty letter template (start date, length, what's covered, how to
    call it in), plus the closeout checklist wording for the app (A4).
  - Built on your warranty terms (O4).

- [ ] **C4. Merge the SOPs into the app's SOPs page**
  - Combine the "Ascent SOP Binder" draft, the older SOPs in 0) Operations
    (Billing, Invoice Management, Intake, Communicating with Architects), and
    the Office Manager and Shop Manager Procedures.
  - The result is one set with no overlaps and no "[confirm]" placeholders.
    Claude flags anything that conflicts for you to decide (O5).
  - Each finished SOP is loaded into the SOPs page, by the office or by a
    one-time import you approve.

- [ ] **C5. Gather every renewal date**
  - Read the license, bond, permit and policy PDFs in Drive: business license,
    GC and electrical bonds, reseller permit, contractor registration, L&I,
    general liability, auto, health plan, domain name, vehicle registrations.
  - List each with its expiry date and where the proof is filed, for the
    office to enter on the Renewals page (O9).

- [ ] **C6. Catch up on subcontractor insurance certificates**
  - Read the 14 certificates filed in "Subcontracters/Insurance
    Certificates/2026" and list each vendor's expiry date to enter in
    JobTread. The office enters them; Claude does not write to JobTread here.
  - List the roughly 20 subs who never answered the October request, so the
    office can send the Vendors page's "Request COIs" again.

## Drive

- [ ] **C7. The move map**
  - A spreadsheet of each of the ~60 loose top-level files and each overlapping
    folder (Invoices, Processed Invoices, Expenditures, EXP, Revenues, the
    Cost to Classify folders, the second Safety Meetings folder…).
  - Each row shows where it should go in the numbered system. Folders on the
    "Do not touch" list are marked as staying put.
  - Company documents misfiled under Subcontracters (Ascent's own L&I, bond
    and liability certificates) go to Business Documents.
  - Files from 2021–2022 in 1) Office Management go to the archive.
  - You approve the map (O12).

- [ ] **C8. The duplicates list**
  - One keeper per document, the rest to "_Archive":
    - the extra handbooks (keep the one you pick in O1)
    - the nine "Copy of Project Database" snapshots
    - the three "Costs to Classify" sheets
    - three copies of keeler-project-profile.md
    - two AscentBot guides
    - four preconstruction agreement templates
    - three business-license files
    - one duplicated certificate
    - the leftover AppSheet "BodyTemplate" and "AttachmentTemplate"
      documents
  - Claude also finds out what keeps making the Project Database copies, so
    it stops.

- [ ] **C9. Carry out the move map**
  - The Drive tool Claude uses can't move files it didn't create. So Claude
    writes a one-time Apps Script job that moves files per the approved map
    and archives the duplicates.
  - The job runs first as a dry run that only reports what it would do. It
    never deletes. You approve the deploy and the real run.
  - Or the office does the moves by hand from the map.

- [ ] **C10. Update the job folder template**
  - Build a new template folder that matches what live jobs actually use:
    Certifications, Takeoffs, Construction Binder, Geotech, Permits,
    Closeout, Lien Waivers and so on.
  - The 2023 template is retired once you approve. The app then makes each new
    job's folder from it (A6).

- [ ] **C11. Shared drive readiness check**
  - Before the move to a shared drive (O11), list every place the app or the
    automation finds a folder by name or at the top level, what would break,
    and the small Apps Script changes needed.
  - Also list the folders owned by someone other than office@, such as
    Electrical Projects. Those people must hand ownership over first.

- [ ] **C12. Retire the old lead trackers**
  - Check that the app's Leads page holds everything in the Leads doc, the
    Leads sheet, the New Inquiry sheet and architect_cold_call_tracker.
  - Then archive those four.

## Email

- [ ] **C13. Draft the new label set**
  - About 10 top labels, for example Bills, Clients, Subs, Insurance & HR,
    Banking, Leads, Permits, Personal and _Archive, with each client as a
    sub-label under Clients.
  - The automation labels stay exactly as they are. You approve the set.

- [ ] **C14. Clean up the labels**
  - Merge the duplicate client labels: Berger / Kevin Berger, Gormley / Genna
    Gormley, and the four Velorum variants, one of them misspelled. Merging
    means relabeling their emails, then removing the extra label.
  - Remove labels with no emails that the automation doesn't use.
  - Claude shows you the full list first.

- [ ] **C15. Triage the old inbox**
  - Sort the 48 inbox emails older than 30 days into two groups:
    - "needs action", which goes to you as a short list
    - "done", which is archived once you say yes

- [ ] **C16. Unsubscribe list and filter rules**
  - List every newsletter and promotion to drop: the coffee promotions, the
    Shop app, Figma, Perigold, Intuit and trade-show marketing,
    offshore-staffing pitches, and association newsletters.
  - Write out the exact Gmail filter rules for you to paste in (O13).
    Claude's tools can't create Gmail filters.
  - With your yes, archive the old promotions already sitting there.

- [ ] **C17. Label the personal mail**
  - Put a "Personal" label on the personal and third-party mail already in
    office@ (home and auto insurance, loan and card statements), so it's out
    of the way until it's redirected (O15).
