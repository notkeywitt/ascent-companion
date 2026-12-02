# QBO_MONEY_AUDIT.md — where our code can change QuickBooks money

Status: in progress — 2026-12-02

On 2026-12-01 we found that voiding a draft bill sent it to QuickBooks. This
audit looks for every other place in the same family, in both repos
(`ascent-companion` and `ascent-appscript`), and checks live JobTread data for
proof. It is read-only: nothing in JobTread, QuickBooks, the sheets or Drive was
changed, and no code was fixed. The fixes wait for the owner's pick.

Two kinds of finding are kept apart:

- **Part 1 — confirmed in live data.** Real documents, real dollars.
- **Part 2 — possible by reading the code.** It has not happened yet (or we
  cannot see it), but the code allows it.

## The short version

1. **The void walk sent 47 bills to QuickBooks, not 20.** $63,993.45 since
   2026-09-08. The known Sunset batch is 22 of them ($11,507.61). The other 25
   ($52,485.84) include Preferred Plumbing $24,145, Rendon $7,600 + $4,973.88
   and Absolute Asbestos $6,830.50. Some invoices now sit in QuickBooks two to
   five times.
2. **Nine client invoices ($298,755.74) were voided in JobTread but never in
   QuickBooks**, as far as JobTread can tell. They were voided by hand in
   JobTread's own screens, not by our code. One is a $20,000 retainer that
   QuickBooks had already marked paid.
3. **$5.4 million of finished bills and client invoices are marked "don't push
   to QuickBooks".** One tap on the bill page's Push to QuickBooks switch would
   send any of them, and the money check tells the office to tap it.
4. **Apps Script resends JobTread writes after a timeout** and can **overwrite a
   bill that is already in QuickBooks** when the same invoice number is captured
   again. The app's own JobTread connection never does either.
5. **A failed "Create draft invoice" walks the new client invoice through
   "pending" to void it**, the same mistake as the bill void. It has not fired
   yet.
6. **A July batch void removed $19,375.97 of QuickBooks payment records** on
   Otis Perkins, then failed to void the bills. 16 bills were left half-done.
7. **Good news:** no draft carries a QuickBooks id, nothing marked "don't push"
   has reached QuickBooks, and setting "don't push" before a status change is
   proven to keep a document out of QuickBooks.

## Progress (fixes)

Batch 1, "stop the bleeding", landed on branch
`claude/qbo-audit-fixes-batch-1-lndwfi` in both repos on 2026-12-02. Verified
with unit tests, typecheck, lint and the Apps Script checks only — nothing was
written to JobTread, QuickBooks, the sheets or Drive. Not yet deployed.

| Finding | What changed | Commit |
|---|---|---|
| 2.1 | Turning "don't push" off on a document past draft needs an admin and a confirm naming the document and its exact amount (server refuses otherwise). The money check no longer says "un-tick it" on a finished bill and skips historical-cost and opening-balance documents. | companion `782464e` |
| 2.3 | A failed "Create draft invoice" is set "don't push" and left as a draft for the office to delete. It is never walked to void. The create and the clean-up are journalled. | companion `574506a` |
| 2.11 | The preview's writes switch now stops all eight Apps Script write routes. | companion `fe204a6` |
| 2.12 (buyback slice) | A buyback line lands only on a draft Shop bill with no QuickBooks id. | companion `b0a0ae7` |
| 2.2, 2.14 | Adoption and the sheet-to-JobTread update path touch only a draft with no QuickBooks id (no re-dating, no "don't push" overwrite past draft). | appscript `b3bc080` |
| 2.4 | Apps Script retries reads only; a write is sent once. | appscript `b3bc080` |
| 2.5 | The void refuses a draft unless "don't push" is on, never rolls back, has no "via approved" route, decides before touching payments, and logs QuickBooks-linked payments. A move never walks such a draft. | appscript `b3bc080` |

Batch 1 was shipped on 2026-12-02: Apps Script merged to `main` (`01605bc`),
the app queued as `ready/qbo-audit-fixes-batch-1-lndwfi`.

Batch 2, "visibility, consistency and edge cases", is on the same branch,
2026-12-02. Same checks; nothing written live. Shipped 2026-12-02: Apps Script
merged to `main` (`c5fe53a`), the app queued with the same `ready/` branch.

| Finding | What changed | Commit |
|---|---|---|
| 2.3 (owner, Batch 2) | A failed "Create draft invoice" is DELETED through a new Apps Script action, `deleteDraftInvoice` (a fresh, unpaid, never-in-QuickBooks draft client invoice on that job only), so it no longer blocks the retry. If the delete is refused, it falls back to "don't push" and left as a draft. | companion `5439a87`, appscript `c8a85bf` |
| 2.9 | Status, "don't push" and void writes journal "QuickBooks: sent (id) / not sent (as of the change)". Journals added to move, change vendor, buyback, change orders, Amazon import, Not in JobTread, Log invoice from email and Needs project (Create draft invoice was done in Batch 1). | companion `63f18ba` |
| 2.8 | One duplicate rule in both repos: a voided bill with a QuickBooks id blocks a re-capture and goes to review; one without does not. Every externalId suffix uses one 32-character rule in both repos, and Apps Script caps every number. The Sunset statement match reads a `-B` clone as its invoice and folds `-2`…`-99` parts into it. | companion `3298296`, appscript `cb72288`, `568d269` |
| 2.7 | A move or vendor change re-checks the bill's status and QuickBooks id inside the script lock, then copies the bill's current lines from JobTread before recreating it. Create-first was declined by the owner; delete-first stays (see 2.7). | appscript `1300c37` |
| 2.12 | Split bill creates the new bill with every line in one call and journals before deleting; Split and Combine report a line that would not delete. The sheet-to-JobTread update marks the row "Pending Update" until it finishes. The deletion copy keeps the QuickBooks id. Historical cost keeps delete-first, by the same decision as 2.7. | companion `464446d`, `457b698`, appscript `5691df8` |
| 2.13 | Bill tax, the void's payments and the post-create line ids read every page. The deletion copy keeps every line and file and says when it is incomplete. | companion `457b698`, appscript `fce0097` |
| 2.15 | The three 2099 probes create with "don't push" and clean up by delete. The round-2 mechanics probe is retired behind a switch and refuses anything but an open draft. The record-tax probe is a dry run by default and refuses a bill in QuickBooks or past draft. | appscript `5691df8`, companion `a4e5f54` |

Batch 3, first half, is on the same branch, 2026-12-02. Same checks; nothing
written live. Not yet shipped. The second half (which bank-feed vendors default
to "don't push", the Sunset statement bills, and re-arming the QuickBooks lock
on re-codes) waits on the bookkeeper.

| Finding | What changed | Commit |
|---|---|---|
| 1.2 (wording only) | Every bill Approve button reads "Approve & send to QuickBooks" (Tracking Sheets, a bill's card, Sunset Statements, Bills, LSWDD, All Jobs), and its confirm says QuickBooks keeps its copy even if the bill is voided later. One wording: `src/lib/approveCopy.ts`. | companion `8db0376` |
| 2.6 (narrow write) | A save sends only the lines that changed. Re-coding one line on a bill in QuickBooks no longer rewrites every coded line. A draft still carrying the legacy tax field still sends every line. | companion `eefb35a` |
| 2.10 | Step 4 removes an original only when its copy is in QuickBooks and matches it (amount, job, date); a draft original already in QuickBooks goes to the bookkeeper. The page lists every voided original QuickBooks still holds, with both QuickBooks ids, and copies the list. | companion `39295f6` |

## What JobTread can and cannot tell us

- When JobTread sends a document to QuickBooks it fills in `qboId` and writes
  **no event**. `qboId` is the only trace. `purchase:N` is an Expense, a bare
  number is a Bill, `vendorCredit:N` is a credit.
- A void walk shows as two status changes about 0.1 s apart, made by Apps
  Script's grant (`JT_ASCENT`): draft → pending, then pending → denied.
- When the bookkeeper deletes a bill in QuickBooks, JobTread voids its copy with
  the note "Bill deleted in QuickBooks Online". It cannot record that for a
  bill that was **already** voided in JobTread. So for a walked bill we cannot
  tell from here whether QuickBooks still has it.
- **Voiding in JobTread does not remove the QuickBooks copy** (the 2026-12-01
  incident). Every document that is void in JobTread and has a `qboId` is still
  in QuickBooks until the bookkeeper removes it there.
- **"Don't push" set before a status change works.** Proven live: the three
  historical-cost bills ($833,597.82) were approved with "don't push" on and
  have no QuickBooks id. So do 26 client invoices set to "don't push" while
  draft and then sent, approved or voided, including two walked draft →
  pending → denied (22PbdqiVG4m6, 22Pbdtb6dXxd).

---

## Part 1 — Confirmed in live data (ranked by money)

### 1.1 Client invoices voided in JobTread, still in QuickBooks — $298,755.74 (9)

- **What happened:** nine client invoices that had gone to QuickBooks were set
  to void in JobTread's own screens. Six of them were voided minutes after they
  were sent on 2026-11-16, and replaced. QuickBooks keeps its copy unless the
  bookkeeper voids it there.
- **Where:** by hand in JobTread, not our code. It is in this audit because it
  is the same family: a void in JobTread that QuickBooks never hears about.
- **Proof:** live. Price before tax:

  | JobTread doc | Job | Invoice # | Price | QuickBooks id | Voided |
  |---|---|---|---:|---|---|
  | 22PiDbtH3aW4 | Bunkhouse | 465 | 97,336.61 | 48268 | 11-16 |
  | 22PiDcFCthkC | Pole Barn | 95 | 75,851.82 | 48270 | 11-16 |
  | 22Pi56t2VWCz | Main House | 40 | 24,022.13 | 47806 | 11-16 |
  | 22PiDc5ZKnQG | Main House | 53 | 24,022.13 | 48269 | 11-16 |
  | 22PgK5g9u2t7 | Remodel – PreCon Budget | 1 | 20,000.00 | 46101 | 11-02, after QuickBooks recorded payment on 10-20 |
  | 22PiDcgKLxm9 | Beach Shack – PreCon Budget | 50 | 19,889.94 | 48273 | 11-16 |
  | 22PiDcKNiAR3 | Main House | 29 | 19,699.55 | 48271 | 11-16 |
  | 22PeX2k5Ywhb | Patio Repair | 22 | 17,000.00 | 44490 | 11-02 |
  | 22PiDcTXurg2 | Apartment Remod | 137 | 933.56 | 48272 | 11-16 |

  A tenth (22PaRUTUfwFF, $354) was deleted in QuickBooks first, which is fine.
- **So far:** $298,755.74 of client invoices that JobTread calls void.
- **Likelihood:** already happened. It repeats whenever someone voids a sent
  invoice in JobTread.
- **Fix:** the bookkeeper checks these nine in QuickBooks (Part 4). Going
  forward, a sent invoice is voided in QuickBooks first. No code change.

### 1.2 Bills the bookkeeper had to delete after the app approved them — $78,355.69 (48)

- **What happened:** 48 bills were approved, went to QuickBooks, and the
  bookkeeper then deleted them there (12 in September, 23 in October, 13 in
  November). Many were Office-job overhead (coffee, Google, utilities,
  insurance such as RLI $1,937.56 and Wyld $2,225) that the app approved in two
  bulk runs: 2026-10-14 (30 status changes) and 2026-11-14 (175 status changes
  in about three minutes). QuickBooks most likely had them already from the
  bank feed. The seven Sunset statement bills ($13,968.19, `STMT-…`, Office
  job) are in this group too: approved 11-03, paid in QuickBooks, deleted in
  QuickBooks 11-16.
- **Where:** `/api/bill-status` (Approve, one bill or every draft on screen,
  `src/app/trackingsheet/useBillApproval.ts`) and `/api/sunset-statement-bills`
  ("Create Bills" on Sunset Statements). Approve is the push, and the screen
  never says so.
- **Proof:** live (JobTread's "Bill deleted in QuickBooks Online" events).
- **So far:** cleaned up by the bookkeeper. The cost is her time, and the risk
  that one is missed.
- **Likelihood:** recurring, every bulk approval.
- **Fix:** label Approve as "Approve and send to QuickBooks". Set "don't push"
  by default for vendors the bank feed already brings in (decide the list with
  the bookkeeper). Retire "Create Bills" for Sunset statements, or create those
  bills with "don't push" on. **Stop and ask** (JobTread write path).
- **Label done 2026-12-02** (companion `8db0376`). The bank-feed vendor list and
  the Sunset statement bills wait on the bookkeeper.

### 1.3 The void walk sent 47 bills to QuickBooks — $63,993.45

- **What happened:** every "void" of a draft walked it draft → pending → denied,
  and JobTread pushed it to QuickBooks at "pending". It ran from 2026-09-08 to
  2026-12-01, through Delete, Move to another job, Change vendor, the Invoice
  Status "void duplicate drafts" fix, Bill Clones, and the probe scripts. All 47
  walks were made by Apps Script.
- **Where:** `ascent-appscript` `JobTread.js:_jtVoidDocument`, reached through
  WebApp `voidBill`, `_jtRetireDocument` (moves) and the Diagnostics probes.
- **Proof:** live, every bill listed in Appendix B with its QuickBooks id.
  - The known Sunset batch: 22 bills, $11,507.61 (11-02 to 12-01).
  - 25 more, $52,485.84, back to 2026-09-08: Preferred Plumbing 22PgzeNDk4Sk
    $24,145; Rendon 22PhSSYmgi6p $7,600 and 22PhPUXwrxcN $4,973.88; Absolute
    Asbestos 22PfWgynFayX $6,830.50; Sunset 713471 $1,925.74, 714536 $1,872.40,
    712058 $1,588; Huck Phillips $1,092.15; and 17 smaller ones, including a
    $0 North Star Drywall bill.
- **The same invoice in QuickBooks more than once:**
  - 15 invoice numbers carry two QuickBooks ids. In 7 the walked copy's
    replacement is also live, so QuickBooks counts the invoice twice unless the
    bookkeeper removed the first: $4,367.56 (711701, 712058, 713435, 713471,
    INV-30f9173a, INV-ba708d94, INV-ea3e0588).
  - Sunset 714536 ($1,872.40): five documents, five QuickBooks ids, one live
    (`714536-B`, Bill 47950). $7,489.60 of stray QuickBooks entries for one
    invoice. One copy's invoice number is an old document id (22PfZeNdFq6u), so
    no number match can find it.
  - Preferred Plumbing $24,145 (INV-acee8612, walked) was re-entered as `2740`
    ($2,350) and `2740-2` ($21,795), both approved. The walked $24,145 is a
    pure duplicate in QuickBooks.
  - Rendon INV-11d575d0: two walked copies in QuickBooks ($4,973.88, $7,600);
    the live copy is `INV-11d575d0-2`, $4,910.
  - Sunset 716084 and 716088 went to QuickBooks three times each. Six more
    Sunset invoices (717908, 719592, 719595, 719790, 720761, 721231) each have
    three QuickBooks ids: walked, then re-approved, then replaced by a Bill
    Clones copy.
  - Sunset 724560 has two live drafts after a walk: 22PhvBLvDwtX $1,920.36
    (Bunkhouse) and 22PiThMfLHEg `724560-2` $2,064.96 (Main House).
- **So far:** up to $63,993.45 in stray QuickBooks bills and expenses, until
  the bookkeeper confirms which are already gone.
- **Likelihood:** the main paths were fixed on 2026-12-01. What can still walk a
  draft is in Part 2, finding 2.5.
- **Fix:** the bookkeeper works through Appendix B. Code: Part 2, finding 2.5.

### 1.4 The Otis Perkins batch void left 16 bills half-done — $19,375.97 of payment records

- **What happened:** on 2026-07-20 a one-off batch void (`_dobRun`) removed the
  payment records from 20 Otis Perkins Addition bills, all linked to
  QuickBooks. It then failed to void the bills. 16 of them are still approved
  with no payment record: net $16,900.70, including Montello 22PYx9d5krpU
  $16,438.50 and a Sunset credit of −$1,200. JobTread still reads them as paid,
  because the paid amount comes back from QuickBooks, but the payment links are
  gone. We cannot see whether JobTread also removed the bill payments in
  QuickBooks.
- **Also:** two bills were deleted from JobTread in July–September while they
  were in QuickBooks: 22PXieJLXBaA $3.23 (QuickBooks 39707) and 22PY6GccgNez
  $1,266.16 (QuickBooks purchase:39533). QuickBooks has them; JobTread does not.
- **Where:** `ascent-appscript` `Diagnostics.js:_dobRun` →
  `JobTread.js:_jtVoidDocument` (removes payments first, then fails on the
  status change, and never puts the payments back). It logged to the execution
  log only.
- **Proof:** live (`documentPaymentDeleted` events by `JT_ASCENT`, 2026-07-20
  20:42–20:47; documents read today).
- **Likelihood:** the tool is locked by its confirm switch. The same
  "payments first, then fail" order lives on in `_jtVoidDocument`.
- **Fix:** the bookkeeper checks those 16 bills' payments in QuickBooks. Code:
  Part 2, finding 2.5.

### 1.5 Bill Clones: 86 Sunset Expenses voided in JobTread while in QuickBooks — $16,868.06

- **What happened:** on 2026-11-16 Bill Clones re-filed a month of Sunset
  Expenses as Bills. Each Bill copy went to QuickBooks, and each original
  Expense (already in QuickBooks) was voided in JobTread. The owner chose to
  delete the original Expenses in QuickBooks by hand. If any was missed,
  QuickBooks counts that Sunset cost twice. The void also removed one
  QuickBooks-linked payment (676752, Shop, $32.68).
- **Where:** `/api/bill-clone` steps `approve` and `void`; it skips the
  QuickBooks lock on purpose.
- **Proof:** live: 86 originals with `purchase:` ids voided 11-16 20:59–21:37;
  88 Bill copies pushed.
- **So far:** up to $16,868.06 doubled, until the bookkeeper confirms.
- **Fix:** the bookkeeper confirms the 86 Expenses are gone. Code: Part 2,
  finding 2.10.

### 1.6 The $8 test bill (NEGTAX) — how it reached QuickBooks

- 22PivEMUzu5S, vendor bill #255 on the Office job, under the **Sunset**
  account, `[NEGTAX-TEST]`, invoice number `NEGTAX-44e85b`, dated 2099-01-31.
- Created on 2026-11-28 by `Diagnostics.js:probeNegativeSalesTaxLine` (run by
  hand in Apps Script) as an ordinary draft with "don't push" off: a $10 line
  and a −$1 tax line, then the tax line set to −$2 ($8).
- Its clean-up called `_jtVoidDocument`, which walked it draft → pending (sent
  to QuickBooks as Bill **48615**) → denied. The whole thing took about one
  second.
- Two older probes clean up the same way and could do the same:
  `diagnoseNonRecTaxName` (NRTNAME-, $109.50, dated 2099-06-30) and
  `diagnoseJtUpdateBillDates` (REDATE-, $1, dated 2099-01-31). Neither left a
  document today. NEGTAX is the only document dated 2099 or later.

### 1.7 Smaller things seen

- A non-draft bill with no lines: State Farm 22Phccgx9Psy, Shop, pending, $0,
  not in QuickBooks.
- Three Sunset drafts with no lines: 22PYg5hPtBx9 (680630, Office),
  22PZbVx7gMW3 (683146, Electrical), 22PhSspSv2De (722567, Bunkhouse).
- The Shop buyback that once had 0 lines (`BUYBACK-22PgDHAXaSwh`) was later
  pushed (purchase:47586) and voided by Bill Clones.

### What is clean

- No document of any type sits in draft with a QuickBooks id.
- Nothing marked "don't push" has a QuickBooks id.
- No code has ever rolled a client invoice back from pending to draft, or
  walked one to void.
- No draft has a payment applied (so the "delete refuses a paid draft, then
  voids it" route has nothing to catch today).
- The new admin Delete has not run in production yet: neither app has deleted a
  document since 2026-09-02.
- No vendor bill has more than 99 lines, so the 100-line read limits have not
  bitten a bill yet. Twelve client invoices have 104–225 lines.

---

## Part 2 — Possible by reading the code (ranked by money at stake)

### 2.1 One tap sends a "don't push" document to QuickBooks — $5.4 million at stake

- **What can happen:** 22 approved vendor bills ($2,719,028.59: Keillor
  $941,065.92 in six bills, Keillor Witt $902,866.66, the three historical-cost
  bills $833,597.82, and others) and 19 sent client invoices (17 approved,
  $2,676,259.04; 2 pending, $63,651.94) are marked "don't push". The bill
  page's and the Tracking Sheet's Push to QuickBooks switch turns that off with
  no status check. The QuickBooks lock does not stop it, because these have no
  QuickBooks id yet. JobTread then most likely sends the document at once.
  The "Reached QuickBooks" check tells the office to "un-tick it on the bill
  unless it is excluded on purpose".
- **Where:** `/api/bill-fields` (`setBillFields`), `src/lib/invoiceReview/checks/qboPush.ts`.
  On the Apps Script side, `syncExpenditureUpdateToJobTread` also re-sends
  "don't push" from the sheet on every update.
- **Proof:** code path only. The documents are real (live counts above).
- **Likelihood:** low per document. The impact is large.
- **Fix:** refuse turning "don't push" off on a document that is not a draft,
  unless an admin confirms in a dialog that names the amount. Have the check
  skip historical-cost and opening-balance documents. **Stop and ask** (JobTread
  write path).
- **Done 2026-12-02** (companion `782464e`). The server refuses office and
  lead, and asks an admin to confirm; the confirm carries the amount back and
  is refused if it changed. Note: the bill page's switch has been hidden since
  2026-07-18 and the Tracking Sheet only shows the setting, so today no screen
  sends this write; the dialog is ready on the bill page if the switch returns.
  `syncExpenditureUpdateToJobTread` no longer re-sends "don't push" past draft
  (appscript `b3bc080`).

### 2.2 Apps Script can overwrite a bill that is already in QuickBooks

- **What can happen:** when a push finds a bill on the same vendor with the
  same invoice number that is not void, it "adopts" it and rewrites it from the
  sheet, whatever its status. That includes an approved bill in QuickBooks. The
  rewrite changes the lines, pins the tax field to 0, re-dates the bill
  (`JT_UPDATE_REDATES_BILLS` is on), sets "don't push" from the sheet, and can
  adopt a bill sitting on another job. Ways in: a vendor re-sends a revised
  invoice, the same email is captured twice, or an LSWDD statement is
  resubmitted.
- **Where:** `ascent-appscript` `JobTread.js:pushExpenditureToJobTread`
  (adoption) → `syncExpenditureUpdateToJobTread` (header and line rewrite, no
  status or `qboId` check). Also `Diagnostics.js:repairBillIssueDatesForMonth`
  (dry run by default).
- **Proof:** code path only.
- **At stake:** any approved bill, including its month in QuickBooks.
- **Likelihood:** medium.
- **Fix:** adopt drafts only; send a non-draft match to review. Refuse the
  update path when `qboId` is set. **Stop and ask** (`JobTread.js` write path).
- **Done 2026-12-02** (appscript `b3bc080`). A non-draft or QuickBooks match is
  flagged Push Failed with the reason and is not linked or overwritten. The
  update path is refused (Update Failed) for any bill past draft or with a
  QuickBooks id. Because the check runs inside the script lock, it also closes
  the move race in 2.7 (a bill approved after the app's draft check).

### 2.3 A failed "Create draft invoice" sends the client invoice to QuickBooks

- **What can happen:** "Create draft invoice" on Tracking Sheets builds the
  month's client invoice. If JobTread drops a bill or time reference, the code
  "voids" the new draft by walking it draft → pending → denied. That is the
  same mistake as the bill void, on a client invoice: it lands in QuickBooks as
  money the client owes. If the second step fails, it stays pending and open.
  Nothing is journalled, not even the create.
- **Where:** `src/lib/jobtread/invoiceDraft.ts:sendInvoiceDraft`, route
  `/api/invoice-draft`.
- **Proof:** code path only. It has not fired yet.
- **At stake:** one month's invoice per job, $20,000–$100,000 each.
- **Likelihood:** low to medium.
- **Fix:** delete the new draft (it never reached QuickBooks), or set "don't
  push" on it before any status change (proven to work). Journal the create and
  the clean-up. **Stop and ask** (JobTread write path).
- **Done 2026-12-02** (companion `574506a`). The app may not delete a document
  (the one delete is appscript `_jtDeleteDocument`), so the draft is set "don't
  push", read back, and left as a draft with a message to delete it in
  JobTread. Setting "don't push" on an existing client invoice uses the same
  write as on a bill but has not been probed on an invoice; if it fails, the
  draft is still left untouched and the office is told.

### 2.4 Apps Script resends JobTread writes after a timeout

- **What can happen:** Apps Script's one JobTread connection retries every
  request up to three times on a 429/502/503 or any network error, timeouts
  included. It does not tell reads from writes. A write that reached JobTread
  but lost its answer is sent again:
  - a repeated new line doubles that line on the bill;
  - a repeated payment removal fails, and the void stops after the payment is
    already gone;
  - a repeated status change can run twice.
  The app's own connection (`src/lib/jobtread/core.ts`) never retries a write.
- **Where:** `ascent-appscript` `JobTread.js:_jtFetch`.
- **Proof:** code path only.
- **Likelihood:** low per call, real across the hourly volume.
- **Fix:** detect writes (as `src/lib/paveGateway.ts:findMutations` does) and
  never retry one; retry reads only. **Stop and ask** (`JobTread.js`).
- **Done 2026-12-02** (appscript `b3bc080`). `_jtMutationNames` uses the same
  verb list; `_jtFetchAll` never resends a write either.

### 2.5 The void itself still walks drafts, and can leave a pushed bill half-done

- **What can happen:**
  - `_jtVoidDocument` still walks any draft through "pending". Callers that do
    not check for a draft: Apps Script `voidBill` (it relies on the app's route
    to refuse drafts), the move fallback when a delete is refused (a draft
    with a QuickBooks id or a payment), `removeExpenditureFromJobTread`,
    `_dobRun`, the three 2099 probes, and the Bill Clones void of a draft that
    already has a QuickBooks id.
  - If draft → pending works and pending → denied fails, it sets the bill
    **back to draft after it went to QuickBooks**, then tries draft → approved
    → denied, a second push.
  - It removes every payment first, QuickBooks-linked ones included, and never
    puts them back when the status change fails. That is what happened on Otis
    Perkins (1.4).
  - The Audit Log line counts payments removed but never says how many were
    linked to QuickBooks.
- **Where:** `ascent-appscript` `JobTread.js:_jtVoidDocument`,
  `_jtRetireDocument`, `removeExpenditureFromJobTread`; `WebApp.js:_companionVoidBill`.
- **Proof:** the walk and the payment problem are confirmed (1.3, 1.4). The
  rollback to draft is code path only (no draft carries a QuickBooks id today).
- **Likelihood:** low now that the app's buttons delete drafts, but every new
  caller inherits it.
- **Fix:** make `_jtVoidDocument` refuse a draft unless "don't push" is on,
  answering "delete it instead". Never roll back once a bill has left draft.
  Drop the "via approved" route. Check the status change is possible before
  removing payments. Write QuickBooks-linked payments to the Audit Log.
  **Stop and ask** (`JobTread.js`).
- **Done 2026-12-02** (appscript `b3bc080`). A finished bill now goes straight
  to denied (the "via pending" stepping stone is gone too). JobTread has no
  dry run of a status change, so "possible" is a pre-flight on the known rules;
  if the status change still fails after payments came off, the Audit Log lists
  each payment to re-apply. The three 2099 probes now leave their test draft in
  place instead of walking it (their clean-up is Batch 2, 2.15).

### 2.6 Re-coding a bill that is already in QuickBooks

- **What can happen:** the QuickBooks lock lets a pure re-code through, on the
  owner's 2026-09-11 rule that "QuickBooks holds the amount, not the code".
  But JobTread maps each cost code to its own QuickBooks item (live: 06 10 00 →
  365, 26 20 00 → 416, 88 80 00 → 475; 22 00 00 has none). If JobTread
  re-sends an edited bill, a re-code changes the QuickBooks item, and so the
  expense account, after the books are reconciled, with nothing on screen.
  The save also writes every coded line on the bill, not just the changed one.
  Leads can do this.
- **Where:** `/api/code` (`isRecodeOnly` skip), `src/lib/billLineMath.ts`
  (`wholeBillChanges`).
- **Proof:** code path only. JobTread's data cannot show whether it re-sends an
  edited bill; it needs one look in QuickBooks (Part 4, item 7).
- **Likelihood:** medium. It is a daily action.
- **Fix:** send only the lines that changed. Run the one QuickBooks check; if
  QuickBooks changes, re-arm the lock for bills with a QuickBooks id. **Stop and
  ask** (lock policy).
- **Changed lines only: done 2026-12-02** (companion `eefb35a`). Re-arming the
  lock waits on the bookkeeper's check (Part 4, item 7).

### 2.7 Moves and vendor changes delete first and recreate from the sheet

- **What can happen:**
  - The old draft is deleted, then the new one is created. A timeout or error
    in between leaves the bill gone from JobTread until someone re-pushes.
  - The draft check runs before the script lock. A bill approved in that gap
    is voided as approved and recreated as a new draft: a QuickBooks duplicate
    once someone approves it again.
  - The new bill is built from the sheet, which the mirror refreshes hourly. A
    move within the hour after a coding or line edit brings back the old lines.
- **Where:** `ascent-appscript` `JobTread.js:syncExpenditureUpdateToJobTread`
  (move branch), `WebApp.js:_companionReassignJob`, `_companionChangeVendor`;
  app routes `/api/reassign-job`, `/api/change-vendor` (no journal).
- **Proof:** code path only.
- **Likelihood:** low to medium.
- **Fix:** create and verify the new bill first, then delete the old one. Re-read
  the status inside the lock. Copy the bill's current lines from JobTread
  before recreating. **Stop and ask** (`JobTread.js`, WebApp).
- **Partly done 2026-12-02** (appscript `1300c37`): the status re-read inside
  the lock, and the live lines (a one-bill JobTread-to-sheet refresh before the
  recreate).
- **Create-first: not done, by decision (owner, 2026-12-02).** JobTread refuses a
  second live bill with the same vendor and invoice number, so a move on the
  same vendor would need a temporary number, then the delete, then a rename — a
  sequence never probed live, with its own failure (a bill left under the
  temporary number, the sheet losing track of it). Moves and vendor changes
  keep delete-first. The trade-off: a move only ever touches a DRAFT that has
  never reached QuickBooks, so there is no QuickBooks risk; if the recreate
  fails, the bill is missing from JobTread until it is re-pushed, and the sheet
  row (with lines just copied from JobTread) holds everything needed to do that.
  The same decision covers the historical-cost import (2.12): its bill is a
  "don't push" draft, and a failed create leaves the job's historical cost at $0
  until the import is run again.

### 2.8 The two repos disagree on what a voided bill means for duplicates

- **What can happen:** the app's look-up by invoice number counts a voided bill
  as "already captured". Apps Script skips voided bills. So after a void, Apps
  Script's email scans, the uncaptured push and Needs project can capture the
  same vendor invoice again. The voided copy is still in QuickBooks, and the new
  one goes there on approval. A deleted bill leaves no trace for either side,
  which is right for a draft that never reached QuickBooks.
  Suffix problems:
  - the clone, credit, buyback and split suffixes (`-B`, `-CR`, `-BB`, `-N`) cut
    the base number to fit 32 characters, so long numbers can collide;
  - a real vendor invoice number ending in `-B` is treated as a Bill Clones copy;
  - the Sunset statement match does not know `-B` or `-2`, so clones look
    unmatched;
  - Apps Script trims only `INV-` numbers to 32 characters.
- **Where:** app `src/lib/jobtread/billIngestion.ts:findBillByExternalId`,
  `findExistingExternalIds`; Apps Script `JobTread.js:findExistingBillByExternalId`,
  `_jtBillExternalId`; `SunsetPayments.js` statement match; `src/lib/billClone.ts`.
- **Proof:** the double entries in 1.3 (Rendon, Preferred Plumbing) are this
  pattern. The suffix cases are code path only.
- **Fix:** one rule in both repos: a voided bill **with** a QuickBooks id blocks
  a re-capture and goes to review; one without does not. Teach the statement
  match `-B` and `-N`. **Stop and ask** (`JobTread.js`).
- **Done 2026-12-02** (companion `3298296`, appscript `cb72288`). `duplicateBlocks`
  / `_jtDuplicateBlocks`; a live copy is preferred over a voided one. Still
  open: a real vendor invoice number that ends in `-B` is read as a clone.

### 2.9 The journal records the JobTread intent, never the QuickBooks effect

- **What can happen:** no journal line ever says "sent to QuickBooks". Approve,
  "don't push" changes and voids record the field only. These money routes
  write no journal at all: Move to another job, Change vendor, Shop buyback,
  Create draft invoice, change orders, the Amazon import, the uncaptured push,
  Log invoice from email, and Needs project. Apps Script's probes and batch
  tools write only to the execution log.
- **Where:** `src/lib/billJournal.ts` and the routes above.
- **Proof:** confirmed: the 2026-12-01 incident showed only "bill.void →
  denied".
- **Fix:** after every status, "don't push" or void write, read the
  document's QuickBooks id back and journal "QuickBooks: sent / not sent".
  Add journals to the routes that have none. Not a "Stop and ask" change.
- **Done 2026-12-02** (companion `63f18ba`). The id is read straight after the
  write, so a push JobTread makes a moment later reads "not sent (as of the
  change)". Apps Script's own probes and batch tools still log to the
  execution log only.

### 2.10 Bill Clones gaps

- **What can happen:**
  - The void step deletes a draft original only when it has no QuickBooks id.
    A draft that has one is still walked.
  - The pairing trusts the `-B` suffix, so a real vendor invoice ending in
    `-B` can be paired, and its "original" voided.
  - Nothing lists which original Expenses the bookkeeper still has to delete
    in QuickBooks.
- **Where:** `/api/bill-clone` (`void`), `src/lib/billClone.ts` (`planClones`,
  `isCloneExternalId`).
- **Proof:** the double-entry window is confirmed (1.5). The rest is code path
  only.
- **Fix:** send a draft with a QuickBooks id to review. Refuse the void unless
  the copy matches the original. Add a "delete these in QuickBooks" list with
  QuickBooks ids. **Stop and ask**.
- **Done 2026-12-02** (companion `39295f6`). The app cannot see a QuickBooks
  delete, so the list keeps a row until the original is gone from JobTread's
  view of the month; the bookkeeper ticks them off in QuickBooks.

### 2.11 Writes the preview's "writes off" switch does not stop

- **What can happen:** the preview build turns JobTread writes off, but these
  routes write through Apps Script without checking the switch: Move to another
  job, Change vendor, uncaptured push, Log invoice from email, Needs project,
  historical cost (it does a dry run only if asked), Actions (email scans that
  create bills), and the full sync kick. A tap on the phone preview changes
  live JobTread.
- **Where:** `/api/reassign-job`, `/api/change-vendor`, `/api/uncaptured`,
  `/api/email`, `/api/needs-project`, `/api/historical-cost`, `/api/actions`,
  `/api/jt-sync`.
- **Proof:** code path only.
- **Fix:** add the writes switch to each route. **Stop and ask** (write paths).
- **Done 2026-12-02** (companion `fe204a6`). Gated: the JobTread-writing
  actions of each route (Gmail-label and sheet-only actions still run).
  Historical cost runs as a dry run when writes are off.

### 2.12 Multi-step writes a timeout can leave half done

- **Split bill** (`src/lib/splitBill.ts`): makes an empty bill, adds lines,
  then deletes the originals. Cut off, the cost counts twice or the new bill is
  empty. A retry makes another `-N` bill. Journalled only on success.
- **Shop buyback** (`sunsetStatements.ts:buybackLine`): may create an empty
  Shop bill. It reuses a `-BB` Shop bill **in any status**, so it can add a line
  to an approved Shop bill in QuickBooks, or to a voided one where the cost
  vanishes. Only the source bill is locked. No journal.
- **Combine lines** (`homeJobBoard.ts:combineLines`): failed deletes are
  swallowed, so the bill keeps the sum plus the leftover lines.
- **Historical cost** (`HistoricalCostImport.js:upsertHistoricalCostBill`):
  voids the old draft, then creates the new one. A failed create leaves the
  job's historical cost at $0. "Don't push" keeps QuickBooks out of it.
- **Apps Script line rewrite** (`syncExpenditureUpdateToJobTread`): header
  first, then line adds, then deletes. Cut off, new and old lines sit side by
  side.
- **Admin Delete** (`src/lib/deleteBill.ts`): the app waits 100 s. Apps Script
  waits for the sync lock, so a delete can land after the app has recorded an
  error. The bill is then gone while the history says "error". No money moves.
- **Fix:** create with all lines in one call, journal before deleting, lock the
  buyback target, report failed deletes. Write paths, so **Stop and ask**.
- **Buyback target lock done 2026-12-02** (companion `b0a0ae7`): the line lands
  only on a draft Shop bill with no QuickBooks id; anything else refuses before
  a write. The rest of 2.12 is Batch 2.

### 2.13 Read limits feeding a write

- Bill tax (`codingQueue.ts:setBillTax`) reads 100 lines. On a longer bill it
  misses the tax line and adds a second one: double tax.
- The deletion history copy (`getBillDetail`) keeps at most 100 lines and 20
  files, with no warning.
- `_jtVoidDocument` reads payments with no page size.
- Apps Script's line-id write-back after a create reads 100 lines.
- No vendor bill has more than 99 lines today, so this is low.
- **Fix:** page every line read (`pageAll`); refuse or mark a cut-off copy.

### 2.14 Dates that put money in the wrong month in QuickBooks

- Apps Script re-dates a bill on every update, approved ones included
  (`JT_UPDATE_REDATES_BILLS`). That moves a bill already in QuickBooks to
  another month there.
- A Sunset bill's date is the day it arrived, not its billing month: a ticket
  that arrives 1–10 December for November work is dated December.
- **Fix:** re-date drafts only (part of 2.2).
- **Done 2026-12-02** (appscript `b3bc080`) for the re-date; the Sunset
  arrival-date point stays open.

### 2.15 Test scripts that write real data

- The three 2099 probes (1.6) create Sunset bills with "don't push" off and
  clean up with the walk.
- `scripts/probe-record-tax.mjs` changes a real bill (default 22PdwYuQV3VB)
  with no dry run and no QuickBooks check.
- `Diagnostics.js:discoverJtUpdateMechanicsRound2` once emptied a real bill's
  lines (22PYqTrBJy6j, Sunset #681226). It is history, but still runnable.
- **Fix:** create with "don't push" on and clean up with a delete, or retire the
  probes. Give the record-tax probe a dry-run default and a QuickBooks check.
  **Stop and ask**.

---

## Part 3 — Answers to the specific questions

**Does setting "don't push" before a status walk stop the QuickBooks push?**
Yes, when it is set before the document leaves draft. Live: three historical
bills approved with it on, and 26 client invoices sent, approved or walked to
void with it on. None has a QuickBooks id. Not yet proven: setting it in the
same moment as the status change, and turning it on for a document already in
QuickBooks (that will not pull it back out).

**Does a re-code on a synced bill change QuickBooks?** Cost codes map to
separate QuickBooks items, so it would if JobTread re-sends the edit. JobTread
cannot show that from here. One look in QuickBooks settles it (Part 4, item 7).

**`/api/bill-clone` skips the QuickBooks lock on void.** By the owner's choice
(2026-11-16). Voiding an approved original does not walk it, so it sends
nothing new, but it leaves both copies in QuickBooks until the bookkeeper
deletes the original (1.5). A draft original with a QuickBooks id would still
be walked (2.10).

**Do the old void and recreate paths still send drafts through the walk?**

| Path | Today |
|---|---|
| `/api/bill-void` | Refuses a draft and anything in QuickBooks. Safe. |
| `/api/reassign-job`, `/api/change-vendor` | Draft only; the old draft is deleted, not voided. A draft with a QuickBooks id or a payment would fall back to the walk (none exist today). Race and recreate gaps in 2.7. |
| `removeExpenditureFromJobTread` | No caller in code; run by hand. Walks any draft. |
| `syncExpenditureUpdateToJobTread` move branch | Deletes or voids through `_jtRetireDocument`; same fallback as above. |
| `reassignBillJob`, `fixStaleJobBills` (Diagnostics) | Run by hand, dry run by default; `fixStaleJobBills` has no draft check. |
| `/api/bill-clone` void, reclone | Deletes a draft with no QuickBooks id; walks one that has one (2.10). Reclone deletes. |
| Invoice Status fix ("void duplicate drafts") | Now deletes a draft (admin) and voids a non-draft. A duplicate already in QuickBooks dead-ends with an error. |
| `upsertHistoricalCostBill` | Still walks, but only "don't push" drafts. Safe in practice. |
| `_dobRun`, the 2099 probes | Walk any draft. Run by hand. |
| `/api/invoice-draft` | Walks a client invoice (2.3). |

**Do the two repos agree on voided versus deleted duplicates?** No (2.8).

**Does anything retry a write?** Apps Script does (2.4). The app does not:
`pave()` sends a write once, and Apps Script calls are retried only for reads.

**Does the journal or Audit Log record the QuickBooks effect?** No (2.9).

**Today's new code (2026-12-01), re-checked:**

- `src/lib/paveGateway.ts`: unchanged since 2026-11-29. Its write test still
  covers every write in JobTread's current schema (checked against the live
  list, including `closeNegativePayable`, `submitWebForm` and
  `rerunWorkflowRun`). `deleteDocument` is still refused there for every role.
  The app has no direct `deleteDocument` (the office documents route deletes
  the app's own company files). One stale comment says bills are "voided, never
  deleted".
- `src/lib/deleteBill.ts`, `/api/delete-bill`: admin by role, writes switch,
  QuickBooks lock, full copy saved first, never retried, gone-check after. Gaps:
  the copy is cut at 100 lines / 20 files and stores no QuickBooks id; the
  late-delete timing in 2.12.
- `/api/bill-deletions`: marks only; changes nothing in JobTread. Its message
  "JobTread then voids it on its own" is confirmed by live data.
- Bill Clones: the reclone and draft-original deletes are right. The draft with
  a QuickBooks id is the one gap (2.10).
- Apps Script `_jtDeleteDocument`: refuses a QuickBooks id, a payment, or a
  non-draft without "don't push", and checks the bill is gone. Not re-probed
  live; it has not run in production yet.
- Apps Script `_jtRetireDocument`: falls back to the walk when the delete is
  refused for a draft (2.5).

---

## Part 4 — What the bookkeeper should check in QuickBooks

1. **The 47 walked bills** (Appendix B): is each QuickBooks id still there? A
   copy whose bill was deleted or moved is a stray; remove it unless a vendor
   payment is applied to it.
2. **The 9 voided client invoices** (1.1): void them in QuickBooks, after
   checking the replacements sent the same week. The $20,000 retainer
   (QuickBooks 46101) was already paid in QuickBooks.
3. **The 86 Bill Clones originals** (1.5): Sunset Expenses with `purchase:` ids
   voided in JobTread on 2026-11-16. Each should be deleted in QuickBooks, with
   its Bill copy live. The app can list them on request.
4. **The 16 Otis Perkins bills** (1.4): are their bill payments still applied
   in QuickBooks?
5. **Two bills deleted from JobTread while in QuickBooks** (1.4): QuickBooks
   39707 ($3.23) and purchase:39533 ($1,266.16).
6. **The $8 test bill**, QuickBooks Bill 48615, dated 2099-01-31, Sunset.
7. **One re-code test** (2.6): pick an approved bill whose line was re-coded
   after approval and compare its QuickBooks item with JobTread's cost code.

---

## Part 5 — Recommended order of fixes

| # | Fix | Finding | Stop and ask |
|---|---|---|---|
| 1 | Bookkeeper clean-up from Part 4 | 1.1–1.6 | No code |
| 2 | "Create draft invoice": delete, never walk | 2.3 | Yes |
| 3 | Block turning "don't push" off on a non-draft without an admin confirm | 2.1 | Yes |
| 4 | `_jtVoidDocument`: refuse drafts, no rollback after leaving draft, payments last | 2.5 | Yes |
| 5 | Apps Script: never retry a write | 2.4 | Yes |
| 6 | Apps Script: adopt and update drafts only | 2.2, 2.14 | Yes |
| 7 | Journal "sent to QuickBooks" and add the missing journals | 2.9 | No |
| 8 | Approve labelled "Approve and send to QuickBooks"; "don't push" default for bank-feed vendors; retire Sunset statement bills | 1.2 | Yes |
| 9 | One duplicate rule in both repos | 2.8 | Yes |
| 10 | Moves: create first, delete second; check status inside the lock | 2.7 | Yes |
| 11 | Writes switch on the Apps Script routes | 2.11 | Yes |
| 12 | Re-code: changed lines only, then decide on the lock | 2.6 | Yes |
| 13 | Bill Clones gaps | 2.10 | Yes |
| 14 | Half-done steps, read limits, probes | 2.12, 2.13, 2.15 | Yes |

---

## Appendix A — Every money write (both repos)

Abbreviations: **WE** = the app's JobTread writes switch; **lock** = the
QuickBooks lock (`src/lib/qboLock.ts`).

### The app (`ascent-companion`)

| Where | What it writes | Who | Guards | Journal |
|---|---|---|---|---|
| `/api/code` → `updateLine` | line cost code (any status); name/qty/cost on a draft | recode view (leads: code only) | WE; lock skipped for a pure re-code | `line.update` |
| `/api/bill-status` → `setBillStatus` | status draft/pending/approved (approve = send) | office, admin | WE, lock | `bill.status.set` |
| `/api/bill-fields` → `setBillFields` | Bill/Expense, "don't push", paid-from account | office, admin | WE, lock | `bill.fields.set` |
| `/api/bill-tax` → `setBillTax` | the 88 80 00 tax line | office, admin | WE, lock | yes |
| `/api/bill-issuedate`, `bill-duedate`, `bill-number` | dates, invoice number | office, admin | WE, lock | yes |
| `/api/add-line`, `/api/delete-line`, `/api/combine-lines` | lines | office, admin | WE, lock | yes |
| `/api/split-bill` → `splitBill` | new bill, lines, deletes | office, admin | WE, lock, draft only | on success only |
| `/api/buyback` → `buybackLine` | Shop bill + line, source line delete | office, admin | WE, lock on source only | none |
| `/api/add-bill`, `/api/add-estimate` | new draft bill / bid request; replace lines | office, admin | WE, invoice-number check | yes |
| `/api/amazon-import` | new bills | office | WE, invoice-number check | none |
| `/api/sunset-statement-bills` | statement Bill on the Office job | office, admin | WE, STMT check | `bill.create` |
| `/api/sunset-expense` | Bill/Expense, `-CR` credit, line delete | office, admin | WE, QuickBooks check inline | yes |
| `/api/bill-clone` | copy, Bill type, approve (send), void or delete | office; void/reclone admin | WE; no lock on void | yes |
| `/api/bill-void` | Apps Script `voidBill` | admin | WE, lock, refuses draft | `bill.void` |
| `/api/delete-bill` → `deleteBillKeepingHistory` | Apps Script `deleteBill` | admin | WE, lock, copy first | `bill.delete` |
| `/api/reassign-job`, `/api/change-vendor` | Apps Script move / vendor change | office, admin | lock only (no WE) | none |
| `/api/invoice-draft` → `sendInvoiceDraft` | new client invoice; walk on failure | office, admin | WE | none |
| `/api/deposits/apply` → `writeDepositDraw` | deposit line on a draft invoice | office, admin | WE, lock, undo on mismatch | yes |
| `/api/deposit-tracker/record` → `recordInvoicePayments` | client payments | admin | WE, safe to press twice | yes |
| `/api/change-orders` → `createChangeOrder` | draft change order | change-orders view | WE | none |
| `/api/schedule/links` → `setDocumentTask` | a draft's task link | schedule-links view | WE | yes |
| `/api/uncaptured`, `/api/email`, `/api/needs-project` | Apps Script bill pushes | office, admin, views | no WE | none |
| `/api/historical-cost` | Apps Script historical bill | admin | no WE (dry run if asked) | Audit Log |
| `/api/actions` | Apps Script email scans that create drafts | actions view | no WE | Audit Log |
| `/api/lswdd` | Apps Script LSWDD bills | lswdd view | dry run when WE is off | Audit Log |
| `scripts/probe-invoice-create.mjs`, `probe-deposit-line.mjs` | probe invoices, walked with "don't push" on | by hand | dry run by default | none |
| `scripts/probe-record-tax.mjs` | tax fields on a real bill | by hand | none | none |

The app's only scheduled jobs (`/api/digest/run`, `/api/google-chat/sync`) write
no money.

### Apps Script (`ascent-appscript`)

| Where | What it writes | Who | Guards | Log |
|---|---|---|---|---|
| `JobTread.js:pushExpenditureToJobTread` | new draft bill with all lines | email scans, Log invoice, uncaptured, Needs project, LSWDD, Sunset `-CR` | invoice-number check (fails closed) | Audit Log |
| `JobTread.js:syncExpenditureUpdateToJobTread` | header, dates, "don't push", tax field, line diff; moves | adoption, re-push, moves, Diagnostics | **no status or QuickBooks check** | Audit Log |
| `JobTread.js:_jtVoidDocument` | payment removals, status walk | see Part 3 table | reads back "denied" | none itself |
| `JobTread.js:_jtDeleteDocument` | delete | `deleteBill`, `_jtRetireDocument` | refuses QuickBooks id, payment, non-draft | none itself |
| `JobTread.js:_jtRetireDocument` | delete, else void | moves | as above | caller |
| `JobTread.js:removeExpenditureFromJobTread` | void | by hand | none | Audit Log |
| `WebApp.js:_companionVoidBill` / `_companionDeleteBill` | void / delete | the app | confirm, lock | Audit Log |
| `WebApp.js:_companionReassignJob` / `_companionChangeVendor` | retire + recreate | the app | draft check (before the lock) | Audit Log |
| `HistoricalCostImport.js:upsertHistoricalCostBill` | void + create, "don't push" | the app (admin) | draft only, dry run option | Audit Log |
| `SunsetPayments.js:pushUnpushedSunsetBills` | pushes | by hand | 25 per run | execution log |
| `Diagnostics.js:_dobRun`, `voidProbeOneBill` | voids, payment removals | by hand | confirm flag | execution log |
| `Diagnostics.js:fixStaleJobBills`, `reassignBillJob`, `repairBillIssueDatesForMonth` | moves, re-dates | by hand | dry run by default | execution log |
| `Diagnostics.js:diagnoseNonRecTaxName`, `diagnoseJtUpdateBillDates`, `probeNegativeSalesTaxLine` | test bills, then the walk | by hand | none | execution log |
| `Diagnostics.js:discoverJtUpdateMechanicsRound2`, `verifyR5Hypothesis`, `discoverTaxFieldMechanics`, cost-item probes | test and real-bill edits | by hand | none | execution log |

Apps Script writes no client invoices and no payments; its only payment write is
the removal inside the void. The hourly mirror only reads JobTread, apart from
renaming bill attachments.

## Appendix B — The 47 walked bills (draft → pending → denied, sent to QuickBooks)

Cost in dollars. "Walked" is the date of the walk. Sorted newest first.

| JobTread doc | Vendor | Job | Cost | Walked | Invoice # (externalId) | QuickBooks id |
|---|---|---|---:|---|---|---|
| 22PhmvwFUt2E | Sunset Builders Supply | Bunkhouse | 82.50 | 2026-12-01 | 723837 | purchase:48733 |
| 22PiGdUmFV3T | Sunset Builders Supply | Bunkhouse | 44.28 | 2026-12-01 | 725747 | purchase:48731 |
| 22PiKhsCbKBa | Sunset Builders Supply | Bunkhouse | 1772.52 | 2026-12-01 | 725955 | 48727 |
| 22PifBiD7EgK | Sunset Builders Supply | Bunkhouse | 76.86 | 2026-12-01 | 727241 | 48725 |
| 22Phs6zTwRvF | Sunset Builders Supply | Beach Shack - PreCon | 283.31 | 2026-11-30 | 724221 | purchase:48619 |
| 22PivEMUzu5S | Sunset Builders Supply | Office | 8.00 | 2026-11-28 | NEGTAX-44e85b | 48615 |
| 22PiGNk4bAxN | Sunset Builders Supply | Bunkhouse | 2064.96 | 2026-11-21 | 724560-2 | purchase:48563 |
| 22Peh2FJKD2s | Amazon | Shop | 57.52 | 2026-11-19 | AMZ-114-5925697-5821068 | 48545 |
| 22PiDaiPtAX9 | Sunset Builders Supply | Studio | 75.85 | 2026-11-18 | (none) | 48537 |
| 22PiDaizjaD9 | Sunset Builders Supply | Studio | 5.71 | 2026-11-18 | (none) | 48535 |
| 22Phn5c6PMhb | Sunset Builders Supply | Bunkhouse | 15.12 | 2026-11-17 | 723850 | purchase:48438 |
| 22PiCvxKynU7 | North Star Drywall | Pole Barn | 0.00 | 2026-11-16 | INV-0a0761b1 | 47851 |
| 22PhyXh5ZdpS | Naturally Sustained | Bunkhouse | 175.27 | 2026-11-12 | INV-aa7830b0 | 47125 |
| 22PhyXiwyPiQ | Naturally Sustained | Bunkhouse | 175.27 | 2026-11-12 | INV-f3382bc2 | 47121 |
| 22PhyXk54aqV | Naturally Sustained | Bunkhouse | 175.27 | 2026-11-12 | INV-0eb4443a | 47117 |
| 22PgnnCgBeuA | OPALCO | Office | 233.01 | 2026-11-10 | INV-64408fe9 | 46969 |
| 22PhWe3UBAdy | San Juan Sanitation | Otis Perkins Addition | 191.70 | 2026-11-10 | INV-207935c0 | 46967 |
| 22PhSSYmgi6p | Rendon Home Services | Pole Barn | 7600.00 | 2026-11-06 | INV-11d575d0 | 46922 |
| 22PdMN6mHwre | Starr Sanitation Services | Pottery Barn | 270.00 | 2026-11-06 | INV-ea3e0588 | 46908 |
| 22Pfv2qF8Nwm | Sunset Builders Supply | Pottery Barn | 5.71 | 2026-11-06 | 716088 | purchase:46906 |
| 22Pfv2wisqZM | Sunset Builders Supply | Pottery Barn | 75.85 | 2026-11-06 | 716084 | purchase:46899 |
| 22PgKxzjurMF | Sunset Builders Supply | Bunkhouse | 139.92 | 2026-11-06 | 717908 | purchase:46892 |
| 22Pgj4szWPni | Sunset Builders Supply | Bunkhouse | 91.81 | 2026-11-06 | 719595 | purchase:46888 |
| 22PgjCWESbgw | Sunset Builders Supply | Bunkhouse | 644.93 | 2026-11-06 | 719592 | purchase:46882 |
| 22Ph3zQrUeex | Sunset Builders Supply | Bunkhouse | 52.93 | 2026-11-06 | 720761 | purchase:46873 |
| 22PhAM8dFcnz | Sunset Builders Supply | Bunkhouse | 336.00 | 2026-11-06 | 721231 | purchase:46871 |
| 22PhTMYx7k7p | Sunset Builders Supply | Bunkhouse | 15.31 | 2026-11-06 | 722713 | purchase:46868 |
| 22PhTA4uFmDC | Sunset Builders Supply | Bunkhouse | 210.24 | 2026-11-06 | 722678 | purchase:46864 |
| 22PhWQpSEKNT | Huck Phillips | Pole Barn | 1092.15 | 2026-11-05 | INV-c602507f | 46861 |
| 22PgjbZxTLcs | Sunset Builders Supply | Otis Perkins Addition | 1872.40 | 2026-11-04 | 22PfZeNdFq6u | purchase:46854 |
| 22PhPUXwrxcN | Rendon Home Services | Main House | 4973.88 | 2026-11-03 | INV-11d575d0 | 46759 |
| 22Pgn5A4MZLL | Sunset Builders Supply | Bunkhouse | 1761.00 | 2026-11-02 | 719790 | purchase:46605 |
| 22PfZe935xBC | Sunset Builders Supply | Main House | 1872.40 | 2026-11-02 | 714536 | purchase:46584 |
| 22PhPLkezEuN | A1 Septic on Lopez LLC | Main House | 250.00 | 2026-11-02 | INV-30f9173a | 46582 |
| 22PgzeNDk4Sk | Preferred Plumbing | Bunkhouse | 24145.00 | 2026-10-27 | INV-acee8612 | 46446 |
| 22PfWgynFayX | Absolute Asbestos | Main House | 6830.50 | 2026-10-26 | INV-119202ac | 46444 |
| 22PfZeNdFq6u | Sunset Builders Supply | Bunkhouse | 1872.40 | 2026-10-22 | INV-407785dd | 46434 |
| 22PgKGtjzESQ | A1 Septic on Lopez LLC | Studio | 220.00 | 2026-10-17 | INV-47f4f576 | 46343 |
| 22PgKW9eapHL | A1 Septic on Lopez LLC | Studio | 220.00 | 2026-10-16 | INV-5a5985b8 | 46168 |
| 22PfPNvwbYAQ | Sunset Builders Supply | Pottery Barn | 69.83 | 2026-10-02 | 713435 | 45340 |
| 22Peh2FHDXMb | Amazon | Pottery Barn | 72.34 | 2026-10-02 | AMZ-111-0204043-8101814 | 45336 |
| 22Pf3fXx3Jq6 | Sunset Builders Supply | Main House | 1588.00 | 2026-10-01 | 712058 | 45085 |
| 22Pf9sqBgXPG | Sunset Builders Supply | Main House | 60.98 | 2026-10-01 | 712372 | 45082 |
| 22PfPmfPwiUR | Sunset Builders Supply | Main House | 1925.74 | 2026-10-01 | 713471 | 45073 |
| 22PfWMuAyLew | A1 Septic on Lopez LLC | Main House | 250.00 | 2026-10-01 | INV-ba708d94 | 45071 |
| 22PevWNk7EwM | Sunset Builders Supply | Otis Perkins Addition | 13.99 | 2026-09-29 | 711701 | 44906 |
| 22PdMn2Ge9Zm | Sunset Builders Supply | Bunkhouse | 22.99 | 2026-09-08 | 704731 | 44284 |

Total: 47 bills, $63,993.45. The 22 Sunset bills walked from 2026-11-02 total $11,507.61.
