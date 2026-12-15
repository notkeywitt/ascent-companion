/**
 * The monthly client-invoice review's contract — the evidence the reviewer is
 * given, and the findings it produces.
 *
 * Pure types + small pure helpers. No DB, Node, or React imports, so the
 * evidence loader (server), the check functions (pure, unit-tested), the API
 * route, and the page can all import this one file.
 *
 * VOCABULARY. "Invoice" here always means a CLIENT invoice — a JobTread
 * `customerInvoice` document billed to a customer. The things it is checked
 * against are vendor BILLS (`vendorBill`) and the backup PDFs filed for them in
 * the Drive invoicing tree. Getting those two words mixed up is the single
 * easiest way to misread this feature.
 */

/** How serious a finding is. `error` = the invoice is probably wrong as it
 *  stands; `warning` = worth a human look; `info` = context, never a problem. */
import type { Deposit } from "@/lib/deposits";
import type { SheetIssueKind } from "./sheetCompare";
import type { SheetEvidence } from "./sheetEvidence";

export type FindingSeverity = "error" | "warning" | "info";

/**
 * What kind of discrepancy was found. A stable string id per check, because it
 * is half of a finding's identity — a ruling recorded against
 * `backup-unmatched` on a given invoice must still suppress the same finding
 * next month, and renaming one silently un-suppresses everything.
 */
export type FindingKind =
  // ── Invoice vs. backup PDFs ──────────────────────────────────────────────
  /** The job has invoices this month but no billing folder in Drive at all. */
  | "backup-folder-missing"
  /** A vendor bill on the invoice has no backup PDF filed for it. */
  | "backup-missing"
  /** A backup PDF is filed but no bill on the invoice matches its amount. */
  | "backup-unmatched"
  /** Two backup PDFs parse to the same vendor and amount — a probable re-file. */
  | "backup-duplicate"
  /** A bill and the PDF backing it disagree on the amount — a coding or tax error. */
  | "backup-amount-mismatch"
  // ── Math & totals ────────────────────────────────────────────────────────
  /** A line's quantity × unit price doesn't equal its extended price. */
  | "math-line"
  /** The invoice's lines don't sum to its pre-tax price. */
  | "math-total"
  /** priceWithTax − price doesn't equal the stated tax. */
  | "math-tax"
  /** priceWithTax − amountPaid doesn't equal the stated balance. */
  | "math-balance"
  /** The invoice's cost basis doesn't match the bills it pulled. */
  | "math-cost-basis"
  // ── Billing period & scope ───────────────────────────────────────────────
  /** The invoice's issue date falls outside the billing month being reviewed. */
  | "period-issue-date"
  /** Finalized bills or time for the month are on no live invoice. */
  | "scope-uninvoiced"
  /** Bills for the month are still in draft, so they can't be invoiced yet. */
  | "scope-drafts"
  /** A finalized bill for the month sits on no client invoice. */
  | "bill-uninvoiced"
  /** A job's whole month of bills was never invoiced at all. */
  | "job-not-invoiced"
  // ── The office mailbox: did every vendor invoice get captured? ────────────
  /** A vendor invoice arrived in the period and no JobTread bill matches it. */
  | "email-bill-missed"
  /** A vendor invoice arrived and a bill for it exists, but at a different
   *  amount — the capture misread the total. */
  | "email-bill-amount-mismatch"
  /** Invoice-looking mail from a sender that matches no JobTread vendor. */
  | "email-unknown-sender"
  /** The same vendor bill is carried by two different live invoices. */
  | "scope-duplicate-bill"
  // ── Margin: cost-plus means the markup IS the revenue ────────────────────
  /** A line reached the client invoice at cost — the markup was dropped. */
  | "markup-missing"
  /** A line is billed for less than it cost. */
  | "billed-below-cost"
  /** A whole invoice billed at cost (a materials invoice, no P&O) beside the
   *  job's marked-up invoice for the month. Info: a decision, not an error. */
  | "invoice-at-cost"
  /** The month's bills and labor do not add up to the cost on all of the
   *  job's invoices for the month plus what is still on no invoice. */
  | "month-invoices-gap"
  // ── Learned from history (norms.ts), not from this month's evidence ───────
  /** A vendor who bills nearly every month has no bill this month at all. */
  | "vendor-silent"
  /** An invoice's markup is off what this customer is normally billed. */
  | "markup-rate-drift"
  // ── A legacy client's Google Tracking Sheet vs JobTread (sheetCompare.ts) ──
  | `sheet-${SheetIssueKind}`
  // ── Labor rates: is the month's labor costed at the rate it should be? ────
  /** A time entry is costed at a rate the person's pay type no longer carries. */
  | "labor-rate-stale"
  /** One person + pay type carries two different rates within the month. */
  | "labor-rate-split"
  /** A time entry's pay type is gone from the person's membership. */
  | "labor-rate-unknown"
  /** One cost code carries more than one labor rate in the month. */
  | "labor-rate-code-spread"
  /** A draft bill looks like a copy of another bill on the same job. */
  | "bill-duplicate-draft"
  // ── Sales tax: recorded for QuickBooks, never billed to the client ────────
  /** A client invoice carries an 88 80 00 sales-tax line. */
  | "invoice-sales-tax-line"
  /** A bill mixes non-taxable lines with taxable ones — a stray isTaxable flag. */
  | "bill-line-not-taxable"
  // ── The books: did the cost reach QuickBooks at all? ──────────────────────
  /** An approved bill is flagged "don't push", so the GL never sees the cost. */
  | "qbo-not-pushed"
  /** A bill was billed to the client but never approved, so it never pushed. */
  | "qbo-never-approved"
  // ── Kevin Berger's points, made checks (2026-10) ─────────────────────────
  /** A bill's lines already include the tax its 88 80 00 line adds again. */
  | "bill-tax-doubled"
  /** Two bills on a job carry the same vendor invoice number. */
  | "bill-duplicate-number"
  /** Two finalized bills on a job are the same vendor and amount, weeks apart. */
  | "bill-duplicate-amount"
  /** One vendor bill or credit booked on two jobs. */
  | "bill-duplicate-cross-job"
  /** Invoice cost on a cost code that no bill or time entry behind it accounts for. */
  | "invoice-line-unsourced"
  /** Bills or time on the invoice carry cost on a code the invoice does not bill. */
  | "invoice-line-short"
  /** A priced invoice line with no cost behind it — typed by hand. */
  | "invoice-line-no-cost"
  /** An invoice line's text names a different cost code than the one it is billed under. */
  | "invoice-line-code-mismatch"
  // ── Deposits (DEPOSITS_PLAN.md, Stage 5) ─────────────────────────────────
  /** The job's deposit draws, drafts included, exceed the deposit. */
  | "deposit-overdrawn"
  /** Deposit drawn on a job with no deposit recorded. */
  | "deposit-unrecorded"
  /** A CD (deposit) line marked taxable. */
  | "deposit-line-taxable"
  /** A line named "Deposit" that is not coded CD. */
  | "deposit-line-uncoded"
  /** A deposit line priced away from its own cost ($0, or marked up). */
  | "deposit-line-priced"
  /** Two live invoices on one job bill the same lines. */
  | "invoice-duplicate"
  /** An invoice's lines are not priced at cost × its own markup. */
  | "invoice-line-off-markup";

/** One thing the review wants a human to look at. */
export interface Finding {
  /**
   * The finding's stable identity, and the key a ruling suppresses it by.
   * Built by `findingKey` — deliberately NOT including the dollar amount, so a
   * ruling survives the invoice being edited, but including the job and the
   * subject (a bill id, a file name) so it doesn't blanket-suppress a whole
   * class of finding across the org.
   */
  key: string;
  kind: FindingKind;
  severity: FindingSeverity;
  /** One scannable line. A name and a number, not a sentence. */
  title: string;
  /** The full explanation, including the arithmetic that failed. */
  detail: string;
  jobId: string;
  jobName: string;
  customerName: string;
  /** The client invoice this is about; "" for job-level findings. */
  invoiceId: string;
  invoiceNumber: string;
  /** Dollars at stake, when the finding has a figure. Drives ordering. */
  amount?: number;
  sourceLink?: string;
  sourceLabel?: string;
  /**
   * The ONE thing on the job's board this finding is about, when there is one.
   * `sourceLink` is a URL for any page; this is the subject itself, so the
   * Tracking Sheets board can open the bill in place or narrow its labor list
   * to the entries named. Absent on invoice-, file- and job-level findings —
   * their `sourceLink` is already the place to go.
   */
  target?: FindingTarget;
  /**
   * The one-click fix the finding's Fix sheet offers (Invoice Status). Owner
   * approved two on 2026-11-18: void a duplicate draft's copies, and move or
   * quarantine a stray backup PDF. Absent on every other kind.
   */
  fix?: FindingFix;
  /** More places the Fix sheet lists beside `sourceLink`: a folder, a bill. */
  docs?: { label: string; href: string }[];
  /** Set when a standing ruling suppresses this finding — see rulings.ts. */
  suppressedBy?: SuppressionNote;
  /**
   * How long this has been showing up, from the review's own memory. Attached
   * AFTER the checks run (see lifecycle.ts) — a check is pure and has no idea
   * what happened last month.
   *
   * Absent when there is no history yet, which is not the same as `isNew`:
   * absent means "we don't know", `isNew` means "we looked and this is the
   * first time". A month reviewed once has no history for anything.
   */
  history?: FindingHistoryNote;
  /**
   * What Claude made of this after investigating it (see investigate.ts).
   * Absent until someone runs the investigation pass for the month.
   *
   * A DISPOSITION IS NOT A RULING. It changes nothing, hides nothing, and does
   * not alter the severity — it only says where to start. Only the office can
   * silence a finding, and only through `suppressedBy`.
   */
  disposition?: FindingDisposition;
}

/**
 * What a finding points at on the job's board.
 *
 *   bill   one vendor bill, by JobTread document id.
 *   labor  time entries, by id — plus the person and/or cost code they share,
 *          which is what the board's labor filter narrows to. Either may be
 *          absent: a cost-code spread names no one person, and unbilled labor
 *          names neither.
 */
export type FindingTarget =
  | { kind: "bill"; billId: string }
  | { kind: "labor"; employee?: string; code?: string; entryIds: string[] };

/**
 * A fix the app can make for a finding.
 *
 *   void-bills   copies of one bill. Each id but the one kept is removed: an
 *                admin deletes a draft copy (/api/delete-bill) and voids an
 *                approved one (/api/bill-void); office and lead mark the copies
 *                for deletion (/api/bill-deletions).
 *   backup-file  a PDF in the billing folder no invoiced bill accounts for.
 *                /api/backup-fix asks Apps Script where it belongs, then moves
 *                or quarantines it.
 */
export type FindingFix =
  | { action: "void-bills"; keepId: string; bills: { id: string; label: string; status: string }[] }
  | { action: "backup-file"; fileId: string };

/** Claude's reading of one finding after chasing it. See investigate.ts. */
export interface FindingDisposition {
  /**
   * "confirmed"     — a real problem; act on it.
   * "probably-fine" — a benign explanation was found, and `why` states it.
   *                   The finding STAYS on the list at full severity.
   * "needs-human"   — could not be settled from the evidence available.
   */
  verdict: "confirmed" | "probably-fine" | "needs-human";
  /** What was checked and what it showed — not a restatement of the finding. */
  why: string;
  /** A concrete next step, when there is one. */
  suggestedAction: string;
  /** Which model produced it, so a change in quality is attributable. */
  model: string;
  at: string;
  /** True when the finding's title or amount moved after this verdict was
   *  written. A stale verdict is shown, but the finding needs a new one. */
  stale?: boolean;
}

/** What a verdict was written against. A finding keeps its key while its
 *  amount moves, so the key alone cannot say the verdict still fits. */
export function findingPrint(f: Pick<Finding, "title" | "amount" | "severity">): string {
  return `${f.severity}|${f.amount ?? ""}|${f.title}`.slice(0, 400);
}

/** What the review remembers about one finding. */
export interface FindingHistoryNote {
  /** ISO time of the earliest run that carried it. */
  firstSeenAt: string;
  /** How many runs have carried it, this one included. */
  runsSeen: number;
  /** True when no previous run had seen it — a genuinely new problem. */
  isNew: boolean;
}

/** Why a finding is not being shown as a problem. */
export interface SuppressionNote {
  /** What the office said when they overruled it. */
  reason: string;
  /** Who recorded the ruling. */
  by: string;
  /** ISO timestamp of the ruling. */
  at: string;
  /** How wide the ruling reaches — see `RulingScope`. */
  scope: RulingScope;
}

/**
 * How wide a standing ruling reaches.
 *
 *   "finding"       this exact finding on this exact subject. The default, and
 *                   the safe one.
 *   "job-kind"      every finding of this kind on this job, forever.
 *   "customer-kind" every finding of this kind on every job for this customer.
 *
 * `customer-kind` exists because some standing arrangements are a property of
 * the CLIENT, not of one job — "this customer's allowance draws never have
 * vendor backup" is true on all four of their jobs and on the fifth they
 * haven't started yet. Recording it once, at the level it is actually true at,
 * beats re-ruling it every time a job is opened.
 *
 * There is deliberately no vendor scope yet: a `Finding` carries no structured
 * vendor, only a name inside its title, and matching on that would silence by
 * string coincidence. It needs a `vendorName` on the finding first.
 */
export type RulingScope = "finding" | "job-kind" | "customer-kind";

// ---------------------------------------------------------------------------
// EVIDENCE — what the reviewer is shown. Assembled by evidence.ts; every field
// is read from JobTread or Drive, never computed by the reviewer.
// ---------------------------------------------------------------------------

/** One line item on a client invoice. */
export interface InvoiceLine {
  id: string;
  name: string;
  description: string;
  /** CSI cost-code number, when the line is coded. */
  code: string;
  codeName: string;
  /**
   * What the line COST Ascent, as JobTread holds it — the basis the markup is
   * applied to. 0 when the line has no cost recorded, which is normal for a
   * flat-priced line and means every margin check must skip it rather than
   * read it as "billed at zero cost".
   */
  cost: number;
  unitCost: number;
  quantity: number;
  unitPrice: number;
  /** The extended price JobTread holds for the line — READ, never recomputed. */
  price: number;
  isTaxable: boolean;
}

/** A vendor bill, as seen from the invoice review. */
export interface BillRef {
  id: string;
  /** Vendor name where known, else the bill's own label (invoice # / externalId). */
  label: string;
  vendor: string;
  /** Pre-tax cost — the figure a backup PDF's filename total should equal. */
  cost: number;
  /**
   * How many cost-item lines the bill carries, from JobTread's own `count`.
   *
   * Only the backup pairing uses it, and only to size the rounding tolerance:
   * JobTread rounds each line to cents and sums, the Drive filename sums per
   * CSI group and rounds each group, so the two disagree by up to half a cent
   * per rounded sum. See `backupTolerance` in checks/shared.ts.
   *
   * 0 when it could not be read, which must widen nothing.
   */
  lineCount: number;
  /**
   * The bill's sales tax: its 88 80 00 line, plus the legacy `nonRecoverableTax`
   * field on a bill pushed before 2026-09-05.
   *
   * `cost` above includes it either way — as one of the summed cost items now,
   * or spread across the lines under the old model. The Drive backup filename is
   * built from the SHEET's pre-tax amounts, and the sheet has no tax line, so
   * `cost - taxAmount` is the figure that compares against it.
   *
   * 0 when the bill has no tax, which is also the right answer for a bill whose
   * lines were never grossed up — `cost` is then already pre-tax.
   */
  taxAmount: number;
  /**
   * How many of this bill's lines carry `isTaxable: false`, and what they cost.
   *
   * A client invoice built from these items taxes only the taxable ones, so a
   * flag cleared by mistake shrinks the invoice's tax base and nothing else in
   * the review notices — the invoice still foots against the tax JobTread
   * states. See checks/taxableFlag.ts.
   *
   * 0/0 both when the bill is wholly taxable and when the aggregate could not
   * be read, which is the safe direction: the check needs a POSITIVE count to
   * say anything.
   */
  untaxedLineCount: number;
  untaxedCost: number;
  status: string;
  /**
   * Non-denied client invoice ids this bill sits on, DRAFT INCLUDED. (This
   * doc comment previously said "any status" and swapped meanings with
   * `invoiced` below — corrected 2026-09-03; the code itself never changed.)
   *
   * A draft counts here on purpose: the duplicate-billing check reads this to
   * catch a bill sitting on 2+ invoices, and a bill duplicated onto a fresh
   * draft is exactly the case that most needs catching. For "has this bill
   * actually reached the client" — a different question — see
   * `sentInvoiceIds`.
   */
  invoiceIds: string[];
  /**
   * Non-denied, NON-DRAFT invoice ids this bill sits on — has the client
   * actually been billed for it. The `qbo-never-approved` check reads this:
   * a bill on a live client invoice while still `draft` means the client
   * was billed for a cost the ledger hasn't recorded, which isn't true yet
   * while the only invoice is a draft.
   */
  sentInvoiceIds: string[];
  /** True when the bill references ANY client invoice at all, any status —
   *  draft and denied included. (This doc comment previously described a
   *  live/re-issue resolution that the code has never actually done;
   *  corrected 2026-09-03, code unchanged.) */
  invoiced: boolean;
  /** The bill's issue date, "YYYY-MM-DD" — in JobTread this IS the billing
   *  period, and it is half of what makes two bills look like the same one. */
  issueDate: string;
  /**
   * JobTread's "don't push this to QuickBooks" flag.
   *
   * QuickBooks is the general ledger: approving a bill is what pushes it there,
   * and `amountPaid` comes back from QBO afterwards. A bill with this set true
   * is captured, coded, invoiced to the client — and never reaches the books.
   *
   * `null` when the field could not be read, which is NOT the same as false.
   * The check skips a null rather than reporting a bill it could not see.
   */
  qboIsIgnored: boolean | null;
  /**
   * The vendor's own invoice number where the capture stored it (NS1866), or
   * the capture's hash (INV-7ecda753). The wide duplicate check compares it.
   * Optional: absent on evidence built before 2026-10-19.
   */
  externalId?: string;
  /** The JobTread document name ("Bill", "Expense", "Historical Job Costs").
   *  With `accountId`, tells a historical-cost or opening-balance document
   *  (`isHistoricalCostDoc`). Optional: absent before 2026-12-02. */
  docName?: string;
  /** The vendor's JobTread account id. Optional: absent before 2026-12-02. */
  accountId?: string;
}

/**
 * One cost item behind a client invoice — a line on a vendor bill the invoice
 * references, or a time entry on it. What `invoice-lines` reconciles against.
 */
export interface InvoiceSourceItem {
  /** "bill" for a vendor-bill line, "time" for a time entry. */
  kind: "bill" | "time";
  /** The bill or time entry id. */
  sourceId: string;
  code: string;
  /**
   * Every cost this item could carry on the invoice. One value for a bill line.
   * Two for time: the entry's stored cost, and hours × today's rate — JobTread
   * prices labor at the rate in force when the invoice is BUILT (costBasis.ts).
   */
  costs: number[];
}

/** A time entry on a client invoice, as `document.referencedTimeEntries` returns it. */
export interface InvoiceTimeSource {
  id: string;
  employee: string;
  payType: string;
  code: string;
  /** Org-local "YYYY-MM-DD" — JobTread merges a code's entries per day into one line. */
  day: string;
  hours: number;
  cost: number;
}

/** A backup PDF filed in the job's billing folder, as parsed by the Apps Script
 *  half from the `syncFilenameCsiAndFilePath` naming convention. */
export interface BackupFile {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  size: number;
  /** False for anything that isn't a coded bill backup — a Sunset statement, a
   *  photo, a change order. Those are listed but never treated as a bill. */
  parsed: boolean;
  /** Sum of the coded amounts in the filename; the bill-cost match key. */
  amount: number;
  csi: { code: string; amount: number }[];
  /** Everything after the coded block: "Vendor 695829 Ferron Pushed to JT". */
  tail: string;
}

/**
 * One vendor-invoice-looking email that arrived in the billing period, already
 * joined to JobTread by the evidence loader.
 *
 * The join is what makes the check possible: `matchedBillId` is the JobTread
 * vendor bill this email's invoice became, or "" when nothing matched. `checked`
 * says whether the lookup could even be attempted — an unmatched email whose
 * vendor bills could not be read proves nothing, and must not be flagged.
 */
export interface BillEmail {
  threadId: string;
  subject: string;
  from: string;
  fromAddress: string;
  fromName: string;
  fromDomain: string;
  /** ISO timestamp of the ORIGINAL message — the arrival that sets the period. */
  date: string;
  attachmentCount: number;
  /** Largest dollar figure printed in the SUBJECT, or null. A hint, not an
   *  extraction — many vendors print the total there, and it sharpens matching. */
  subjectAmount: number | null;
  threadUrl: string;
  /** Gmail labels, so "Processed" on an email with no bill is visible as the
   *  contradiction it is. */
  labels: string[];
  /** The JobTread vendor account resolved from the sender; "" when none matched. */
  vendorId: string;
  vendorName: string;
  /** The JobTread bill this invoice became; "" when none was found. */
  matchedBillId: string;
  /**
   * The bill this invoice ALMOST matched: same vendor, inside the date window,
   * but an amount the match rejected — and the only such bill, so there is no
   * ambiguity about which one it is. "" when there was none.
   *
   * This is the capture-misread case. The bill, the Drive filename and the
   * sheet row are all built from the SAME extraction, so when that extraction
   * reads the wrong total they all agree with each other and no comparison
   * between them notices. The email is the one independent witness, which makes
   * this the only place the error is visible.
   */
  nearBillId: string;
  /** That bill's cost, for the gap the finding reports. */
  nearBillCost: number;
  /** False when the vendor's bills could not be read, so "no match" is unproven. */
  checked: boolean;
}

/** One client invoice, with everything needed to check it. */
export interface InvoiceEvidence {
  id: string;
  /** JobTread's document number, as text. */
  number: string;
  name: string;
  status: string;
  issueDate: string;
  dueDate: string;
  /** Ascent's cost basis for the invoice — the bills it pulled. */
  cost: number;
  /** Billed to the customer, pre-tax. */
  price: number;
  priceWithTax: number;
  tax: number;
  taxRate: number;
  amountPaid: number;
  balance: number;
  lines: InvoiceLine[];
  /** Bills this invoice references directly. */
  billIds: string[];
  jtUrl: string;
  /**
   * The bill lines behind this invoice (bills it references, any month) —
   * sales-tax lines excluded. Undefined when they could not be read, which
   * makes the line reconciliation say nothing rather than guess.
   */
  billSources?: InvoiceSourceItem[];
  /**
   * The time entries on this invoice, any month. Undefined when they could not
   * be read, which makes the line reconciliation say nothing.
   */
  timeSources?: InvoiceTimeSource[];
}

/** One job's slice of the month. */
/**
 * One time entry, reduced to what a rate check needs.
 *
 * `rate` is the rate STORED ON THE ENTRY, which is the number JobTread actually
 * multiplied to get `cost`. It is a snapshot taken when the entry was written
 * and it does NOT follow the person's pay type afterwards — probe-confirmed
 * 2026-09-02 on the Berger Bunkhouse month, where two people's entries stayed
 * at $65 for weeks after their membership was raised to $75. That divergence is
 * exactly what `laborRateCheck` exists to find.
 */
export interface LaborEntryRef {
  id: string;
  employee: string;
  /** JobTread's pay-type name on the entry, e.g. "Regular Pay". */
  payType: string;
  /** The rate stored on the entry — what its cost was computed from. */
  rate: number;
  hours: number;
  cost: number;
  /** Cost-code number the entry is coded to, "" when uncoded. */
  code: string;
  /** Org-local day, "YYYY-MM-DD". */
  day: string;
  /**
   * Non-denied customerInvoice ids this entry references, draft included —
   * BillRef.invoiceIds' exact counterpart for time. An entry captured on a
   * DRAFT invoice is here, because JobTread's own `invoice.cost` already
   * counts it; only a genuinely empty array means the entry was never pulled
   * onto anything.
   */
  invoiceIds: string[];
}

export interface JobEvidence {
  jobId: string;
  jobName: string;
  customerName: string;
  /** Ascent's own overhead jobs (Office, Shop) — real cost lands on them and is
   *  NEVER billed to a customer, so every "this should have been invoiced"
   *  check skips them. See `isNeverInvoiced`. */
  neverInvoiced: boolean;
  invoices: InvoiceEvidence[];
  /** Every finalized vendor bill issued in the billing month, invoiced or not. */
  bills: BillRef[];
  /** The Drive billing folder for this job + month. */
  folder: {
    path: string;
    found: boolean;
    folderId: string;
    files: BackupFile[];
    truncated: boolean;
    /** Where the folder walk stopped, when `found` is false. */
    missingAt?: string;
  } | null;
  /** From getInvoiceReconciliation — what the month still owes an invoice. */
  uninvoicedBillsCost: number;
  uninvoicedTimeCost: number;
  draftBillsCost: number;
  draftBillCount: number;
  /**
   * The month's DRAFT vendor bills, in full.
   *
   * Deliberately a separate list from `bills`, which carries only finalized
   * ones. Several checks (backup coverage, uninvoiced) iterate `bills` and
   * would change what they report if drafts appeared in it — a draft has no
   * backup filed yet and is not supposed to be invoiced, so it is not their
   * business. This list exists for the checks whose business it IS.
   */
  draftBills: BillRef[];
  /**
   * The month's VOIDED vendor bills (status `denied`). Read only so the backup
   * check can say a filed PDF belongs to a void, rather than "filed but not
   * billed". Optional: a run that could not read them simply says less.
   */
  voidedBills?: BillRef[];
  /** The job's time entries for the month, each with the rate it was costed at. */
  labor: LaborEntryRef[];
  /**
   * Non-denied bills (draft included) issued in the lookback window before the
   * month — what the wide duplicate check compares this month's bills against.
   * Undefined when they could not be read.
   */
  priorBills?: BillRef[];
  /**
   * The job's deposit (src/lib/deposits.ts), read only when one of the
   * month's invoices carries a CD line. Undefined means not read: the deposit
   * checks say nothing.
   */
  deposit?: Deposit;
}

/** A whole month of client invoices, as reviewed. */
export interface MonthEvidence {
  /** YYYY-MM — the BILLING month, not the folder month. */
  ym: string;
  year: number;
  month: number;
  /** "July 2026" — the billing period. */
  monthLabel: string;
  /** "/2026 Invoicing/08 August 26 (July Billing)/" — where backup is filed. */
  folderRoot: string;
  jobs: JobEvidence[];
  /**
   * Whether the office mailbox was actually searched. False means the email
   * checks are SKIPPED, not that they passed — the difference matters, because
   * silently passing a check nobody ran is how a review starts lying.
   */
  emailChecked: boolean;
  /** Vendor-invoice mail that arrived in this period's 10th-to-10th window,
   *  joined to JobTread. Empty when `emailChecked` is false. */
  emails: BillEmail[];
  /** The mail-arrival window actually searched (YYYY-MM-DD), for the report. */
  mailWindow: { first: string; last: string } | null;
  /** Gmail returned more than the cap, so the sweep is not exhaustive. */
  mailTruncated: boolean;
  /**
   * employee → pay-type name → the rate that pay type carries on their
   * membership RIGHT NOW. The reference the labor-rate check compares each
   * entry's stored rate against.
   *
   * Null when the grant could not read per-member pay types (it needs
   * `createTimeEntryForMembership`). Null means the check is SKIPPED, not
   * passed — the same rule the mailbox sweep follows.
   */
  laborRates: Map<string, Map<string, number>> | null;
  /** Non-fatal problems assembling the evidence (a Drive call that failed, a
   *  job whose reconciliation errored). Surfaced so a partial review is never
   *  mistaken for a clean one. */
  warnings: string[];
  /**
   * Jobs with a read that failed (JobTread, Drive or its Tracking Sheet). A
   * finding about one of them may be missing for that reason alone, so the
   * inbox report leaves their rows as they were (run.ts, `unreadParts`).
   */
  unreadJobIds?: string[];
  /** The Tracking Sheet list could not be read: no sheet was compared. */
  sheetsUnread?: boolean;
  /** Kinds of a check that threw on this run (registry.ts `runChecks`). */
  failedKinds?: string[];
  /**
   * Each legacy client's Google Tracking Sheet compared with JobTread
   * (sheetEvidence.ts). Absent when the sheets were not read: a one-job check,
   * or a failed read, which a warning then names. Absent means SKIPPED.
   */
  sheets?: SheetEvidence[];
  /**
   * What the months BEFORE this one looked like (norms.ts), attached by the
   * runner before the checks run.
   *
   * It lives on the evidence rather than being read by a check directly for one
   * reason: checks are pure. A check that reached into the database would stop
   * being unit-testable, and the arithmetic in this review being testable is
   * the reason it can be trusted at all.
   *
   * Absent when there isn't enough history yet — which every check reading it
   * must treat as "say nothing", never as "nothing was unusual".
   */
  norms?: ReviewNorms;
}

/** The whole answer: the evidence, what it turned up, and the narrative. */
/**
 * What one vendor's billing normally looks like, learned from run history.
 * See norms.ts — a norm is a reason to ASK, never a verdict.
 */
export interface VendorNorm {
  /** The normalized comparison key (see `vendorKey`). */
  key: string;
  /** The vendor as most recently spelled, for showing a human. */
  name: string;
  /** In how many months of the window they billed at least once. */
  monthsSeen: number;
  /** How many months of history the baseline is built on. */
  monthsOfHistory: number;
  /** Median monthly cost across the months they appeared in. */
  typicalMonthlyCost: number;
  lastSeenYm: string;
}

/**
 * What one customer is normally billed, learned from run history.
 *
 * Ascent charges DIFFERENT MARKUPS TO DIFFERENT CUSTOMERS, so there is no such
 * thing as a house markup to measure an invoice against. The only meaningful
 * baseline is this customer's own recent history, which is exactly what a
 * learned norm is for — and why the drift check could not have been written
 * before the run history existed.
 */
export interface CustomerNorm {
  /** Normalized comparison key (see `customerKey`). */
  key: string;
  /** The customer as most recently spelled, for showing a human. */
  name: string;
  /** How many months of the window they were invoiced in. */
  monthsSeen: number;
  monthsOfHistory: number;
  /**
   * Median of the monthly blended markup RATIO (invoice price ÷ invoice cost).
   * 1.22 means "cost plus 22%". Median, not mean, so one odd month can't move
   * what "normal" is for a client billed steadily for years.
   */
  typicalMarkup: number;
  /** Median monthly billed price. Used only to judge whether a drift is
   *  material enough to be worth saying. */
  typicalMonthlyPrice: number;
}

/** The baselines a month is judged against. Absent when there isn't enough
 *  history — which every check that reads them must treat as "say nothing". */
export interface ReviewNorms {
  ym: string;
  windowMonths: number;
  monthsOfHistory: number;
  vendors: VendorNorm[];
  customers: CustomerNorm[];
}

export interface ReviewPayload {
  evidence: MonthEvidence;
  findings: Finding[];
  /** Plain-English summary. Written by Claude when configured, else built
   *  locally from the findings — `summarySource` says which. */
  summary: string;
  summarySource: "claude" | "fallback";
  /**
   * Why the summary fell back, when it did. Empty on the Claude path.
   *
   * The fallback used to be silent, which meant a missing key, an expired key,
   * a bad model id and a timeout all looked identical to "Claude wrote
   * something dull" — so a real outage could run for weeks unnoticed. Surfacing
   * the reason is the whole point; see narrate.ts.
   */
  summaryNote?: string;
  /**
   * What Claude cost for this run — the summary call. Absent on a run with no
   * Claude summary, and on runs filed before 2026-10-19. Investigations are
   * priced separately (lib/aiUsage.ts records every call).
   */
  aiCost?: { usd: number | null; model: string; inputTokens: number; outputTokens: number };
  generatedAt: string;
  durationMs: number;
  /**
   * Set when this payload came out of the run history rather than being
   * computed just now — the ISO time of the run it was stored from. The page
   * shows it so a stored review can never be mistaken for a fresh one.
   */
  storedAt?: string;
}

// ---------------------------------------------------------------------------
// HELPERS
// ---------------------------------------------------------------------------

/** Round to cents. Money arithmetic in floating point drifts by fractions of a
 *  cent; every comparison in the checks goes through this first. */
export function cents(n: number): number {
  return roundHalfUp((Number(n) || 0) * 100) / 100;
}

/**
 * Round HALF AWAY FROM ZERO, the way JobTread and every accounting system does.
 *
 * `Math.round` breaks a tie toward +infinity, so a negative half-cent goes the
 * wrong way: `Math.round(-3929547.5)` is `-3929547`. A -$39,295.475 deposit
 * line therefore extended to -$39,295.47 here while JobTread held -$39,295.48,
 * and `invoice-math` reported a one-cent discrepancy that did not exist.
 */
function roundHalfUp(v: number): number {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

/**
 * Are two amounts the same amount, within a dollar `tolerance`?
 *
 * The comparison runs in WHOLE CENTS on purpose. `cents()` rounds to two
 * decimals but stays in dollars, and subtracting two such values reintroduces
 * the drift it just removed: `4163.75 - 4163.74` is `0.010000000000218279`,
 * which is greater than a `0.01` tolerance. Written as `> tolerance`, that
 * rejected a genuine one-cent difference for ~11% of all one-cent-apart
 * amounts — including a Berger backup PDF that was filed, and that the review
 * then reported as never filed.
 *
 * And a one-cent gap between a bill and its backup is not noise, it is a
 * rounding ORDER difference that recurs: JobTread rounds each bill line to
 * cents and sums those, while the Drive backup filename sums quantity x rate at
 * full precision and rounds once at the end. Both are right. They land a cent
 * apart whenever a line has a sub-cent remainder.
 */
export function withinTolerance(a: number, b: number, tolerance: number): boolean {
  return Math.abs(centsGap(a, b)) <= Math.abs(centsGap(tolerance, 0));
}

/**
 * `a - b` in WHOLE CENTS, as an integer.
 *
 * The form every money comparison should reduce to. `withinTolerance` answers
 * "are these the same amount"; this one is for the DIRECTIONAL questions —
 * "is this below that by more than a cent" — where a sign matters and a
 * `<`/`<=` pair has to partition without leaving a gap.
 *
 * Differencing dollars leaves that gap. `margin.ts` asked `price < cost - TOL`
 * for below-cost and `Math.abs(price - cost) <= TOL` for at-cost, and for a line
 * priced exactly one cent under cost the two disagreed: 20.6% were wrongly
 * called below cost, and 38.1% matched NEITHER test and were reported by
 * nothing — a dropped markup the review exists to catch, silently lost.
 * Integers cannot do that.
 */
export function centsGap(a: number, b: number): number {
  return roundHalfUp((Number(a) || 0) * 100) - roundHalfUp((Number(b) || 0) * 100);
}

/** Dollars, for a finding's text. */
export function money(n: number): string {
  return (n < 0 ? "-$" : "$") + Math.abs(cents(n)).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Ascent's own overhead jobs, which never reach a customer invoice.
 *
 * Cost lands on Office, Shop and Electrical the same way it lands on a real job
 * — a bill is coded, approved and mirrored — but none of it is ever billed on,
 * so every "this was never invoiced" check would fire on them every single
 * month. They are matched by NAME rather than id because the ids differ between
 * the two repos' configs and a rename is easier to spot than a stale id; the
 * Office job id is listed too, belt and braces, since it is the one hard-coded
 * elsewhere (CONFIG.JOBTREAD.DEFAULT_JOB_ID in ascent-appscript).
 *
 * Matching is EXACT on the job name, not a substring: "Office Remodel" for a
 * real customer is a real job whose bills really must be invoiced.
 */
export const NEVER_INVOICED_JOB_NAMES = ["office", "shop", "electrical"];
export const NEVER_INVOICED_JOB_IDS = ["22PXevQbM9FQ"]; // "Office"

export function isNeverInvoiced(jobId: string, jobName: string): boolean {
  if (NEVER_INVOICED_JOB_IDS.includes(String(jobId ?? "").trim())) return true;
  return NEVER_INVOICED_JOB_NAMES.includes(String(jobName ?? "").trim().toLowerCase());
}

/**
 * Ascent's own Electrical department. Its bills never reach a client invoice,
 * so the review skips the job outright: no check has anything true to say about it.
 * Exact match on the name ("Electrical", or "Ascent - Electrical").
 */
export function isElectricalJob(jobName: string): boolean {
  const n = String(jobName ?? "").trim().toLowerCase();
  return n === "electrical" || n === "ascent - electrical";
}

/**
 * A finding's stable id.
 *
 * `subject` is whatever makes this finding one thing rather than a category — a
 * bill id, a Drive file name, an invoice line id. It is deliberately NOT the
 * amount: an office that ruled "this vendor's deposit is fine unbacked" should
 * not see the finding return because the deposit changed by a dollar.
 */
export function findingKey(kind: FindingKind, jobId: string, subject: string): string {
  return [kind, jobId, subject].map((p) => String(p ?? "").trim()).join("|");
}

/** The suppression key for a whole KIND on a job — the broader ruling scope. */
export function jobKindKey(kind: FindingKind, jobId: string): string {
  return findingKey(kind, jobId, "*");
}

/**
 * The suppression key for a whole KIND for a customer, across every job.
 *
 * Keyed on the customer NAME rather than an id because a finding carries the
 * name and not the id, and because a rename is easier to spot than a stale id
 * (the same reasoning as `NEVER_INVOICED_JOB_NAMES`). Normalized so casing and
 * spacing can't quietly create a second, non-matching ruling.
 */
export function customerKindKey(kind: FindingKind, customerName: string): string {
  return findingKey(kind, "customer", `${String(customerName ?? "").trim().toLowerCase()}|*`);
}

/** Severity order for sorting: worst first, then by dollars at stake. */
const SEVERITY_RANK: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };

export function compareFindings(a: Finding, b: Finding): number {
  const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (s !== 0) return s;
  const amt = Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0);
  if (amt !== 0) return amt;
  return a.title.localeCompare(b.title);
}
