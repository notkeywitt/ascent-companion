import type { TimeEntryRow } from "@/components/TimeEntryList";
import type { LaborFocus } from "./findingFocus";

/** The tracking-sheet board's shapes: what /api/trackingsheet sends, and how
 *  the Jobs page embeds the board. Re-exported from ./Board. */

export interface BillRef {
  id: string;
  label: string;
  externalId: string | null;
  number: string | null;
  vendor: string;
  cost: number;
  status: string;
  issueDate: string | null;
  /** JobTread's "Payment Due" — when the vendor's invoice is due. Null when the
   *  bill runs on net terms (`dueDays`) instead. */
  dueDate: string | null;
  /** Net terms in days, set only when there is no explicit due date. */
  dueDays: number | null;
  createdAt: string | null;
  name: string;
  /** Legacy document tax field — non-zero only on a bill pushed before 2026-09-05.
   *  A bill's real sales tax is `billTax(bill)`: its 88 80 00 line plus this. */
  nonRecoverableTax: number;
  /** JobTread's "Record Tax" toggle. On means the bill shows a document tax row —
   *  which the 88 80 00 model forbids, so a Sync turns it off. */
  recordsTax: boolean;
  qboIsIgnored: boolean;
  /** QuickBooks "Push as": "bill" | "purchase" (Expense) | null (Bill). */
  qboDocumentType: string | null;
  /** Paid-in-QuickBooks figures JobTread computes — read as a pair, see billPaidState. */
  amountPaid: number;
  balance: number;
  saved: boolean;
  reviewed: boolean;
  needsReview: boolean;
  invoiced: boolean;
  /** On any non-denied customer invoice, draft included, and whether the job's
   *  month has an invoice at all. `onInvoice` feeds the stripe (billInvoiceState). */
  onInvoice: boolean;
  monthInvoiceExists: boolean;
  fileCount: number;
}
export interface JobBillLine {
  id: string;
  docId: string;
  billStatus: string;
  name: string;
  cost: number;
  quantity?: number;
  unitCost?: number;
  code: string;
  codeName: string;
  jobCostItemId: string | null;
}
/**
 * One time entry in the month: the shared list's row (see TimeEntryList) plus
 * the raw clock only this page edits.
 *
 * Declared as an EXTENSION rather than a second copy of the same fields — the
 * two drifted once already, which is the whole reason the list is shared now.
 * `endedAt`/`minutes` survive the trip because the single-entry editor rewrites
 * the actual window worked, not just the duration JobTread derived from it.
 */
export interface MonthTimeEntry extends TimeEntryRow {
  endedAt: string | null;
  minutes: number;
}
export interface BudgetItem {
  id: string;
  number: string;
  name: string;
  detail?: string;
  costType?: string;
  cost?: number;
  /** JobTread's own division name for the code (`costCode.parentCostCode`). */
  division?: string;
}
export interface CostCodeRow {
  number: string;
  name: string;
  division: string;
  budget: number;
  bills: number;
  labor: number;
  laborApproved: number;
  invoiced: number;
}
export interface CostDivisionRow {
  division: string;
  name: string;
  codes: CostCodeRow[];
}
export interface BoardPayload {
  job: {
    id: string;
    name: string;
    address: string;
    customer: string;
    /** The job's Phase — decides whether sales tax on its bills is recoverable. */
    phase?: string;
  } | null;
  bills: BillRef[];
  billTotal: number;
  lines: JobBillLine[];
  timeEntries: MonthTimeEntry[];
  budget: BudgetItem[];
  costDetail: { divisions: CostDivisionRow[]; budgetBasis: string };
  writesEnabled: boolean;
  /** The month is closed for this job on Invoice Status: read-only here. */
  closed?: { at: string; by: string } | null;
  error?: string;
}

/** One vendor-bill line behind a cost code's "bills" total — from /api/trackingsheet/contributors. */
export interface CostCodeBillContributor {
  id: string; // costItemId — matches JobBillLine.id for staged-recode reconciliation
  docId: string;
  code: string;
  vendor: string;
  label: string;
  issueDate: string | null;
  status: string;
  lineName: string;
  cost: number;
}
/** One time entry behind a cost code's "labor" total — from /api/trackingsheet/contributors. */
export interface CostCodeTimeContributor {
  id: string;
  code: string;
  employee: string;
  startedAt: string | null;
  hours: number;
  cost: number;
  notes: string;
  isApproved: boolean;
}
export interface JobCostContributors {
  bills: CostCodeBillContributor[];
  time: CostCodeTimeContributor[];
}
/** One row in the drill-down's bill list — a committed bill from JobTread, or a still-open draft. */
export interface DrillBillRow {
  key: string;
  docId: string;
  vendor: string;
  lineName: string;
  issueDate: string | null;
  status: string;
  cost: number;
  draft: boolean;
}


/**
 * The Jobs page's way in (owner, 2026-11-01): one job and month. The board
 * draws exactly what /trackingsheet draws for that job and month, less the
 * Invoicing tabs and the page header (the Jobs page picks the job and month
 * itself); the job and month come from here, not the URL.
 */
export interface BoardEmbed {
  jobId: string;
  ym: string;
  /** The Jobs page's month buttons and status lines. They join the closing
   *  actions, in the menu that opens over Save Changes. */
  actions?: React.ReactNode;
  statuses?: React.ReactNode;
  /** Where to draw the to-be-invoiced figure and the rings instead of at the
   *  head of the bills column (the Jobs page's job card). */
  /** The Jobs page's Budget tab: the budget column alone, in place of the bills. */
  /** The Jobs page's wide layout is on (its toggle): Tools card, no budget column, notices in the job card. */
  wide?: boolean;
  view?: "budget";
  /** Opens the job card's add-note form (the Tools card's Add note button). */
  onAddNote?: () => void;
  /** Where the page's notices (writes off, month closed, restored changes) go: the job card. */
  alertsSlot?: HTMLElement | null;
  summarySlot?: HTMLElement | null;
  /** Set (even to null while it mounts): the rings go here and `summarySlot`
   *  takes the figure alone (the Jobs page's job card, owner 2026-11-06). */
  ringsSlot?: HTMLElement | null;
  /** Where the rings' month / job-to-date switch goes (under the Jobs page's
   *  month picker). */
  scopeSlot?: HTMLElement | null;
  /** Called when the job's to-be-invoiced figure CHANGES after it first loads
   *  (labor moved off, a bill voided), so the Jobs page re-reads its list. */
  onFigureChange?: () => void;
  /** A bill's Reviewed mark changed: is every bill on this job's month reviewed now? (the job list's blue check) */
  onAllReviewed?: (jobId: string, all: boolean) => void;
  /** The month's draft invoice was just checked against its bills and labor (the job list's ⚠). */
  onInvoiceDrift?: () => void;
  /** Told when the rings switch between This Month and All Time, so the Jobs
   *  page can hide what only a month uses (its month picker and Sync). */
  onScopeChange?: (scope: "month" | "job") => void;
  /** Open this bill and scroll to it, once the month has loaded (a linked bill
   *  clicked in a Jobs-page note). A new `nonce` asks again for the same bill. */
  focusBill?: { docId: string; label: string; nonce: number } | null;
  /** Called once the board has opened `focusBill`, so the host drops it and a
   *  later job or month switch (which remounts the board) does not reopen it. */
  onFocusBillDone?: () => void;
  /** Told which bill is open (null = none), so the Jobs page can put it in the address bar. */
  onOpenBill?: (docId: string | null) => void;
  /** A labor finding to show once the month loads (findingFocus.ts). The hub
   *  reads it from its own URL, so the board leaves the address alone. */
  laborFocus?: LaborFocus | null;
  /** Bills that have a note: bill id → the newest note's id. A row shows "Note"
   *  for these and "Add Note" for the rest. */
  noteDocs?: Map<string, number>;
  /** A row's Add Note / Note link. `noteId` is set when the bill has a note. */
  onBillNote?: (bill: { docId: string; label: string }, noteId?: number) => void;
}
