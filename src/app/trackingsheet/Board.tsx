"use client";

import { APPROVE_SEND_NOTE, approveSendConfirm, approveSendLabel, approveSendTitle } from "@/lib/approveCopy";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "@/components/Toast";
import { setUrlParam } from "@/lib/urlParam";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Banner,
  Button,
  Card,
  Chip,
  Dialog,
  EmptyState,
  Loading,
  MetaLine,
  PageHeader,
  SectionLabel,
  Segmented,
  Select,
  Spinner,
  StatementBlock,
  StickyActionBar,
  btn,
} from "@/components/ui";
import type { Option } from "@/components/CostCodeSelect";
import { JobPicker, WORKING_PHASES, jobAddress } from "@/components/JobPicker";
import { useBillMove } from "@/components/BillMove";
import { JtLink } from "@/components/JtLink";
import { InvoiceDraftButton } from "./InvoiceDraftButton";
import { InvoiceUpdateButton } from "./InvoiceUpdateButton";
import { InvoiceConnectButton, useConnectable } from "./InvoiceConnectButton";
import { InvoiceDriftTag } from "@/components/InvoiceDriftTag";
import type { RowMark } from "@/lib/invoiceDrift";
import type { InvoiceDrift } from "@/lib/jobtread";
import { sheetWriteBlocked } from "@/lib/monthClose";
import { SplitGrid } from "@/components/SplitGrid";
import { CostDonuts, type CostDonutRow } from "./CostDonuts";
import {
  buildHeadroom,
  jobRingRows,
  monthRingRows,
  remainingOf,
} from "./headroom";
import {
  BillCodingCard,
  money,
  money0,
  type CodingCardCtl,
} from "./BillCodingCard";
import { billLineMath, type LineEdit } from "@/lib/billLineMath";
import {
  allTimeRingRowsOf,
  approvalTaxOn,
  billCodeAmounts,
  billsCostTotal,
  billTaxOf,
  hoursLabel,
  isTaxDirty,
  jobToDateTotal,
  laneRowsOf,
  railGroupsOf,
  railRowsOf,
  remainingForCode,
  splitLinesByDoc,
  taxViewOf,
  tightestCodesOf,
  timeHeadroomOf,
  toBeInvoiced,
  monthIsInvoiced,
  monthInvoicedTotal,
} from "./boardMath";
import { FilterIconButton, SortIconButton } from "@/components/FilterSortButtons";
import { TimeCodingCard } from "./TimeCodingCard";
import { AllTimeLists } from "./AllTimeLists";
import {
  TimeFilterStrip,
  TimeRecodeCard,
  timeFilterCount,
  type CodeHeadroom,
  type TimeEntryRow,
} from "@/components/TimeEntryList";
import { AddTimeCard } from "./AddTimeCard";
import { useTimeCoding } from "./useTimeCoding";
import { BillListView, UNCODED_KEY } from "./BillListView";
import { UNCODED } from "@/lib/timeEntryDates";
import { CodeLanesView } from "./CodeLanesView";
import { BillingSummaryView } from "./BillingSummaryView";
import { DepositCard } from "./DepositCard";
import { BudgetRail } from "./BudgetRail";
import { CodeDrillSheet } from "./CodeDrillSheet";
import { useLineDrag } from "./useLineDrag";
import { useCodeDrill } from "./useCodeDrill";
import { useBillFiles } from "./useBillFiles";
import { useLineEdits } from "./useLineEdits";
import { useBillReview } from "./useBillReview";
import { useHandwriting } from "./useHandwriting";
import { useBillFields } from "./useBillFields";
import { useCodingDraft } from "./useCodingDraft";
import { useMonthLoad } from "./useMonthLoad";
import { saveCoding } from "./saveCoding";
import { useBillApproval } from "./useBillApproval";
import { useRailView } from "./useRailView";
import { useTrackingPush } from "./useTrackingPush";
import { useLineOps } from "./useLineOps";
import { usePreSendCheck } from "./usePreSendCheck";
import { InvoiceReconcile, reconStatus, type Recon } from "@/components/InvoiceReconcile";
import { UncapturedBills } from "@/components/UncapturedBills";
import { BILL_STRIPE_COLOR, billInvoiceState } from "@/lib/billInvoiceState";
import { billPaidState, driveMainWindowToDoc, type Detail } from "@/components/BillingSummary";
import { runTrackingSync } from "@/components/TrackingSheetSync";
import { LastRun } from "@/components/LastRun";
import { TrackingSheetRisks } from "@/components/TrackingSheetRisks";
import { sourceLinkOf, type FindingLink } from "./PreSendCheck";
import { BillPopup } from "./BillPopup";
import { InvoicingTabs } from "@/components/InvoicingTabs";
import type { Selection } from "./DraftWorkbench";
import { readLaborFocus, withoutFocus, type LaborFocus } from "./findingFocus";
import type { Finding } from "@/lib/invoiceReview/types";
import { LaborReportStatus } from "@/components/LaborReportButton";
import { useAccess } from "@/components/AccessProvider";
import { useCopy } from "@/components/CopyProvider";
import { confirmLeaveIfDirty, useUnsavedChanges } from "@/lib/useUnsavedChanges";
import { discardDraft, draftSavedAtLabel } from "@/lib/codingDraft";
import { SALES_TAX_LINE_NAME } from "@/lib/salesTax";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import type { CombineRequest } from "@/lib/combineLines";
import { MonthPicker } from "@/components/MonthPicker";
import { orgParts } from "@/lib/orgTime";
import { JobCard, inCardOrder, saveApproval, type Entry as LaborEntry } from "@/app/labor/JobCard";

/**
 * Invoicing coding board — the desktop workbench for deciding which cost code
 * each of a month's expenditures should land on.
 *
 * The premise: the decision is "we're maxed out on Gypsum Drywall but have room
 * in Interior Finishes", and until now the bills and that headroom lived on
 * different screens (the bill page vs. the project's Google Tracking Sheet).
 * Here they share one: a cost-code reference rail on the left carrying live
 * budget headroom, the month's bills in the middle, and a coding drawer on the
 * right.
 *
 * STAGED, NOT SAVED. A recode updates the on-screen math immediately and
 * nothing else; JobTread is written only when you press Sync. That's what makes
 * "try moving this and see what it does to the budget" cheap.
 *
 * WHAT A RECODE IS. A bill line's cost code is derived by JobTread from the
 * budget leaf it's coded to, so re-pointing `jobCostItemId` is the whole edit —
 * verified live across 793 lines with zero divergence. Only cost codes that
 * already have a budget leaf can be targets; codes with none render dimmed,
 * because coding to them would mean inventing budget rows.
 *
 * Everything the board reads comes from /api/trackingsheet in one fetch.
 */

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
interface MonthTimeEntry extends TimeEntryRow {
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
interface CostCodeRow {
  number: string;
  name: string;
  division: string;
  budget: number;
  bills: number;
  labor: number;
  laborApproved: number;
  invoiced: number;
}
interface CostDivisionRow {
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
interface CostCodeBillContributor {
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
 * Sunset Builders Supply, matched the same way the rest of the codebase does
 * (`/sunset/i` on the vendor name — see getUninvoicedBills / getMonthlyInvoiceJobs).
 * The high invoice count makes it noise when you're deciding where to move money,
 * so in the by-bill list it's split off into its own collapsible pane instead of
 * cluttering the main list. Its cost stays in every budget figure on this page —
 * the split is a view convenience only, never a change to a number.
 */
const isSunsetVendor = (vendor: string) => /sunset/i.test(vendor);

/**
 * Default billing month. A bill's billing month is simply the month of its
 * Invoice Date; the 10th-of-the-month rule is an INGESTION convention (it
 * decides which issueDate a newly-arrived bill gets), so it belongs here only as
 * the sensible default guess at "the month you're working on", never as a filter.
 */
function defaultYm(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  if (now.getDate() <= 10) d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Per-cost-code money, after staged moves. */
// The budget math — Headroom, usedOf, remainingOf, isCommitted and the rail /
// ring builders — lives in ./headroom.ts, with its tests. The board's other
// money math (tax per bill, totals, the rail's groups, the lanes, hours) lives
// in ./boardMath.ts, with its tests.

/* <Meter> now lives in components/ui — the budget bar is the same object here,
   on the mobile headroom rail, and on any future page that shows spend against
   a budget, so it belongs to the design system rather than to this board. */

/**
 * True below the `xl` boundary — where the coding column itself is hidden.
 * Mirrors the `hidden xl:block` on that section: one source of truth would be
 * better, but a media query is what CSS is doing there too.
 *
 * There used to be a SECOND hook on the `lg` line, and the gap between them was
 * a bug. The bill list sent `lg` and below to /bill, but the column it kept the
 * rest for only exists from `xl` — so between 1024 and 1280 a tapped bill
 * selected a row and rendered its card nowhere. One line now: below xl a bill
 * opens the bill page, which shows the same BillCodingCard the column does, and
 * a time entry opens it as a sheet.
 */
function useIsBelowXl() {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1279px)");
    const update = () => setBelow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return below;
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
  /** Below xl in the standard layout: the Tools card goes here, under the job
   *  card (owner, 2026-12-13), instead of the lists' own filter buttons. */
  toolsSlot?: HTMLElement | null;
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

/**
 * Where the screen's chrome ends: the app header, plus the Jobs Hub's pinned
 * job name from `pad` up (HomeMasthead `pinned`, flush under the header).
 * Below `pad` that header scrolls away, so only the app header counts.
 */
function chromeBottom(): number {
  const header =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--appheader-h")) || 0;
  const pin = document.querySelector<HTMLElement>("main > header[data-pinned]");
  if (!pin || getComputedStyle(pin).position !== "sticky") return header;
  return header + pin.offsetHeight;
}

export function Board({ embed }: { embed?: BoardEmbed } = {}) {
  // Office-edited wording (Admin → Page Text); see src/lib/copy.ts.
  const c = useCopy();
  const params = useSearchParams();
  const router = useRouter();
  // Bill moves run in the background, owned by the root layout — see BillMove.tsx.
  const billMove = useBillMove();
  const startBillMove = billMove.start;
  const belowXl = useIsBelowXl();
  const jobId = embed?.jobId ?? params.get("jobId") ?? "";

  const [ym, setYm] = useState(() => embed?.ym || params.get("ym") || defaultYm());
  // Whether the Sunset pane in the by-bill list is expanded. Collapsed by
  // default, same as the Labor block below it — Sunset is the noise you
  // fold away, and its cost is already in every figure on the page regardless.
  const [sunsetBlockOpen, setSunsetBlockOpen] = useState(false);
  /** …and the main bill list, which folds the SAME way but starts OPEN — it is
   *  the month's actual work, not the noise either of its neighbours is. */
  const [billBlockOpen, setBillBlockOpen] = useState(true);
  const [data, setData] = useState<BoardPayload | null>(null);
  /** Closed on Invoice Status: every edit on the board is off for the month. */
  const closed = data?.closed ?? null;
  const canWrite = Boolean(data?.writesEnabled) && !closed;
  const [loading, setLoading] = useState(true);
  /** A reload over a board that's already on screen. Unlike `loading` it does
      NOT unmount the page — every write here (approve, sync, delete, combine)
      re-pulls the month, and blanking the board threw away your scroll spot
      every time. Only the FIRST pull of a job+month has nothing to show. */
  const [refreshing, setRefreshing] = useState(false);
  /** The job+month the board is currently showing, so load() can tell a first
      pull from a refresh without depending on `data` (which would rebuild
      load() and re-fire its effect). */
  const shownKey = useRef("");
  const [error, setError] = useState("");

  /** costItemId → the budget leaf it's been staged onto. */
  const [staged, setStaged] = useState<Map<string, string>>(new Map());
  /** costItemId → in-flight description / qty / unit-cost text, draft bills only. */
  const [edits, setEdits] = useState<Record<string, LineEdit | undefined>>({});
  /** docId → in-flight sales-tax text, staged the same way as edits/staged. */
  const [taxEdits, setTaxEdits] = useState<Record<string, string>>({});
  /** docId → the Bill/Expense type staged for it. Save writes it (name AND
   *  QuickBooks' "Push as"); it is in here only while it differs from JobTread. */
  const [typeEdits, setTypeEdits] = useState<Record<string, "Bill" | "Expense">>({});
  /** The merge waiting for Save — see combineRows. */
  const [combinePending, setCombinePending] = useState<CombineRequest | null>(null);
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const codingColRef = useRef<HTMLElement>(null);
  const [mode, setMode] = useState<"bill" | "code" | "summary">("bill");
  /**
   * The client-facing billing summary for this job and month, from the SAME
   * endpoint the all-jobs roster reads (/api/stage?jobId=). Fetched on demand
   * when Summary mode is opened rather than derived from the board's own
   * payload: the printed document and the roster card have to agree to the
   * cent, and they only can if they're built from one source.
   */
  const [summary, setSummary] = useState<Detail | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [summaryByCsi, setSummaryByCsi] = useState(false);
  // Lifted out of the reconcile rectangle so the header can show the same
  // authoritative "to be invoiced" figure without fetching it twice.
  const [recon, setRecon] = useState<Recon | null>(null);
  /** Bumped after a draft invoice is created or updated: re-reads the month's
   *  invoices, so Create draft invoice turns into Update draft invoice. */
  const [reconNonce, setReconNonce] = useState(0);
  // Tell the Jobs page when the figure moves, not when it first arrives: the
  // list beside it read the same month on load and is only stale after a write.
  const figure = recon ? toBeInvoiced(recon) : null;
  const lastFigure = useRef<number | null>(null);
  const onFigureChange = embed?.onFigureChange;
  const wide = Boolean(embed?.wide);
  // The Tools card: the wide layout's, or a phone's under the job card.
  const toolsSlot = !wide && belowXl ? embed?.toolsSlot ?? null : null;
  const toolsOn = wide || !!toolsSlot;
  useEffect(() => {
    if (figure === null) return;
    if (lastFigure.current !== null && lastFigure.current !== figure) onFigureChange?.();
    lastFigure.current = figure;
  }, [figure, onFigureChange]);
  // The Jobs page: its rings' All Time also swaps the month's lists for the
  // job's whole history, read-only (AllTimeLists).
  const [ringScope, setRingScope] = useState<"month" | "job">("month");
  const allTime = !!embed && ringScope === "job";
  // The Jobs page's headline also says how much of the customer's deposit is
  // left (owner, 2026-11-02) — the Deposit card's own ledger (/api/deposits).
  const [depositLeft, setDepositLeft] = useState<{ left: number; deposit: number } | null>(null);
  // …and, under Job to date, what the client has been invoiced, with tax — so
  // cost to date and billed to date sit together (owner, 2026-11-02).
  const [invoiced, setInvoiced] = useState<number | null>(null);
  useEffect(() => {
    if (!embed || !jobId) return;
    let alive = true;
    fetch(`/api/deposits?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const l = j?.ledger;
        if (alive && typeof j?.invoicedTotal === "number") setInvoiced(j.invoicedTotal);
        if (alive && l?.hasDeposit && typeof l.left === "number") setDepositLeft({ left: l.left, deposit: l.deposit });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [embed, jobId]);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);




  // The Tracking Sheet push is its own button in the closing row, never a step
  // inside Save. It still needs target resolution and result state held HERE
  // the way /stage drives TrackingSheetSync, rather than the self-contained
  // TrackingSheetSyncFor, so a result outlives whatever the office does next.
  const { can, role } = useAccess();
  const canTrack = can("tracking-sheet");
  const canApprove = can("bill-approve");
  // Heavy bill writes (views.ts "bill-manage"); a lead codes lines only.
  const canManage = can("bill-manage");
  // Admin-only: the tracking-sheet-vs-JobTread gap panel in the budget rail
  // reads /api/historical-cost, which carries the same view gate.
  const canSheetGap = can("historical-cost");
  // The job's tracking sheet and the last push into it — ./useTrackingPush.
  const { trackingTarget, trackingChecked, trackingSync, setTrackingSync, trackingBusy, autoSyncAt, pinnedYm } = useTrackingPush({
    canTrack,
    jobId,
    ym,
  });

  // ---- pre-send check (the invoice review's checks, on this job) — ./usePreSendCheck
  const { preSend, preSendRunning, runPreSend, recheck, clear, unclear } = usePreSendCheck({ jobId, ym });
  /**
   * The check runs on every month load — the open, and the re-read after each
   * save — instead of behind a button (Phase 6). A load that lands while a
   * check is still going queues one more run, not one per load: the route
   * reads the whole job and the rate limit is the cost.
   */
  const canCheck = can("invoice-review");
  const checkQueued = useRef(false);
  useEffect(() => {
    if (!canCheck || !jobId || !data) return;
    if (preSendRunning) checkQueued.current = true;
    else runPreSend();
    // `data` is the trigger: a new payload is a new load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, canCheck, jobId]);
  useEffect(() => {
    if (preSendRunning || !checkQueued.current) return;
    checkQueued.current = false;
    runPreSend();
  }, [preSendRunning, runPreSend]);

  // The budget column's screen state (search, folds, hide) — ./useRailView.
  const {
    codeQuery,
    setCodeQuery,
    collapsedDivs,
    setCollapsedDivs,
    railCollapsed,
    setRailCollapsed,
    railHidden,
    toggleRailHidden,
    headroomMostLeft,
    setHeadroomMostLeft,
  } = useRailView();
  // ---- time coding: state and handlers live in ./useTimeCoding ---------------
  const leafById = useMemo(() => {
    const m = new Map<string, BudgetItem>();
    for (const b of data?.budget ?? []) m.set(b.id, b);
    return m;
  }, [data]);
  const {
    timeBlockOpen,
    setTimeBlockOpen,
    openTimeId,
    setOpenTimeId,
    addTimeOpen,
    setAddTimeOpen,
    timeSelected,
    setTimeSelected,
    timeStaged,
    setTimeStaged,
    timeEdits,
    setTimeEdits,
    timeTouched,
    timeLeafOf,
    timeCodeOf,
    monthTime,
    monthTimeTotal,
    monthTimeHours,
    timeFilters,
    timeSelectedEntries,
    stageTimeSelection,
    stageTimeEdit,
    stageTimeType,
    timeTypeOf,
    undoTimeStage,
    toggleTimeFlag,
    markTimeApproved,
    openTime,
    timeCodeOptions,
  } = useTimeCoding({
    data,
    setData,
    jobId,
    ym,
    leafById,
    onStaged: () => setSyncMsg(null),
  });

  /**
   * The month's time in the labor card's own shape (src/app/labor/JobCard.tsx,
   * the SAME card the Labor page draws). A staged recode shows under the code
   * it moves to, as the old list did.
   */
  const laborCardEntries = useMemo<LaborEntry[]>(() => {
    const names = new Map(timeFilters.present.codes.map((c) => [c.number, c.name]));
    return timeFilters.visible
      .map((t) => {
        const code = timeCodeOf(t);
        return {
          ...t,
          date: orgParts(t.startedAt).date,
          userId: t.userId ?? "",
          endedAt: t.endedAt ?? null,
          hourlyRate: t.hours ? t.cost / t.hours : 0,
          code,
          codeName: code === t.code ? t.codeName : (names.get(code) ?? ""),
          costItemId: timeLeafOf(t) || null,
          jobId,
          jobName: "",
          flagged: (t as { flagged?: boolean }).flagged,
        };
      })
      .sort(inCardOrder);
  }, [timeFilters.visible, timeFilters.present.codes, timeCodeOf, timeLeafOf, jobId]);
  const [approvingTime, setApprovingTime] = useState("");
  async function approveTime(id: string) {
    setApprovingTime(id);
    try {
      const err = await saveApproval(id);
      if (err) setSyncMsg({ tone: "error", text: err });
      else markTimeApproved([id]);
    } finally {
      setApprovingTime("");
    }
  }

  // ---- derived: bills + their lines ---------------------------------------
  // Declared here, ABOVE taxDirty: taxDirty runs during render and calls
  // billTax, and a `const` read before its line throws (it crashed the board
  // whenever a sales-tax figure was staged).
  // Codeable lines per bill, with the 88 80 00 sales-tax line taken OUT — it is
  // not something the office codes, and leaving it in would let a tax amount be
  // edited as if it were a material line. `taxByDoc` keeps what each one carried.
  const { linesByDoc, taxByDoc } = useMemo(() => splitLinesByDoc(data?.lines ?? []), [data]);

  /**
   * A bill's sales tax: its 88 80 00 line plus any legacy `nonRecoverableTax`.
   * Summed, not preferred, so a bill halfway through the migration reports all
   * of its tax. Exactly one of the two is non-zero in practice.
   */
  const billTax = useCallback(
    (b: { id: string; nonRecoverableTax?: number } | undefined | null) => billTaxOf(taxByDoc, b),
    [taxByDoc],
  );

  const taxDirty = isTaxDirty(taxEdits, data?.bills, billTax);
  /** The staged structural edits — delete, add, buyback, void. One save rule
   *  (Phase 6): they change money, so they wait for Save Changes too. */
  const lineOps = useLineOps();
  const dirty =
    staged.size > 0 ||
    timeStaged.size > 0 ||
    Object.keys(timeEdits).length > 0 ||
    Object.keys(edits).length > 0 ||
    taxDirty ||
    Object.keys(typeEdits).length > 0 ||
    combinePending !== null ||
    lineOps.count > 0;
  /** Everything Sync would write, for the toolbar's chip. A staged merge counts
   *  as one change however many lines it folds together — it is one decision. */
  const stagedCount =
    staged.size +
    timeTouched.size +
    Object.keys(typeEdits).length +
    (combinePending ? 1 : 0) +
    lineOps.count;
  // Still worth a prompt — leaving means the coding hasn't reached JobTread —
  // but it no longer says "lose them", because it isn't true any more: the
  // autosave below has already put the work somewhere it survives (see
  // src/lib/codingDraft.ts). The dialog is now a reminder, not the safety net.
  useUnsavedChanges(
    dirty,
    "You have staged coding changes that haven't been synced to JobTread. They'll be saved and offered back when you return — leave now?",
  );

  // ---- durable drafts — saved, offered back and reconciled in ./useCodingDraft
  const { draftKey, restoreMsg, setRestoreMsg, restoreStartedRef, autosaveArmedRef } = useCodingDraft({
    jobId,
    ym,
    loading,
    data,
    staged,
    setStaged,
    edits,
    setEdits,
    taxEdits,
    setTaxEdits,
    timeStaged,
    setTimeStaged,
    timeEdits,
    setTimeEdits,
    typeEdits,
    setTypeEdits,
  });

  // The month load — one read, and what it does to staged work — ./useMonthLoad.
  const load = useMonthLoad({
    jobId,
    ym,
    shownKey,
    setLoading,
    setRefreshing,
    setError,
    setData,
    setStaged,
    setEdits,
    setTaxEdits,
    setTypeEdits,
    setTimeStaged,
    setTimeEdits,
    setTimeSelected,
  });

  /**
   * Load the billing summary when Summary mode is open. `data` is a real
   * dependency, not a refresh hack: the summary describes the same month the
   * board has just loaded, so it waits for that load and re-runs after one —
   * which is also what refreshes it after a Sync writes new coding to JobTread.
   */
  useEffect(() => {
    if (mode !== "summary" || !jobId || !data) return;
    let alive = true;
    (async () => {
      setSummaryLoading(true);
      setSummaryError("");
      try {
        const [y, m] = ym.split("-").map(Number);
        const p = new URLSearchParams({ jobId, year: String(y), month: String(m) });
        p.set("includeInvoiced", "1");
        p.set("includeDrafts", "1");
        const res = await fetch(`/api/stage?${p.toString()}`);
        const j = await res.json();
        if (!alive) return;
        if (res.ok) {
          setSummary({
            customer: j.customer ?? null,
            job: j.job,
            lines: j.lines ?? [],
            total: j.total ?? 0,
            invoice: j.invoice,
          });
        } else {
          setSummaryError(j.error ?? "Couldn't load the billing summary");
        }
      } catch (e) {
        if (alive) setSummaryError(e instanceof Error ? e.message : "Network error");
      } finally {
        if (alive) setSummaryLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, jobId, ym, data]);

  // Returning from a bill's detail page (mobile) lands here with a `#bill-<id>`
  // hash naming the bill that was tapped. The list renders async, so the browser
  // can't do the hash scroll itself — do it once the bills are on screen, which
  // drops you back at your exact spot. Guarded so it fires only on that first
  // load, not on every later data refresh.
  const didHashScroll = useRef(false);
  useEffect(() => {
    if (loading || !data || didHashScroll.current) return;
    const hash = window.location.hash;
    if (!hash.startsWith("#bill-")) return;
    const el = document.getElementById(hash.slice(1));
    if (el) {
      didHashScroll.current = true;
      el.scrollIntoView({ block: "center" });
    }
  }, [loading, data]);

  // ---- derived: coding targets -------------------------------------------

  const leavesByCode = useMemo(() => {
    const m = new Map<string, BudgetItem[]>();
    for (const b of data?.budget ?? []) {
      const arr = m.get(b.number) ?? [];
      arr.push(b);
      m.set(b.number, arr);
    }
    return m;
  }, [data]);

  /** The leaf a line currently points at, staged edits winning. */
  const leafOf = useCallback(
    (l: JobBillLine) => staged.get(l.id) ?? l.jobCostItemId ?? "",
    [staged],
  );

  /** The cost code a line currently sits under, staged edits winning. */
  const codeOf = useCallback(
    (l: JobBillLine) => {
      const leaf = leafOf(l);
      return leafById.get(leaf)?.number ?? l.code;
    },
    [leafOf, leafById],
  );

  // ---- derived: headroom per cost code ------------------------------------
  const headroom = useMemo(
    () =>
      buildHeadroom({
        divisions: data?.costDetail?.divisions ?? [],
        leavesByCode,
        lines: data?.lines ?? [],
        timeEntries: data?.timeEntries ?? [],
        codeOf,
        timeCodeOf,
      }),
    [data, codeOf, timeCodeOf, leavesByCode],
  );

  /**
   * cost code → its JobTread budget, for the admin sheet-vs-JobTread panel.
   * Taken off `headroom` rather than re-fetched, so the panel compares the
   * sheet against the same budget the rail under it draws.
   */
  const budgetByCode = useMemo(
    () => new Map([...headroom.values()].map((h) => [h.code, h.budget])),
    [headroom],
  );

  /**
   * The cost rings' JOB-TO-DATE scope — the SAME `headroom` map the budget rail
   * draws, so the rings cannot disagree with the rail beside them and a staged
   * recode moves a slice the moment you drop a line. Bills folds drafts in,
   * matching `usedOf`: on this page a draft is coded money, it is just not
   * committed yet. Codes with no cost at all sit out, so the rings never carry
   * a legend of zeroes.
   */
  const costDonutRows = useMemo<CostDonutRow[]>(() => jobRingRows(headroom), [headroom]);

  /**
   * …and the rings' SELECTED-MONTH scope, which is the one they open on. Built
   * from the month's own bill lines and time entries rather than sliced out of
   * `headroom`, because `headroom` is job-to-date by construction — it starts
   * from `costDetail`, which has no month in it.
   *
   * Coded through `codeOf`/`timeCodeOf`, the same staged-aware readers the rail
   * and every drill-down use, so a drag moves a slice here too. Bills counts
   * every line in the month, draft and committed alike: the board always loads
   * the month with `includeDrafts` and `includeInvoiced` on, and on this page a
   * draft is coded money. Names come off `headroom` first so a code reads the
   * same in both scopes, with the line's own `codeName` as the fallback for a
   * code that never reached the budget.
   */
  const costDonutMonthRows = useMemo<CostDonutRow[]>(
    () =>
      monthRingRows({
        lines: data?.lines ?? [],
        timeEntries: data?.timeEntries ?? [],
        codeOf,
        timeCodeOf,
        headroom,
      }),
    [data, codeOf, timeCodeOf, headroom],
  );

  // Labor-only codes count: a code with hours but no budget and no bills is
  // over budget by definition, and hiding it would hide that.
  const railRows = useMemo(() => railRowsOf(headroom, codeQuery), [headroom, codeQuery]);

  /**
   * The rail, grouped into collapsible CSI divisions. A division's figures are
   * the sum of its codes', so a collapsed division still says whether there's
   * room in it — otherwise collapsing would hide the answer you came for.
   */
  const railGroups = useMemo(() => railGroupsOf(railRows), [railRows]);

  /**
   * The tightest cost codes, for the phone's headroom rail.
   *
   * The full rail is a desktop instrument — 24-odd codes you scan while dragging
   * — and on a phone it's collapsed behind a tap, which in practice meant the
   * budget simply wasn't visible on the device the month gets reviewed on. This
   * is the answer to the question you actually have there ("what am I about to
   * run out of?"): every code with a real budget, fewest DOLLARS left first.
   *
   * Ranked by dollars, not by percent of budget. A percentage put a $400 code
   * $250 over ahead of a $60,000 code $9,000 over, which is the wrong end of the
   * list to be looking at — the money is what has to be covered, and a small
   * code's big percentage is usually a rounding decision. Codes with no budget
   * are still excluded: the card divides by the budget for its bar and its
   * percentage, and an unbudgeted code would sit at the front forever.
   *
   * Reversed, it answers the OTHER question — "where do I still have room?" —
   * so it flips the whole list before taking the eight, rather than reading the
   * same eight backwards. The cards you get are different ones.
   */
  const tightestCodes = useMemo(
    () => tightestCodesOf(railRows, headroomMostLeft),
    [railRows, headroomMostLeft],
  );

  const toggleDiv = (code: string) =>
    setCollapsedDivs((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  // Start every division rolled up so the rail opens as a scannable index of
  // divisions rather than a wall of codes — expand the ones you're working in.
  // Seed once, when the job's data first arrives (railGroups is empty until
  // then); after that the user's toggles own the state, so we don't re-collapse.
  const didSeedCollapse = useRef(false);
  useEffect(() => {
    if (didSeedCollapse.current || railGroups.length === 0) return;
    didSeedCollapse.current = true;
    setCollapsedDivs(new Set(railGroups.map((g) => g.code)));
  }, [railGroups, setCollapsedDivs]);


  /**
   * Splitting Sunset off is a VIEW convenience and nothing more. Every budget
   * figure on the page (rail meters, per-bill chips, remaining, the
   * committed/draft split) reads `data.lines` / `data.bills` in full above, so
   * the split below never changes a number — only which pane a bill is listed
   * in.
   */
  const sunsetDocIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of data?.bills ?? []) if (isSunsetVendor(b.vendor)) s.add(b.id);
    return s;
  }, [data]);

  // The by-bill list, split in two: everything else in the main list, Sunset in
  // its own collapsible pane at the bottom.
  /**
   * The cost code the bill list is narrowed to, or null for the whole month.
   * Set by clicking a ring slice or its legend row — the rings answer "what is
   * this month made of", and the obvious next question is "show me those". It
   * carries a list of CODES rather than one, because the grey "Other" arc
   * stands for every code the ring folded away.
   */
  /** The bills list's Reviewed filter: "" all · "yes" · "no". */
  const [billReviewed, setBillReviewed] = useState<"" | "yes" | "no">("");
  const [billCodeFilter, setBillCodeFilter] = useState<{
    key: string;
    label: string;
    codes: string[];
    /** The ring slice's own colour, when the pick came from the ring — it is
     *  what ties the banner below to the arc that set it. */
    color?: string;
  } | null>(null);
  // The Labor block's filter and sort panels start folded; the icons open them.
  const [laborFilterOpen, setLaborFilterOpen] = useState(false);
  const [laborSortOpen, setLaborSortOpen] = useState(false);

  /**
   * The month's bills, narrowed to the picked codes. A bill is IN when any of
   * its lines is coded there — reading a code's bills means the whole bill, not
   * the one line that touched it, because the rest of that bill is the context
   * for why it did. Staged recodes count, through `codeOf`, so a line dragged
   * onto the picked code joins the list before Save.
   */
  const filteredBills = useMemo(() => {
    const all = (data?.bills ?? []).filter(
      (b) => !billReviewed || Boolean(b.reviewed) === (billReviewed === "yes"),
    );
    if (!billCodeFilter) return all;
    const want = new Set(billCodeFilter.codes);
    const keep = new Set<string>();
    for (const l of data?.lines ?? []) if (want.has(codeOf(l))) keep.add(l.docId);
    return all.filter((b) => keep.has(b.id));
  }, [data, billCodeFilter, billReviewed, codeOf]);

  /**
   * The cost codes this month's bills actually touch, for the list's own
   * dropdown — the twin of the labor list's "Cost code" select, so the two
   * lists are narrowed the same way. Read off the lines through `codeOf`, so a
   * staged recode moves a bill between options before Save. "" is the uncoded
   * bucket and is offered as its own row, because "which of these is still
   * uncoded" is the question the queue exists for.
   */
  const billCodeOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const l of data?.lines ?? []) {
      const code = codeOf(l);
      if (!seen.has(code)) seen.set(code, headroom.get(code)?.name || l.codeName || "");
    }
    return [...seen.entries()]
      .map(([number, name]) => ({ number, name }))
      .sort((a, b) => (a.number || "\uffff").localeCompare(b.number || "\uffff"));
  }, [data, codeOf, headroom]);

  const nonSunsetBills = useMemo(
    () => filteredBills.filter((b) => !sunsetDocIds.has(b.id)),
    [filteredBills, sunsetDocIds],
  );
  const sunsetBills = useMemo(
    () => filteredBills.filter((b) => sunsetDocIds.has(b.id)),
    [filteredBills, sunsetDocIds],
  );
  /** The two panes read end to end — the order a person works down the page,
   *  and so the order "the next bill" means after an approve. */
  const orderedBills = useMemo(
    () => [...nonSunsetBills, ...sunsetBills],
    [nonSunsetBills, sunsetBills],
  );
  // THE CARD OPENS IN THE CURRENT WINDOW (owner, 2026-11-30). The coding
  // column is sticky from xl, so the open bill stays put while the list beside
  // it scrolls with the page. Opening a bill or a time entry never scrolls the
  // page (it used to jump to the top); the pin holds the card once the page
  // scrolls past it. `stickyTop` clears the app header AND, on the Jobs
  // Hub from `pad` up, the pinned job name; measured on open only.
  const [stickyTop, setStickyTop] = useState(0);
  const scrollToWorkbench = useCallback(() => {
    const col = codingColRef.current;
    if (!col || !col.offsetParent) return 0;
    const top = chromeBottom() + 8;
    setStickyTop(top);
    return top;
  }, []);
  useLayoutEffect(() => {
    if (openDocId || openTimeId) scrollToWorkbench();
  }, [openDocId, openTimeId, scrollToWorkbench]);

  // Previous / next through the list, in the order it reads down the page.
  // The column is pinned, so the card and its buttons stay put on screen.
  const openIndex = orderedBills.findIndex((b) => b.id === openDocId);
  const stepBill = (dir: 1 | -1) => {
    const next = orderedBills[openIndex + dir];
    if (!next) return;
    if (sunsetDocIds.has(next.id)) setSunsetBlockOpen(true);
    driveMainWindowToDoc(jobId, next.id);
    setOpenTimeId(null);
    setOpenDocId(next.id);
  };
  // Up / Down arrows step the open bill, the same as Previous / Next. They
  // stand down while a field, a menu or a dialog has the keyboard, so a
  // select or a text box still uses its own arrows.
  const stepBillRef = useRef(stepBill);
  stepBillRef.current = stepBill;
  useEffect(() => {
    if (!openDocId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, select, textarea, [contenteditable='true'], [role='dialog'], [role='listbox']")) return;
      e.preventDefault();
      stepBillRef.current(e.key === "ArrowUp" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openDocId]);

  const sunsetTotal = useMemo(() => billsCostTotal(sunsetBills), [sunsetBills]);
  const nonSunsetTotal = useMemo(
    () => billsCostTotal(nonSunsetBills),
    [nonSunsetBills],
  );

  // Approving bills — one, or every draft on screen — lives in ./useBillApproval.
  const {
    approveOpen,
    setApproveOpen,
    approving,
    approveMsg,
    setApproveMsg,
    draftBills,
    approvalTarget,
    approveOneBill,
    approveDraftBills,
  } = useBillApproval({ data, dirty, orderedBills, setOpenDocId, load });
  /** Nothing left to approve: the month HAS bills and not one of them is still
   *  a draft. That is the moment the row's action stops being "approve these"
   *  and becomes "create the invoice". A month with no bills at all is not
   *  approved, it is empty — so it keeps the (disabled) Approve button. */
  const allApproved = (data?.bills?.length ?? 0) > 0 && draftBills.length === 0;
  /** The Tools bar's Approve All also approves the month's labor (owner, 2026-12-08):
   *  every finished, unapproved entry. A running entry has no hours to approve yet. */
  const [approveWithLabor, setApproveWithLabor] = useState(false);
  const [laborApproving, setLaborApproving] = useState(false);
  const laborToApprove = useMemo(
    () => monthTime.filter((t) => !t.isApproved && t.endedAt !== null),
    [monthTime],
  );
  const approveAll = async () => {
    if (approveWithLabor && laborToApprove.length > 0) {
      setLaborApproving(true);
      try {
        const r = await fetch("/api/labor-review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ approvals: laborToApprove.map((t) => t.id) }),
        });
        const j = await r.json();
        if (j.error) setApproveMsg({ tone: "error", text: `Labor: ${j.error}` });
        else if (j.previewed) toast(j.message ?? "Writes are off. No labor was approved.");
        else {
          const done = (j.approved ?? []) as { id: string; ok: boolean; error?: string }[];
          const ok = done.filter((x) => x.ok).map((x) => x.id);
          const failed = done.filter((x) => !x.ok);
          if (ok.length > 0) markTimeApproved(ok);
          if (failed.length > 0)
            setApproveMsg({
              tone: "error",
              text: `Labor: ${ok.length} of ${done.length} approved. ${failed.length} failed: ${failed[0].error ?? "unknown error"}`,
            });
          else toast(`Approved ${ok.length} time ${ok.length === 1 ? "entry" : "entries"}.`);
        }
      } catch (e) {
        setApproveMsg({ tone: "error", text: `Labor: ${e instanceof Error ? e.message : "Failed to approve"}` });
      } finally {
        setLaborApproving(false);
      }
    }
    if (draftBills.length > 0) await approveDraftBills();
    else setApproveOpen(false);
  };
  /** Does the bottom action row carry an Approve button? It needs the role AND a
   *  loaded month — the check button beside it needs neither. */
  const showApprove = canApprove && !!data && !loading && !closed;
  /** The reconcile banner reads green: an invoice already holds the whole
   *  month, so "Create Invoice in JobTread" would only raise a duplicate. */
  const reconReady = !!recon && reconStatus(recon).good;
  // The month's draft client invoice, once one holds any of its bills or time:
  // it is updated in place (same number), never created a second time.
  const draftInvoice = recon?.invoices.find((i) => i.status === "draft") ?? null;

  // Does that draft still hold what the month's bills and labor say? Checked
  // each time the month loads, so an edit here or in JobTread shows at once:
  // the bills and entries that are off carry a tag, and the reason sits by
  // Update draft invoice (src/lib/invoiceDrift.ts). Office and admin only.
  const checksDrift = canManage && (role === "admin" || role === "office");
  // An invoice dated this month that carries open bills and labor but none of
  // the links (a clone made in JobTread): offer Connect, not Create, which
  // would bill them a second time (owner, 2026-12-13).
  const connectable = useConnectable(
    jobId,
    ym,
    checksDrift && !!recon && !reconReady && !draftInvoice && toBeInvoiced(recon) > 0.005,
    reconNonce,
  );
  const [invoiceDrift, setInvoiceDrift] = useState<InvoiceDrift | null>(null);
  const onInvoiceDrift = embed?.onInvoiceDrift;
  useEffect(() => {
    if (!checksDrift || !draftInvoice || !data || loading) {
      setInvoiceDrift(null);
      return;
    }
    let alive = true;
    fetch("/api/invoice-draft/drift", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, ym, invoiceId: draftInvoice.id }),
    })
      .then((r) => r.json())
      .then((j) => {
        if (!alive || j?.error) return;
        setInvoiceDrift(j.drift ?? null);
        onInvoiceDrift?.();
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [checksDrift, draftInvoice?.id, data, loading, jobId, ym, onInvoiceDrift]); // eslint-disable-line react-hooks/exhaustive-deps
  const driftMarks = useMemo(() => {
    const of = (ms: InvoiceDrift["bills"]) =>
      Object.fromEntries(ms.map((m) => [m.id, { reason: m.reason, text: `${m.label}: ${m.why}` } satisfies RowMark]));
    return { bills: of(invoiceDrift?.bills ?? []), time: of(invoiceDrift?.time ?? []) };
  }, [invoiceDrift]);

  /**
   * What a cost code has left, for the chip on every row. Unlike Labor Review's,
   * this counts DRAFT bills — the board loads them, and a code with open drafts
   * genuinely has less room than that page can see.
   */
  const timeHeadroomFor = useCallback(
    (code: string): CodeHeadroom | null => timeHeadroomOf(headroom, code),
    [headroom],
  );

  const openBill = data?.bills.find((b) => b.id === openDocId) ?? null;

  // The open bill's Needs review flag and note — ./useBillReview
  const {
    review,
    saveReview,
    setReview,
  } = useBillReview({
    data,
    load,
    openDocId,
  });
  // The ✍ chip: bills whose invoice is handwritten — ./useHandwriting
  const handwritten = useHandwriting(
    (data?.bills ?? []).filter((b) => b.fileCount !== 0).map((b) => b.id),
  );
  const openLines = openDocId ? (linesByDoc.get(openDocId) ?? []) : [];

  // Tax is staged the same way as edits/staged (keyed by docId, not line id) —
  // nothing writes until Sync. Previewed here so the total/subtotal below move
  // live as the office types, same as bill/[docId]'s tax field.
  const openStoredTax = billTax(openBill);
  const openTaxEdit = openBill ? taxEdits[openBill.id] : undefined;
  const openTaxView = taxViewOf(openTaxEdit, openStoredTax);

  /** De-taxed display values + the whole-bill payload for the open bill. */
  const openMath = useMemo(
    () =>
      billLineMath({
        lines: openLines,
        storedTax: openStoredTax,
        legacyTaxField: openBill?.nonRecoverableTax ?? 0,
        taxView: openTaxView,
        status: openBill?.status,
        edits,
        picked: Object.fromEntries(staged),
        budget: data?.budget ?? [],
      }),
    [openLines, openBill, openStoredTax, openTaxView, edits, staged, data],
  );

  // The open bill's line actions: code all, merge, delete, add, buy back — ./useLineEdits
  const {
    addLine,
    addLineMsg,
    addLineSaving,
    addingLine,
    anyCombinable,
    applyCodeToAll,
    bulkCode,
    buybackId,
    buybackLineById,
    splitBill,
    canCombine,
    cancelCombine,
    combineCodeSet,
    combineHasEdit,
    combineMsg,
    combineRows,
    combineSelected,
    combining,
    deleteLineById,
    deleteLineMsg,
    deletingLineId,
    isCombinable,
    newLine,
    setAddLineMsg,
    setAddingLine,
    setBulkCode,
    setCombineMsg,
    setCombining,
    setNewLine,
    toggleCombineSel,
  } = useLineEdits({
    lineOps,
    data,
    edits,
    leafOf,
    load,
    openBill,
    openDocId,
    openLines,
    openMath,
    openTaxView,
    setCombinePending,
    setEdits,
    setStaged,
    setSyncMsg,
  });

  // ---- filing: which month the bill bills in, and which job it belongs to ---
  // Ported from the bill page's Filing card so a bill can be finished without
  // leaving the board. Both WRITE immediately — they're filing facts read off
  // the document, not "try it and see" coding choices — and both can take the
  // bill off this board entirely, which is why their success is reported in the
  // page-level banner (the drawer they were pressed in is gone by then) and
  // only their errors stay in the card.

  /** True when the open bill carries coding work that hasn't been synced yet. */
  const openBillDirty = openLines.some((l) => staged.has(l.id) || edits[l.id] !== undefined);

  // The open bill's own fields (billing month, due date, type, bill number, job) — ./useBillFields
  const {
    billNumberDraft,
    billNumberSaving,
    changeVendor,
    dueDateSaving,
    filingMsg,
    monthSaving,
    reassignJob,
    saveBillNumber,
    setBillNumberDraft,
    setBillingMonth,
    setDueDate,
    stageBillType,
  } = useBillFields({
    jobId,
    load,
    openBill,
    openBillDirty,
    openDocId,
    setData,
    setOpenDocId,
    setSyncMsg,
    setTypeEdits,
    startBillMove,
    ym,
  });

  // The open bill's scanned invoice, remembered per bill — ./useBillFiles
  const {
    files,
    filesLoading,
  } = useBillFiles({
    openDocId,
  });

  /**
   * The "by cost code" lanes. Within a lane, lines belonging to the SAME bill
   * collapse into one draggable stack — a bill that split three ways across a
   * code reads as one thing you can move, with a ×3 badge, not three identical
   * chips.
   */
  const laneRows = useMemo(
    () => laneRowsOf(data?.lines ?? [], data?.bills ?? [], codeOf, headroom),
    [data, codeOf, headroom],
  );

  /**
   * Options for the coding dropdown — every non-labor budget leaf on the job.
   * Labor leaves are filled by time entries, not vendor bills, so they aren't
   * valid coding targets here.
   */
  const codeOptions: Option[] = useMemo(
    () =>
      (data?.budget ?? [])
        .filter((b) => (b.costType ?? "").trim().toLowerCase() !== "labor")
        .map((b) => ({
          id: b.id,
          number: b.number,
          name: b.name,
          detail: b.detail,
          costType: b.costType,
          cost: b.cost,
        })),
    [data],
  );

  const stageLine = useCallback((lineId: string, leafId: string, originalLeafId: string | null) => {
    setStaged((prev) => {
      const next = new Map(prev);
      if (leafId === (originalLeafId ?? "")) next.delete(lineId);
      else next.set(lineId, leafId);
      return next;
    });
    setSyncMsg(null);
  }, []);


  /**
   * The Assistant-local "reviewed" flag — not a JobTread write, so it works
   * regardless of the write gate. Optimistic: the tag flips immediately and the
   * request is best-effort, same as the bill page.
   */
  const toggleReviewed = async (docId: string, reviewed: boolean) => {
    const after = (data?.bills ?? []).map((b) => (b.id === docId ? { ...b, reviewed } : b));
    embed?.onAllReviewed?.(jobId, after.length > 0 && after.every((b) => b.reviewed));
    setData((d) =>
      d ? { ...d, bills: d.bills.map((b) => (b.id === docId ? { ...b, reviewed } : b)) } : d,
    );
    try {
      await fetch("/api/bill-reviewed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, reviewed }),
      });
    } catch {
      /* best-effort */
    }
  };

  /**
   * Everything the shared coding card needs, assembled from the state this
   * board already holds. The card's MARKUP lives in BillCodingCard.tsx and is
   * rendered identically by the needs-coding queue — read that file before
   * changing what the card shows.
   */
  const codingCtl: CodingCardCtl = {
    // Embedded (the Jobs page) the card goes without its caption and the
    // Previous / Next row over it (owner, 2026-11-01).
    hideLabel: Boolean(embed),
    actionsBar: wide,
    step:
      wide && openIndex >= 0
        ? {
            prev: openIndex > 0 ? () => stepBill(-1) : undefined,
            next: openIndex < orderedBills.length - 1 ? () => stepBill(1) : undefined,
          }
        : undefined,
    // The board is one job, so its Phase answers for every bill on it.
    // A staged type shows as the bill's type until Save writes it.
    bill: openBill
      ? {
          ...openBill,
          jobPhase: data?.job?.phase ?? "",
          ...(typeEdits[openBill.id] && {
            name: typeEdits[openBill.id],
            qboDocumentType: typeEdits[openBill.id] === "Expense" ? "purchase" : "bill",
          }),
        }
      : openBill,
    lines: openLines,
    math: openMath,
    jobId,
    c,
    writes: canWrite,
    manage: canManage,
    codeOptions,
    leafOf,
    codeOf,
    stageLine,
    staged,
    // The board's headroom carries labor and this month's drafts as well as
    // committed spend, which is why the card asks for a number rather than
    // computing one from a budget it can't see.
    remainingFor: (code) => remainingForCode(headroom, code),
    bulkCode,
    setBulkCode,
    applyCodeToAll,
    edits,
    // Coding here is STAGED — nothing reaches JobTread until Sync — so a line
    // edit also clears the last sync result, which no longer describes what is
    // on screen.
    setLineEdit: (lineId, patch) => {
      setEdits((prev) => ({ ...prev, [lineId]: { ...prev[lineId], ...patch } }));
      setSyncMsg(null);
    },
    taxEdit: openTaxEdit ?? null,
    storedTax: openStoredTax,
    taxView: openTaxView,
    setTax: (v) => {
      if (openBill) setTaxEdits((p) => ({ ...p, [openBill.id]: v }));
    },
    toggleReviewed,
    setDueDate: (d) => void setDueDate(d),
    dueDateSaving,
    setBillType: stageBillType,
    review: {
      flagged: review.flagged,
      note: review.note,
      setNote: (v) => setReview((p) => ({ ...p, note: v })),
      save: (flagged) => void saveReview(flagged),
      saving: review.saving,
      msg: review.msg,
      by: review.by,
      at: review.at,
    },
    approveBill: canApprove ? approveOneBill : undefined,
    approvingBill: approving,
    // An admin's Delete is STAGED like every other money edit; Save writes
    // /api/delete-bill and the re-read drops the bill (it is gone).
    lineOps: lineOps.view,
    stageVoid: () => {
      if (openBill) lineOps.toggleVoid(openBill.id, openBill.label);
    },
    approveBlocked: dirty ? "Save staged coding changes to JobTread first" : null,
    isCombinable,
    anyCombinable,
    combineSelected,
    toggleCombineSel,
    combineCodeSet,
    combineHasEdit,
    canCombine,
    combining,
    combineRows,
    combineMsg,
    combinePending,
    cancelCombine,
    buybackId,
    buybackLineById,
    splitBill,
    deletingLineId,
    deleteLineById,
    deleteLineMsg,
    addingLine,
    setAddingLine,
    newLine,
    setNewLine,
    addLine,
    addLineSaving,
    addLineMsg,
    setAddLineMsg,
    files,
    filesLoading,
    billNumberDraft,
    setBillNumberDraft,
    saveBillNumber,
    billNumberSaving,
    monthOptions: billingMonths(),
    setBillingMonth,
    monthSaving,
    reassignJob,
    changeVendor,
    reassigning: billMove.isMoving(openDocId ?? ""),
    filingMsg,
  };

  const revertAll = () => {
    setStaged(new Map());
    setTimeStaged(new Map());
    setTimeEdits({});
    setTimeSelected(new Set());
    setEdits({});
    setTaxEdits({});
    setTypeEdits({});
    setCombinePending(null);
    setCombineMsg("");
    lineOps.clear();
    setSyncMsg(null);
    setRestoreMsg(null);
    // Revert is the one place the office says "I don't want this work" — so it
    // throws the saved draft away too, on every device. Everything else keeps it.
    if (draftKey) discardDraft(draftKey);
  };


  // Which bills and hours make up a cost code's total: the drill-down and the ring hover cards — ./useCodeDrill
  const {
    codeDrill,
    contributors,
    contributorsError,
    contributorsLoading,
    donutDetail,
    drillBills,
    drillTime,
    ensureContributors,
    openCodeDrill,
    setCodeDrill,
  } = useCodeDrill({
    codeOf,
    data,
    jobId,
    leafById,
    staged,
    timeCodeOf,
  });
  // The Jobs page's All Time rings, from the same whole-job read as its All
  // Time lists, so a ring and the list under it add up to the same figure
  // (owner, 2026-11-02). Committed bills only, as that read is.
  const allTimeRingRows = useMemo<CostDonutRow[] | null>(
    () => allTimeRingRowsOf(contributors, headroom),
    [contributors, headroom],
  );
  // All Time lists the whole job, so it needs the whole-job read now, not on hover.
  useEffect(() => {
    if (allTime) ensureContributors();
  }, [allTime, ensureContributors]);

  // Drag a line or a whole bill onto a cost code — ./useLineDrag
  const {
    beginDrag,
    dragLineIds,
    dragOverCode,
    dropHandlers,
    endDrag,
    leafPicker,
    moveLinesToLeaf,
    setLeafPicker,
  } = useLineDrag({
    data,
    leavesByCode,
    setStaged,
    setSyncMsg,
  });

  // ---- save ---------------------------------------------------------------
  /**
   * Write staged coding to JobTread. THAT IS ALL IT DOES.
   *
   * It used to push the month into the Google tracking sheet in the same step.
   * The sheet push is a long Apps Script round trip against a document the
   * office also edits by hand, so riding it on every save meant a one-line
   * recode rewrote the whole sheet. It is its own button now — "Sync to
   * Tracking Sheet", in the closing row here and on the bill page.
   */
  // Save — the board's JobTread write loop — lives in ./saveCoding.
  const save = () =>
    saveCoding({
      data,
      dirty,
      setSyncing,
      setSyncMsg,
      staged,
      edits,
      linesByDoc,
      billTax,
      timeStaged,
      timeEdits,
      typeEdits,
      taxEdits,
      combinePending,
      setCombining,
      setCombineMsg,
      setCombinePending,
      lineOps,
      canManage,
      setRestoreMsg,
      draftKey,
      load,
      restoreStartedRef,
      autosaveArmedRef,
    });


  /**
   * Is the pointer ON the commit bar? On desktop the month's three closing
   * actions ride in that bar and stay hidden until it is — three buttons parked
   * over the workbench all session read as a banner, not as a foot. A
   * proximity box was tried first and fired on a cursor merely crossing the
   * corner; the bar itself is the target, so the bar's own hover is the test.
   * Touch has no pointer, so below lg those actions keep their own row under
   * the columns and this flag is never consulted.
   *
   * It sits above the no-job guard below because a hook after an early
   * return runs on some renders and not others, which is the one thing React
   * forbids.
   */
  const [barHover, setBarHover] = useState(false);
  // A touch screen 1024px+ wide (an iPad in landscape) has no hover, so the
  // commit bar never reveals the closing actions. Show the row under the
  // columns there instead, as on a phone.
  const [noHover, setNoHover] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(hover: none)");
    const on = () => setNoHover(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // ---- the check's findings: the hooks, above the no-job guard -------------
  /** The bill a finding opened, below xl — see openFindingBill. */
  const [billPopup, setBillPopup] = useState<Selection | null>(null);

  /**
   * A labor finding opens the labor list, narrowed to the person and/or cost
   * code it names, with its entries ticked — so the recode drawer is already
   * holding them. A finding naming neither (unbilled labor) ungroups the list,
   * because a ticked entry inside a shut group is a tick nobody sees.
   */
  const focusLabor = (t: LaborFocus) => {
    if (mode === "summary") setMode("bill");
    setTimeBlockOpen(true);
    timeFilters.clear();
    if (t.employee) timeFilters.setEmployees(new Set([t.employee]));
    if (t.code) timeFilters.setCode(t.code);
    if (!t.employee && !t.code) timeFilters.setGroupBy("none");
    const here = new Set(monthTime.map((x) => x.id));
    setTimeSelected(new Set(t.entryIds.filter((id) => here.has(id))));
    setOpenTimeId(null);
    requestAnimationFrame(() =>
      document.getElementById("labor-block")?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  };

  /**
   * "Check all Jobs" hands a labor finding over in the URL (findingFocus.ts).
   * Applied once, after the month's entries are on screen, then taken out of
   * the URL so a reload or a Back does not re-apply it.
   */
  const urlFocus = useRef<LaborFocus | null>(embed ? (embed.laborFocus ?? null) : readLaborFocus(params));
  useEffect(() => {
    const f = urlFocus.current;
    if (!f || !data) return;
    urlFocus.current = null;
    focusLabor(f);
    if (!embed) router.replace(`/trackingsheet?${withoutFocus(params.toString())}`, { scroll: false });
    // Fires on the first load only — the ref is spent after it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // A bill asked for from outside (a note's linked bill): open it and scroll to
  // it as soon as the month is on screen, once per request. It sits above the
  // no-job return so the hook order never changes. The `!jobId` check matters:
  // with no job the render returns before openFindingBill is defined.
  const focusBill = embed?.focusBill;
  const focusDone = useRef(0);
  const onOpenBill = embed?.onOpenBill;
  useEffect(() => onOpenBill?.(openDocId), [openDocId, onOpenBill]);
  useEffect(() => {
    if (!jobId || !focusBill || loading || !data || focusDone.current === focusBill.nonce) return;
    focusDone.current = focusBill.nonce;
    openFindingBill(focusBill.docId, focusBill.label);
    embed?.onFocusBillDone?.();
    // openFindingBill is rebuilt every render; the request's nonce is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, focusBill, loading, data]);

  // Defensive only: ClientInvoicing.tsx routes the no-job case to <AllJobs />
  // before this component ever mounts, so this is the guard for a direct render,
  // not a state the office can reach.
  if (!jobId) {
    return (
      <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
        <PageHeader title={c("page.recode.title")} />
        <EmptyState>
          {c("recode.empty.noJob")}{" "}
          <Link href="/trackingsheet" className="text-accent underline">
            {c("recode.empty.noJobLink")}
          </Link>
          .
        </EmptyState>
      </main>
    );
  }

  // Still needed by the approve-confirmation dialog below: a modal covers the
  // header, so the dialog has to name the job it is about to act on itself.
  const jobTitle = data?.job?.name ?? "";
  // The page title is the job in context — "Customer - Job" once loaded, falling
  // back to the generic page name before data arrives (or if the job carries no
  // customer). It's the JOB PICKER's closed state now: the title names the job,
  // so the title is the control that changes it. This string is only what the
  // picker reads until the jobs list resolves the same job for itself.
  const customerName = data?.job?.customer ?? "";
  const headerTitle = jobTitle
    ? customerName
      ? `${customerName} - ${jobTitle}`
      : jobTitle
    : c("page.recode.title");
  // Where the job IS, under the title. It rode in the app header while the
  // picker did; both belong to the page whose subject is one job.
  const headerAddress = data?.job ? jobAddress(data.job) : "";

  // Switching jobs stays on Tracking Sheets — same page, new subject. Empty id
  // is the "All jobs" row, which is this route with no ?jobId. `replace`, not
  // push: it's a change of subject, not a step deeper. The staged-coding guard
  // has to be asked by hand — a router call isn't an anchor click it can catch.
  /**
   * The billing month, as the desktop toolbar's control (lg up). Below lg the
   * title line carries Home's MonthPicker instead. CSS can hide a box but it
   * cannot move one between two parents, so the month renders twice and only
   * one copy is ever visible.
   */
  const monthSelect = (cls: string, id?: string) => (
    <Select
      id={id}
      value={ym}
      onChange={(e) => {
        setYm(e.target.value);
        // Into the address too, so the workspace tabs carry the month.
        setUrlParam("ym", e.target.value);
      }}
      className={cls}
      aria-label="Billing month"
    >
      {billingMonths().map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  const onPickJob = (id: string) => {
    if (id === jobId) return;
    if (!confirmLeaveIfDirty()) return;
    // The month rides along, so switching jobs keeps you in the billing period
    // you were reading rather than snapping back to the current one.
    const month = `ym=${encodeURIComponent(ym)}`;
    router.replace(
      id ? `/trackingsheet?jobId=${encodeURIComponent(id)}&${month}` : `/trackingsheet?${month}`,
    );
  };

  // One bill's card, shared by the main by-bill list and the Sunset pane — both
  // render exactly the same row, so the drag, drawer and detail-link behaviour
  // stays identical whichever list a bill sits in.
  const renderBillCard = (b: BillRef) => {
    const lines = linesByDoc.get(b.id) ?? [];
    const { codes, movedHere } = billCodeAmounts(lines, codeOf, staged);
    const isOpen = openDocId === b.id;
    const stripe = billInvoiceState({ ...b, paid: billPaidState(b) === "paid" });
    // On a phone this page is read-only and the coding drawer is
    // hidden, so a tapped bill opens its full detail page instead of
    // the (invisible) drawer. `from=recode` + `ym` + the `#bill-…`
    // anchor let its back arrow return to this exact spot.
    const openBillDetail = () => openBillInPlace(b.id);
    // Ordinary state — what stage the bill is at, whether it's paid, whether
    // anyone has been through it — reads as one quiet line of text. It used to
    // be six or seven coloured pills per bill, and once "uninvoiced" (the
    // normal case, on most rows) shouted as loudly as "needs review", none of
    // them meant anything at scrolling speed. A chip is spent below only on the
    // exceptions.
    const meta: React.ReactNode[] = [];
    if (b.status === "draft") meta.push("draft");
    else meta.push(b.invoiced ? "invoiced" : "uninvoiced");
    if (billPaidState(b) === "paid") meta.push("paid");
    else if (billPaidState(b) === "partial") meta.push("part paid");
    if (b.reviewed)
      meta.push(
        <span key="reviewed" className="font-semibold text-sky-700 dark:text-sky-300">
          ✓ reviewed
        </span>,
      );
    else if (b.saved) meta.push("✓ saved");

    return (
      <li key={b.id} id={`bill-${b.id}`} className="scroll-mt-20">
        {/* A ROW of the month's one bill card, not a card of its own. Thirty
            bills used to draw thirty rectangles with a gap between each pair;
            they are divided by a hairline now, and the open row is marked by a
            tint rather than a ring, so the list reads as one list. */}
        <div
          draggable={lines.length > 0 && !b.invoiced}
          onDragStart={beginDrag(lines.map((l) => l.id))}
          onDragEnd={endDrag}
          className={`flex items-stretch transition ${isOpen ? "bg-accent/10" : ""} ${
            lines.length > 0 && !b.invoiced ? "cursor-grab active:cursor-grabbing" : ""
          }`}
        >
          {/* Invoicing lifecycle as an edge stripe, so a month can be
              triaged by colour down the left margin before a word is
              read: wide yellow = needs review, light blue = approved,
              blue = on an invoice but not paid, green = on an invoice
              and paid. See billInvoiceState. Budget headroom and coding
              progress stay on the row's text, not the stripe. */}
          <span
            aria-hidden
            className={`shrink-0 ${stripe === "needs-review" ? "w-1" : "w-0.5"} ${
              BILL_STRIPE_COLOR[stripe]
            }`}
          />
          {/* A div, not a button: the Note link sits inside it beside the
              vendor name, and a button cannot hold a button. */}
          <div
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                e.currentTarget.click();
              }
            }}
            onClick={() => {
              // Side-panel dual navigation — see the note on the
              // cost-code lane's chips above.
              // belowXl, not isMobile. The coding column is `xl:block`, so
              // between lg and xl (a small laptop, a split window, the Chrome
              // side panel) `setOpenDocId` used to select a bill and render its
              // card NOWHERE — the row tinted and nothing else happened. Sending
              // that band to /bill costs nothing now: the bill page shows the
              // SAME BillCodingCard this column would have.
              if (belowXl || !isOpen) driveMainWindowToDoc(jobId, b.id);
              if (belowXl) openBillDetail();
              else {
                setOpenTimeId(null);
                setOpenDocId(isOpen ? null : b.id);
              }
            }}
            aria-expanded={belowXl ? undefined : isOpen}
            className="min-w-0 flex-1 cursor-pointer px-3 py-2.5 text-left transition hover:bg-accent/5 dark:hover:bg-white/5"
          >
            {/* Vendor and amount own the first line; the status
                badges get their own wrapping line below. Inline,
                they sat inside the same `truncate` span as the
                vendor name, so on a phone a long vendor simply
                clipped them off — the "No file" and "invoiced"
                flags were invisible exactly where they matter
                most. */}
            <span className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="min-w-0 truncate text-sm font-semibold">{b.label}</span>
                {embed?.onBillNote && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      embed.onBillNote?.(
                        { docId: b.id, label: `${b.label} · ${money(b.cost)}` },
                        embed.noteDocs?.get(b.id),
                      );
                    }}
                    title={embed.noteDocs?.has(b.id) ? "Go to this bill's note" : "Add a note about this bill"}
                    className="shrink-0 rounded-chip px-1 text-xs font-semibold text-accent hover:underline"
                  >
                    {embed.noteDocs?.has(b.id) ? "Note" : "Add Note"}
                  </button>
                )}
              </span>
              <span className="shrink-0 text-base font-semibold tabular-nums">{money(b.cost)}</span>
            </span>

            {/* Ordinary state as quiet text; a chip only where something is
                actually wrong or waiting. */}
            <MetaLine
              className="mt-1"
              items={[
                b.needsReview && (
                  <Chip
                    key="flag"
                    tone="danger"
                    title="Flagged for a billing correction — open the bill to see the note"
                  >
                    ⚑ Needs review
                  </Chip>
                ),
                handwritten.has(b.id) && (
                  <Chip
                    key="hand"
                    tone="warning"
                    title="Handwritten invoice — check every amount against the scan"
                  >
                    ✍ Handwritten
                  </Chip>
                ),
                b.fileCount === 0 && (
                  <Chip
                    key="nofile"
                    tone="warning"
                    title="No file attached to this bill in JobTread"
                  >
                    No file
                  </Chip>
                ),
                movedHere > 0 && (
                  <Chip key="moved" tone="warning">
                    {movedHere} moved
                  </Chip>
                ),
                driftMarks.bills[b.id] && <InvoiceDriftTag key="drift" mark={driftMarks.bills[b.id]} />,
                ...meta,
              ]}
            />

            {/* What this bill is charging, and where. One line of quiet
                figures: each code used to be a filled box carrying its amount
                AND its remaining headroom, which on a four-code bill was four
                boxes of nine words — the headroom is what the rail beside this
                list and the headroom strip above it are FOR. Over-budget codes
                still turn red here, so the warning survives the diet. */}
            {codes.size > 0 && (
              <span className="mt-1 block line-clamp-2 text-[12px] tabular-nums text-neutral-500 dark:text-neutral-400">
                {[...codes.entries()]
                  .sort((x, y) => y[1] - x[1])
                  .map(([code, amt], i) => {
                    const h = headroom.get(code);
                    const over = !!h && remainingOf(h) < 0;
                    return (
                      <span key={code}>
                        {i > 0 && (
                          <span aria-hidden className="text-neutral-300 dark:text-neutral-600">
                            {"  ·  "}
                          </span>
                        )}
                        <span
                          className={over ? "font-semibold text-danger" : ""}
                          title={
                            h
                              ? `${h.name} — ${money(remainingOf(h))} remaining`
                              : "No budget line for this code"
                          }
                        >
                          {code || "uncoded"}
                          {h?.name ? (
                            <span className="font-normal normal-nums"> {h.name}</span>
                          ) : null}{" "}
                          {money0(amt)}
                        </span>
                      </span>
                    );
                  })}
              </span>
            )}
          </div>
          {/* Outside the button — a link nested in a button is
              invalid, and clicking it would also toggle the card.
              The dragstart guard stops the browser dragging the
              anchor itself, which would hijack the card's drag. */}
          <span
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="flex shrink-0 items-start"
          >
            <JtLink
              href={`https://app.jobtread.com/jobs/${jobId}/documents/${b.id}`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-xs font-semibold text-neutral-400 transition hover:text-accent dark:text-neutral-500"
            >
              JT ↗
            </JtLink>
          </span>
        </div>
      </li>
    );
  };

  /**
   * The per-job Tracking Sheet action, for the action bar. It writes the
   * selected month's sub/vendor invoices into this job's own Google tracking
   * sheet. With no sheet linked it instead links to the Tracking Sheet page to
   * connect one (the URL lives on the Projects sheet — no in-app write for it).
   * Rendered nothing until we've read whether the job has a sheet, so the label
   * is never wrong. `cls` carries whatever width the row it sits in wants.
   */
  /**
   * The month's draft invoice button, in the closing actions and in place of
   * the bills' Approve All once every bill is approved. Once a draft exists it
   * is Update (same number, never a second one), on offer even when the
   * reconcile banner is green. Without one it is Create, hidden once the banner
   * is already green — an invoice exists and holds the whole month, so this
   * would only raise a duplicate one. Staged coding blocks both: an invoice
   * built now would carry the OLD cost codes, so save first. The month CLOSES
   * on Invoice Status, after the invoice is sent (./CloseMonth). `small` is the
   * bills' toolbar size.
   */
  const afterInvoice = () => {
    void load({ preserveStaged: true });
    setReconNonce((n) => n + 1);
  };
  const invoiceAction = (small = false) =>
    reconReady && !draftInvoice ? null : dirty ? (
      <Button
        disabled
        size={small ? "xs" : undefined}
        title="Save staged coding changes to JobTread first"
        className={small ? "" : "min-h-11"}
      >
        {draftInvoice ? "Update draft invoice" : "Create draft invoice"}
      </Button>
    ) : draftInvoice ? (
      <InvoiceUpdateButton
        jobId={jobId}
        ym={ym}
        month={monthLabel(ym)}
        number={draftInvoice.number}
        writes={canWrite}
        small={small}
        onUpdated={afterInvoice}
      />
    ) : connectable.length ? (
      <>
        {connectable.map((p) => (
          <InvoiceConnectButton
            key={p.invoiceId}
            jobId={jobId}
            ym={ym}
            invoiceId={p.invoiceId}
            number={p.number}
            small={small}
            onDone={afterInvoice}
          />
        ))}
      </>
    ) : (
      <InvoiceDraftButton
        jobId={jobId}
        ym={ym}
        month={monthLabel(ym)}
        jobTitle={jobTitle}
        writes={canWrite}
        small={small}
        onCreated={afterInvoice}
      />
    );

  const trackingSheetAction = (cls: string) => {
    if (!canTrack || !trackingChecked) return null;
    if (trackingTarget) {
      return (
        <>
        {/* The 30-minute timer pushes the pinned month into every sheet, so
            this is its stamp and a retry, not a button (Phase 6). A month the
            timer does not hold says so: only the retry pushes it. The sheet
            reads costCode off the bill lines IN JOBTREAD, so staged coding is
            not in it until saved — said in the detail, not a block. */}
        <LastRun
          className={`basis-full text-center ${cls}`}
          verb={`${trackingTarget.label} synced`}
          at={autoSyncAt}
          every="every 30 min"
          // A sheet write runs only in the sheets' month (src/lib/monthClose.ts);
          // any other month says why and offers no retry.
          quiet={(closed ? "Month closed: the sheet stays as filed." : sheetWriteBlocked(ym, pinnedYm)) || undefined}
          retry={closed || sheetWriteBlocked(ym, pinnedYm) ? "" : "Sync now"}
          busy={trackingBusy}
          busyLabel="Syncing sheet…"
          detail={
            dirty
              ? `${stagedCount} staged change${stagedCount === 1 ? "" : "s"} not saved yet, so not in the sheet.`
              : undefined
          }
          onRetry={() => {
            if (syncing) return;
            const [y, m] = ym.split("-").map(Number);
            runTrackingSync(trackingTarget.projectId, m, y, setTrackingSync);
          }}
        />
        {/* Finalize is a step of Close month on Invoice Status (./CloseMonth). */}
        </>
      );
    }
    // Not a link: Finalize lists only jobs that already have a sheet, so it was
    // a dead end. A sheet is linked by its row in the Projects sheet.
    return (
      <p className={`text-center text-xs text-neutral-500 dark:text-neutral-400 ${cls}`}>
        No tracking sheet linked. Add its link to this job&apos;s row in the Projects sheet.
      </p>
    );
  };

  // ---- the check's findings, opened where they are -------------------------
  /**
   * A bill finding opens its bill. From xl up that is THIS board's coding
   * column, beside its row — the card the office codes in. Below xl the column
   * does not exist, and leaving for /bill would cost the results card, so the
   * bill opens in a popup over the board instead, and the board re-reads the
   * month when it closes (the popup saves straight to JobTread).
   */
  /** Below xl a bill opens in the popup over the board — no page change. The
   *  popup steps through the month's bills in list order. */
  const billOrder = (data?.bills ?? []).map((x) => x.id);
  const openBillInPlace = (billId: string) => {
    const b = data?.bills.find((x) => x.id === billId);
    setBillPopup({ docId: billId, jobId, label: b?.vendor ?? "Bill", jobName: jobTitle });
  };
  const openFindingBill = (billId: string, label: string) => {
    const b = data?.bills.find((x) => x.id === billId);
    if (!belowXl && b) {
      setMode("bill");
      setBillCodeFilter(null);
      if (sunsetDocIds.has(b.id)) setSunsetBlockOpen(true);
      else setBillBlockOpen(true);
      driveMainWindowToDoc(jobId, b.id);
      setOpenTimeId(null);
      setOpenDocId(b.id);
      // The open effect scrolls the page to the pinned column.
      return;
    }
    setBillPopup({ docId: billId, jobId, label, jobName: jobTitle });
  };

  /** Where each finding row goes. A link back to this same board is dropped. */
  const findingLink = (f: Finding): FindingLink | null => {
    const t = f.target;
    if (t?.kind === "bill") return { label: "Open the bill", onClick: () => openFindingBill(t.billId, f.title) };
    if (t?.kind === "labor") return { label: "Open the labor list", onClick: () => focusLabor(t) };
    // Old runs stored /trackingsheet links; new ones point at the hub.
    const self = [`/trackingsheet?jobId=${encodeURIComponent(jobId)}`, `/jobs-hub?jobId=${encodeURIComponent(jobId)}`];
    if (self.some((s) => f.sourceLink?.startsWith(s))) return null;
    return sourceLinkOf(f);
  };

  /**
   * The month's three closing actions, in the order you do them: check the job,
   * push the sheet, approve the drafts. ONE definition, rendered in two places
   * — its own centred row under the columns on touch, and inside the commit bar
   * on desktop, where it appears only as the pointer reaches that corner.
   *
   * The check wears the same secondary style as the sheet push, because both
   * are things you run and read; Approve stays primary — it is the one that
   * ends the month. The standalone sheet push only appears with NOTHING staged,
   * because Save Changes already runs it as part of the same commit.
   */
  // Two blocks (owner, 2026-11-14): the status lines, then the buttons. `panel`
  // is the desktop menu over Save Changes — lines left, buttons in a grid;
  // otherwise the touch row under the columns, centred.
  const closingActions = (panel: boolean) => (
    <>
      {/* The job check has no button: it runs on every month load — open, and
          after each save — see the effect by usePreSendCheck. Its card carries
          "Check again". */}
      <div className={`flex basis-full flex-col gap-1 ${panel ? "[&>*]:!text-left" : ""}`}>
        {trackingSheetAction("")}
        {embed?.statuses}
        {/* Company-wide, not this job — see LaborReportStatus. The office labor
            routes refile the month on their own after a write, so this is the
            stamp and a retry, not a button. */}
        <LaborReportStatus ym={ym} className="text-center" />
        <Link
          href={`/client-budget?jobId=${encodeURIComponent(jobId)}&month=${ym}`}
          target="_blank"
          className="text-center text-sm text-accent underline"
        >
          Client budget report
        </Link>
      </div>
      {/* Document Access has no button here: approval gives it to a job's one
          contact, Close month covers what is left, and the all-jobs card keeps
          the dialog for a job with several contacts. */}
      <div
        className={
          panel
            ? "grid basis-full grid-cols-2 gap-2 [&>*]:w-full"
            : "flex basis-full flex-wrap items-center justify-center gap-2"
        }
      >
      {embed?.actions}
      {/* Once the month has a draft invoice it is updated in place (same
          number), never created a second time — and that stays on offer even
          when the draft already holds the whole month, which is exactly when
          the reconcile banner reads green ("ready to send"). Staged coding
          blocks it: the draft would carry the OLD cost codes, so save first. */}
      {showApprove && draftInvoice && invoiceDrift && !invoiceDrift.inSync && (
        <p role="status" className="col-span-full basis-full text-sm text-warn">
          {driftSummary(invoiceDrift)}
        </p>
      )}
      {showApprove && draftInvoice && invoiceAction()}
      {showApprove &&
        (allApproved ? (
          /* Every bill is approved: the next step is the month's draft
             invoice (Create; once a draft exists it is Update, above). */
          draftInvoice ? null : invoiceAction()
        ) : (
          <Button
            onClick={() => {
              setApproveMsg(null);
              setApproveWithLabor(false);
              setApproveOpen(true);
            }}
            disabled={draftBills.length === 0 || dirty || syncing || approving}
            title={dirty ? "Save staged coding changes to JobTread first" : undefined}
            className="min-h-11"
          >
            {approveSendLabel(draftBills.length)}
          </Button>
        ))}
      </div>
    </>
  );

  // The month's headline. Once an invoice holds the whole month it reads
  // "Invoiced" and shows what the month's invoices bill, not a zero.
  const invoicedMonth = !!recon && monthIsInvoiced(recon);
  const headLabel = invoicedMonth
    ? c("recode.statement.invoiced")
    : c("recode.statement.toBeInvoiced");
  const headValue = !recon
    ? "—"
    : invoicedMonth
    ? money(monthInvoicedTotal(recon))
    : money(toBeInvoiced(recon));
  const headSub = !recon
    ? "checking JobTread…"
    : invoicedMonth
    ? `${recon.invoices.length} invoice${recon.invoices.length === 1 ? "" : "s"} in JobTread`
    : `${money(recon.remaining)} approved${
        recon.draftBillCount > 0
          ? ` · ${money(recon.draftBillsCost)} in ${recon.draftBillCount} draft${
              recon.draftBillCount === 1 ? "" : "s"
            }`
          : ""
      }`;

  // The month's bills column (the CENTRE of the board).
  // The month's to-be-invoiced figure and its rings — the head of the bills
  // column, or the Jobs page's job card when it hands the board a slot.
  const totalBlock = (
    <>
      {/* The desktop copy of the headline figure — see the mobile one
          under the page header for why there are two. */}
      <StatementBlock
        rule={false}
        className={embed?.summarySlot ? "" : "mb-4 hidden lg:block"}
        // All Time on the Jobs page: the job's cost to date, bills and labor,
        // from the same read as its All Time rings (owner, 2026-11-02).
        label={allTime ? "Job to date" : headLabel}
        value={
          allTime ? (
            <>
              {allTimeRingRows
                ? money(jobToDateTotal(allTimeRingRows))
                : "—"}
              {invoiced !== null && (
                <span className="mt-1 block text-sm font-semibold tracking-normal text-neutral-500 dark:text-neutral-400">
                  Invoiced: {money(invoiced)}
                </span>
              )}
            </>
          ) : (
            headValue
          )
        }
        // The Jobs page shows the deposit left, in both scopes, instead of the
        // approved/drafts split (owner, 2026-11-02).
        sub={
          embed?.summarySlot
            ? depositLeft
              ? `Deposit: ${money(depositLeft.left)} left of ${money(depositLeft.deposit)}`
              : undefined
            : headSub
        }
      />
    </>
  );
  const ringsBlock = (
    <>
      {/* Where the money went, by cost code — bills in one ring, labor in
          the other. Opens on the SELECTED MONTH, which is what this page
          is for; the caption switches it to the whole job. It heads the
          bills column because that is where the eye starts, and because
          it frames the list under it: the rail answers "is there room in
          06 20 00", these answer "what is this month made of". Folded on
          a phone, open from lg. */}
      {(
      <CostDonuts
        month={costDonutMonthRows}
        jobToDate={(embed && allTimeRingRows) || costDonutRows}
        monthLabel={monthLabel(ym)}
        detail={donutDetail}
        ringSize={embed?.summarySlot ? 60 : undefined}
        compact={!!embed?.summarySlot}
        scopeSlot={embed?.summarySlot ? embed.scopeSlot ?? null : undefined}
        onScopeChange={
          embed
            ? (s) => {
                setRingScope(s);
                embed.onScopeChange?.(s);
              }
            : undefined
        }
        // Clicking a slice narrows the list under it. The rings say what
        // the month is made of; this is the way from that answer into the
        // bills behind it.
        onSelect={setBillCodeFilter}
        selectedKey={billCodeFilter?.key ?? null}
        // …and the labor ring narrows the LABOR list, through the same
        // code filter its own dropdown sets. Opening the block is part of
        // the click: a filter applied to a folded list is a click that
        // appears to do nothing.
        onSelectLabor={(sel) => {
          timeFilters.setCode(sel?.codes[0] ?? "");
          if (sel) setTimeBlockOpen(true);
        }}
        selectedLaborKey={timeFilters.code || null}
        // The job-scope card needs the whole-job contributors; the month
        // scope needs nothing. Fetching on first hover keeps a page load
        // that never touches the rings free of it.
        onDetailWanted={(scope) => {
          if (scope === "job") ensureContributors();
        }}
      />
      )}
    </>
  );
  const summaryBlock = (
    <>
      {totalBlock}
      {ringsBlock}
    </>
  );

  // The cost codes in either list, for the Tools card's one cost-code box.
  const sharedCodeOptions = (() => {
    const seen = new Set<string>();
    const out: { number: string; name: string }[] = [];
    for (const o of [...billCodeOptions, ...timeFilters.present.codes]) {
      if (seen.has(o.number)) continue;
      seen.add(o.number);
      out.push(o);
    }
    return out;
  })();

  const groupSwitch = (
    <Segmented
      label="Group bills"
      value={mode}
      onChange={setMode}
      options={[
        { value: "bill", label: "By bill" },
        { value: "code", label: "By cost code" },
        { value: "summary", label: "Summary" },
      ]}
    />
  );
  const groupInBillsHeader =
    mode === "bill" && filteredBills.length > 0 && nonSunsetBills.length > 0;

  const centerCol = (
    <>
    {/* ─────────── CENTRE: the month's bills ─────────── */}
    <section className={`min-w-0 ${wide ? "2xl:rounded-card 2xl:border 2xl:border-line-soft 2xl:bg-neutral-50 2xl:p-3 2xl:dark:bg-white/[0.03]" : ""}`}>
      {/* Embedded with a `summarySlot`, the Jobs page shows these in its
          job card instead (createPortal at the foot of the board). */}
      {/* From xl it heads the bills AND coding columns (SplitGrid's `head`). */}
      {!embed?.summarySlot && belowXl && summaryBlock}

      {allTime ? (
        <AllTimeLists data={contributors} loading={contributorsLoading} error={contributorsError} />
      ) : (
      <>

      {/* THE LISTS' OWN ROW — what is being filtered on the left, how the
          bills are arranged on the right.
    
          It used to carry "17 bills · $64,293.88" under a brand rule, and
          that line said nothing the three block headers below do not say
          better and per-block. What the spot is FOR is the thing there is
          no other room for: a filter that silently drops two thirds of
          the month off the page. */}
      <div className={`mb-2 flex flex-wrap items-center justify-between gap-2 ${wide ? "hidden" : ""}`}>
        <div className="flex min-w-0 items-center gap-3">
        {/* The budget column's way back, styled as the page's headings, in
            this row so it costs no height (owner, 2026-11-02). Desktop
            only: below lg the rail folds under its own heading. */}
        {railHidden && !wide && (
          <button
            type="button"
            onClick={toggleRailHidden}
            title="Show the budget column"
            className="hidden shrink-0 items-center gap-2.5 transition hover:text-accent lg:flex"
          >
            <span aria-hidden className="h-0.5 w-5 shrink-0 rounded-pill bg-brand" />
            <SectionLabel>Budget</SectionLabel>
            <span aria-hidden className="text-[9px] text-neutral-500 dark:text-neutral-400">
              →
            </span>
          </button>
        )}
        {billCodeFilter ? (
          <button
            type="button"
            onClick={() => setBillCodeFilter(null)}
            title="Clear this cost-code filter"
            className="flex min-w-0 max-w-full items-center gap-2 rounded-control border border-accent bg-accent/10 py-1.5 pl-2.5 pr-2 text-left transition hover:bg-accent/20"
          >
            {/* The arc's own colour, so the banner and the slice that set
                it are visibly the same thing. Falls back to the accent
                when the pick came from the dropdown instead. */}
            <span
              aria-hidden
              className="h-3 w-3 shrink-0 rounded-sm"
              style={{ backgroundColor: billCodeFilter.color ?? "var(--accent)" }}
            />
            <span className="min-w-0 truncate">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Filtered to
              </span>{" "}
              <span className="text-sm font-semibold">{billCodeFilter.label}</span>
              <span className="ml-2 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                {filteredBills.length} of {data?.bills.length ?? 0} bill
                {data?.bills.length === 1 ? "" : "s"}
              </span>
            </span>
            <span
              aria-hidden
              className="shrink-0 text-sm font-semibold text-neutral-500 dark:text-neutral-400"
            >
              ✕
            </span>
          </button>
        ) : null}
        </div>
        {/* Grouping switch: one Segmented control, so the three options
            read as a set. The third is the client-facing rollup — what
            the month bills, in the shape the customer sees it, and the
            source of the printed summary. Not a drag surface. In By bill
            it rides in the Bills block's header, open or closed (owner,
            2026-11-06); the other two views have no such header. */}
        {!groupInBillsHeader && groupSwitch}
      </div>
    
      {/* THE TOOLS CARD (Jobs page, owner 2026-12-05): ONE filter and ONE sort for the
          labor and bills lists, and Add note, above both. The cost code narrows
          both lists; people and dates narrow labor only (a bill has neither).
          On a phone it sits under the job card (`toolsSlot`). */}
      {toolsOn && ((card: React.ReactNode) => (toolsSlot ? createPortal(card, toolsSlot) : card))(
        <Card pad={false} className={toolsSlot ? "overflow-hidden" : "mb-2 overflow-hidden"}>
          <div className="flex min-h-11 items-center gap-1.5 px-3 py-2">
            <span className="mr-auto" aria-hidden />
            <FilterIconButton
              open={laborFilterOpen}
              onClick={() => setLaborFilterOpen((o) => !o)}
              label="Filter bills and labor"
              count={timeFilterCount(timeFilters) + (billCodeFilter && !timeFilters.code ? 1 : 0) + (billReviewed && !timeFilters.reviewed ? 1 : 0)}
            />
            <SortIconButton
              open={laborSortOpen}
              onClick={() => setLaborSortOpen((o) => !o)}
              label="Group bills and labor"
            />
            {/* Approve All, once every draft bill on the job is reviewed (owner,
                2026-12-08). The same confirm as the closing actions' Approve.
                Once every bill is approved it becomes the invoice button
                (owner, 2026-12-10), unless labor is still waiting. */}
            {showApprove && allApproved && laborToApprove.length === 0 && invoiceAction(true)}
            {showApprove &&
              (draftBills.length > 0 || laborToApprove.length > 0) &&
              draftBills.every((b) => b.reviewed) && (
              <Button
                size="xs"
                onClick={() => {
                  setApproveMsg(null);
                  setApproveWithLabor(true);
                  setApproveOpen(true);
                }}
                disabled={dirty || syncing || approving}
                title={dirty ? "Save staged coding changes to JobTread first" : undefined}
              >
                Approve All
              </Button>
            )}
            {embed?.onAddNote && (
              <Button size="xs" variant="outline" onClick={embed.onAddNote}>
                Add note
              </Button>
            )}
          </div>
          {laborFilterOpen && (
            <>
              <div className="border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Cost code · bills and labor
                </div>
                <Select
                  aria-label="Cost code for bills and labor"
                  value={billCodeFilter?.key ?? (timeFilters.code === UNCODED ? UNCODED_KEY : timeFilters.code)}
                  onChange={(e) => {
                    const v = e.target.value;
                    timeFilters.setCode(v === UNCODED_KEY ? UNCODED : v);
                    if (!v) return setBillCodeFilter(null);
                    if (v === UNCODED_KEY) return setBillCodeFilter({ key: v, label: "Uncoded", codes: [""] });
                    const name = sharedCodeOptions.find((o) => o.number === v)?.name;
                    setBillCodeFilter({ key: v, label: name ? `${v} ${name}` : v, codes: [v] });
                  }}
                  className="!py-1 !text-xs"
                >
                  <option value="">All codes</option>
                  {sharedCodeOptions.map((o) => (
                    <option key={o.number || UNCODED_KEY} value={o.number || UNCODED_KEY}>
                      {o.number ? `${o.number} ${o.name}`.trim() : "Uncoded"}
                    </option>
                  ))}
                  {/* A ring slice can name a set of codes ("Other"). */}
                  {billCodeFilter && billCodeFilter.codes.length > 1 && (
                    <option value={billCodeFilter.key}>{billCodeFilter.label}</option>
                  )}
                </Select>
                <div className="mb-1 mt-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Reviewed · bills and labor
                </div>
                <Select
                  aria-label="Reviewed, for bills and labor"
                  value={billReviewed}
                  onChange={(e) => {
                    const v = e.target.value as "" | "yes" | "no";
                    setBillReviewed(v);
                    timeFilters.setReviewed(v);
                  }}
                  className="!py-1 !text-xs"
                >
                  <option value="">All</option>
                  <option value="yes">Reviewed</option>
                  <option value="no">Not reviewed</option>
                </Select>
              </div>
              {monthTime.length > 0 && <TimeFilterStrip filters={timeFilters} hideGroup hideCode hideReviewed />}
            </>
          )}
          {laborSortOpen && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Bills
                </span>
                {groupSwitch}
              </div>
            </div>
          )}
        </Card>,
      )}

      {/* ---- this month's time entries ----
          THE LABOR CARD the Labor page draws (src/app/labor/JobCard.tsx), so
          a change to it shows on both pages: employee, then cost code, then
          the entries, each level collapsible. Not a drop target: a time
          entry is coded on its own, and this board's drag only moves bill
          lines. Tick entries to recode them together (the drawer takes the
          coding column); tap one to fix its hours, day, code or job. ---- */}
      {mode !== "summary" && (
        <div id="labor-block" className="mb-2 scroll-mt-20">
          <JobCard
            jobId={jobId}
            name="Labor"
            list={laborCardEntries}
            writes={canWrite}
            budget={null}
            leaves={undefined}
            openId={openTimeId ?? ""}
            selected={timeSelected}
            staged={timeTouched}
            drafts={{}}
            onToggle={(id) =>
              setTimeSelected((s) => {
                const next = new Set(s);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onToggleAll={(ids, on) =>
              setTimeSelected((s) => {
                const next = new Set(s);
                for (const id of ids) {
                  if (on) next.add(id);
                  else next.delete(id);
                }
                return next;
              })
            }
            changes={null}
            adding={false}
            approving={approvingTime}
            onOpen={(e) => {
              setOpenDocId(null);
              setOpenTimeId((cur) => (cur === e.id ? null : e.id));
            }}
            // Logging FOR somebody: /employee-time can only log for the person signed in.
            onAdd={() => setAddTimeOpen(true)}
            onCancelAdd={() => setAddTimeOpen(false)}
            onApprove={(e) => void approveTime(e.id)}
            accepting={false}
            onAccept={() => {}}
            onSaved={() => void load()}
            ym={ym}
            drift={driftMarks.time}
            link={
              can("labor")
                ? { href: `/labor?jobId=${encodeURIComponent(jobId)}&period=month&date=${ym}-01`, label: "Labor ↗" }
                : null
            }
            tools={
              monthTime.length > 0 && !toolsOn ? (
                <FilterIconButton
                  open={laborFilterOpen}
                  onClick={() => setLaborFilterOpen((o) => !o)}
                  label="Filter labor"
                  count={timeFilterCount(timeFilters)}
                />
              ) : null
            }
            top={laborFilterOpen && !toolsOn && monthTime.length > 0 ? <TimeFilterStrip filters={timeFilters} hideGroup /> : null}
            bottom={
              // BELOW xl the coding column isn't rendered, so the recode drawer
              // sits inline under the entries it acts on.
              belowXl && timeSelectedEntries.length > 0 ? (
                <div className="border-t border-line-soft p-3">
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <SectionLabel>Recode time</SectionLabel>
                    <Button variant="ghost" size="xs" onClick={() => setTimeSelected(new Set())}>
                      Clear selection
                    </Button>
                  </div>
                  <TimeRecodeCard
                    entries={timeSelectedEntries}
                    jobId={jobId}
                    codeOptions={timeCodeOptions}
                    leafOf={timeLeafOf}
                    onPick={stageTimeSelection}
                    typeOf={timeTypeOf}
                    onPickRate={stageTimeType}
                    isStaged={(t) => timeStaged.has(t.id)}
                    onUndo={undoTimeStage}
                    onApproved={markTimeApproved}
                    writes={canWrite}
                  />
                </div>
              ) : null
            }
            open={timeBlockOpen}
            onOpenChange={setTimeBlockOpen}
            onFlag={(id, flagged) => void toggleTimeFlag(id, flagged)}
            headroomFor={timeHeadroomFor}
          />
        </div>
      )}

      <BillingSummaryView
        onOpenBill={openBillInPlace}
        c={c}
        jobId={jobId}
        mode={mode}
        recon={recon}
        setSummaryByCsi={setSummaryByCsi}
        summary={summary}
        summaryByCsi={summaryByCsi}
        summaryError={summaryError}
        summaryLoading={summaryLoading}
        ym={ym}
      />
    
      <CodeLanesView
        beginDrag={beginDrag}
        belowXl={belowXl}
        onOpenBill={openBillInPlace}
        c={c}
        dragLineIds={dragLineIds}
        dragOverCode={dragOverCode}
        dropHandlers={dropHandlers}
        endDrag={endDrag}
        jobId={jobId}
        laneRows={laneRows}
        mode={mode}
        setOpenDocId={setOpenDocId}
        setOpenTimeId={setOpenTimeId}
        staged={staged}
        ym={ym}
      />
    
      <BillListView
        hideTools={toolsOn}
        billReviewed={billReviewed}
        setBillReviewed={setBillReviewed}
        billBlockOpen={billBlockOpen}
        groupSwitch={groupInBillsHeader ? groupSwitch : null}
        billCodeFilter={billCodeFilter}
        billCodeOptions={billCodeOptions}
        c={c}
        filteredBills={filteredBills}
        mode={mode}
        nonSunsetBills={nonSunsetBills}
        nonSunsetTotal={nonSunsetTotal}
        renderBillCard={renderBillCard}
        setBillBlockOpen={setBillBlockOpen}
        setBillCodeFilter={setBillCodeFilter}
        setSunsetBlockOpen={setSunsetBlockOpen}
        sunsetBills={sunsetBills}
        sunsetBlockOpen={sunsetBlockOpen}
        sunsetTotal={sunsetTotal}
      />
      </>
      )}
    </section>
    </>
  );

  // The coding drawer (the board's RIGHT column) — same reason as centerCol.
  const codingCol = (
    <>
    {/* ─────────── RIGHT: coding drawer ─────────── */}
    {/* STICKY from xl, and the card is capped (BillCodingCard's `boxed`): the
        open bill stays in place while the list beside it scrolls with the page
        (owner, 2026-11-15; it scrolled with the page from 2026-09-28). `self-start`
        so the item is its own height, or a stretched item has nowhere to travel.
        `--appheader-h` is overridden on this column so `.max-h-below-header`
        inside the card measures from the pin, which also clears the Jobs Hub's
        job name. */}
    <section
      ref={codingColRef}
      className={`hidden min-w-0 xl:sticky xl:block xl:self-start ${wide ? "2xl:rounded-card 2xl:border 2xl:border-line-soft 2xl:bg-neutral-50 2xl:p-3 2xl:dark:bg-white/[0.03]" : ""}`}
      style={stickyTop ? ({ top: stickyTop, "--appheader-h": `${stickyTop - 8}px` } as React.CSSProperties) : undefined}
    >
      {/* One column, three subjects, in order of how specific the claim
          is: ONE entry being edited (a row clicked), then a SELECTION
          being recoded, then the bills. The office codes labor exactly where it
          codes a bill instead of learning a second layout — and the
          recode drawer is the same component Labor Review shows, so the
          two pages move a week of hours identically. */}
      {openTime && !belowXl ? (
        <div>
          {/* No section title: the card names the person and the entry,
              and a "Labor" caption over it only repeated the block
              the entry was clicked in. */}
          <TimeCodingCard
            entry={openTime}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            staged={timeEdits[openTime.id]}
            stagedLeafId={timeStaged.get(openTime.id)}
            onStage={(patch) => stageTimeEdit(openTime.id, patch)}
            onSaved={() => {
              // The write already landed in JobTread, so this is a
              // re-read, not a sync — and it must keep the staged bill
              // work, which has nothing to do with the entry just saved.
              setOpenTimeId(null);
              load({ preserveStaged: true });
            }}
            onClose={() => setOpenTimeId(null)}
          />
        </div>
      ) : timeSelectedEntries.length > 0 ? (
        <>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <SectionLabel>Recode time</SectionLabel>
            <button
              type="button"
              onClick={() => setTimeSelected(new Set())}
              className="shrink-0 text-[11px] font-semibold text-accent"
            >
              Clear selection
            </button>
          </div>
          <TimeRecodeCard
            entries={timeSelectedEntries}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            leafOf={timeLeafOf}
            onPick={stageTimeSelection}
            typeOf={timeTypeOf}
            onPickRate={stageTimeType}
            isStaged={(t) => timeStaged.has(t.id)}
            onUndo={undoTimeStage}
            onApproved={markTimeApproved}
            writes={canWrite}
          />
        </>
      ) : (
        <div>
          {!embed && openBill && openIndex >= 0 && (
            <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => stepBill(-1)}
                disabled={openIndex === 0}
                className="rounded-control px-2 py-1 font-semibold text-accent transition hover:bg-accent/10 disabled:opacity-40 dark:text-accent-soft"
              >
                ← Previous
              </button>
              <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                Bill {openIndex + 1} of {orderedBills.length}
              </span>
              <button
                type="button"
                onClick={() => stepBill(1)}
                disabled={openIndex >= orderedBills.length - 1}
                className="rounded-control px-2 py-1 font-semibold text-accent transition hover:bg-accent/10 disabled:opacity-40 dark:text-accent-soft"
              >
                Next →
              </button>
            </div>
          )}
          <BillCodingCard ctl={codingCtl} />
        </div>
      )}
    </section>
    </>
  );

  // Every overlay — dialogs, the docked commit bar, the narrow-screen labor
  // panel. Fixed-position, so where they sit in the DOM does not move them;
  // gathered in one place.
  const overlays = (
    <>
    {billPopup && (
      <BillPopup
        key={billPopup.docId}
        sel={billPopup}
        fullPageHref={
          `/bill/${billPopup.docId}?jobId=${encodeURIComponent(jobId)}&from=recode` +
          `&ym=${encodeURIComponent(ym)}`
        }
        nav={
          billOrder.includes(billPopup.docId)
            ? {
                position: billOrder.indexOf(billPopup.docId) + 1,
                count: billOrder.length,
                onPrev: () => {
                  const i = billOrder.indexOf(billPopup.docId);
                  if (i > 0) openBillInPlace(billOrder[i - 1]);
                },
                onNext: () => {
                  const i = billOrder.indexOf(billPopup.docId);
                  if (i < billOrder.length - 1) openBillInPlace(billOrder[i + 1]);
                },
              }
            : undefined
        }
        onClose={() => {
          setBillPopup(null);
          load({ preserveStaged: true });
        }}
      />
    )}
    {/* THE COMMIT BAR — a compact card docked in the LOWER RIGHT corner, at
        every width. It carries the staged count, Revert and Save Changes: the
        write, and nothing else. The month's closing actions — check, sheet
        push, approve — are one centred row above, since none of them commits
        the staged coding this bar is about.
    
        It used to be `lg:hidden`, with Revert and Save duplicated in the top
        toolbar and Save duplicated AGAIN in the coding drawer — so the desktop
        workbench, the one that scrolls furthest, was the only surface with no
        commit in reach. One bar, three call sites collapsed into it.
    
        It was a full-bleed strip until 2026-09-09, and this page runs to
        110rem: a band that wide floating over the workbench read as an
        overlay, not as a foot. `dock="right"` sizes it to its buttons and
        pushes it to the column's right edge instead.
    
        It pins above the tab bar (`--tabbar-h`), so it clears the tab bar at
        desktop widths too. `order-last` keeps it at the bottom of the flex
        column even though the reconcile block above also claims that order on
        a phone; both are last in DOM order here, so they stack in source
        order. */}
    {jobId && (
      <StickyActionBar
        dock="right"
        className="order-last mt-4 flex-wrap justify-end"
        onMouseEnter={() => setBarHover(true)}
        onMouseLeave={() => setBarHover(false)}
      >
        {/* The month's closing actions, revealed while the pointer is on the
            bar — see `barHover`. `hidden lg:flex` keeps them out of the bar on
            touch, where they have their own row under the columns. */}
        {/* Hidden, not unmounted, when the pointer leaves: the Labor Report
            runs for up to four minutes, and unmounting would drop its result. */}
        {/* A menu over the bar, not a row inside it: a row widened the bar
            across the page and scattered the lines (owner, 2026-11-14). The
            `pb-2` gap is inside the bar's hover area, so it stays open on the
            way up. */}
        <div
          className={`absolute bottom-full right-0 hidden w-[26rem] max-w-[calc(100vw-2rem)] pb-2 ${barHover && !noHover ? "lg:block" : ""}`}
        >
          <div className="flex flex-col gap-3 rounded-card border border-line bg-white p-4 shadow-lg dark:bg-ink-raised">
            {closingActions(true)}
          </div>
        </div>
        {dirty && (
          <span className="text-xs font-bold tabular-nums text-warn">
            {stagedCount} staged change{stagedCount === 1 ? "" : "s"}
            <span className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              Nothing is written until you save
            </span>
          </span>
        )}
        <div className="flex items-center gap-2">
          {dirty && (
            <Button
              variant="secondary"
              size="sm"
              onClick={revertAll}
              disabled={syncing}
              className="min-h-11"
            >
              Revert
            </Button>
          )}
          {/* The coding commit, and only that. The tracking sheet is pushed
              by its own button in the closing row — see save(). */}
          <Button
            size="sm"
            onClick={save}
            disabled={!dirty || syncing || !!closed}
            title={closed ? "This month is closed" : "Write staged coding to JobTread"}
            className="min-h-11"
          >
            {syncing ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      </StickyActionBar>
    )}
    {/* The Labor panel, where the coding column doesn't fit. Same
        component, same behaviour — a bottom sheet on a phone and a centred
        dialog from sm up, exactly like the cost-code drill-down below, so the
        Close button lands where the thumb already is. Rendered EITHER here or
        in the column, never both: two mounts would duplicate its field ids
        and its state. */}
    {openTime && belowXl && (
      // No panel of its own: TimeCodingCard IS a Card.
      <Dialog label="Edit time entry" bare onClose={() => setOpenTimeId(null)}>
          <TimeCodingCard
            entry={openTime}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            staged={timeEdits[openTime.id]}
            stagedLeafId={timeStaged.get(openTime.id)}
            onStage={(patch) => stageTimeEdit(openTime.id, patch)}
            onSaved={() => {
              setOpenTimeId(null);
              load({ preserveStaged: true });
            }}
            onClose={() => setOpenTimeId(null)}
          />
      </Dialog>
    )}
    {/* The Add time dialog. A modal at EVERY width, unlike the edit panel:
        the panel belongs to the coding column (a bill or an entry is always
        open there), while adding time is a short errand that ends in a Close
        — and it must not push the bill being coded out of that column. */}
    {addTimeOpen && (
      <Dialog label="Add time" bare onClose={() => setAddTimeOpen(false)}>
          <AddTimeCard
            jobId={jobId}
            jobLabel={jobTitle}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            onSaved={() => {
              setAddTimeOpen(false);
              // The write already landed in JobTread — a re-read, not a sync,
              // and it must keep the staged bill work untouched.
              load({ preserveStaged: true });
            }}
            onClose={() => setAddTimeOpen(false)}
          />
      </Dialog>
    )}
    {/* A dropped-on code with several MEANINGFUL budget rows (Labor vs
        Materials vs Allowance) is a real coding decision — ask, don't guess. */}
    {leafPicker && (
      <Dialog
        onClose={() => setLeafPicker(null)}
        title={`Which budget line under ${leafPicker.code}?`}
        description={
          <>
            This cost code has several budget rows. Moving{" "}
            {leafPicker.lineIds.length === 1 ? "1 line" : `${leafPicker.lineIds.length} lines`}.
          </>
        }
        footer={
          <Button
            variant="secondary"
            className="min-h-11 sm:min-h-0"
            onClick={() => setLeafPicker(null)}
          >
            Cancel
          </Button>
        }
      >
          {/* Each option is a decision you commit with one tap, so they get
              full-height rows rather than 34px slivers. */}
          <ul className="space-y-2">
            {(leavesByCode.get(leafPicker.code) ?? []).map((leaf) => (
              <li key={leaf.id}>
                <button
                  type="button"
                  onClick={() => {
                    moveLinesToLeaf(leafPicker.lineIds, leaf.id);
                    setLeafPicker(null);
                  }}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-control border border-line px-3 py-2 text-left text-sm transition hover:border-accent hover:bg-accent/5 dark:border-neutral-700"
                >
                  <span className="min-w-0 truncate">
                    {leaf.detail || leaf.name}
                    {leaf.costType && (
                      <span className="ml-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                        {leaf.costType}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                    {money0(leaf.cost ?? 0)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
      </Dialog>
    )}
    {approveOpen && (
      <Dialog
        busy={approving || laborApproving}
        onClose={() => setApproveOpen(false)}
        title={
          approveWithLabor && laborToApprove.length > 0
            ? draftBills.length > 0
              ? "Approve bills and labor"
              : "Approve labor"
            : approveSendTitle(draftBills.length)
        }
        description={
          <>
            {billingMonths().find((o) => o.value === ym)?.label ?? ym}
            {jobTitle ? ` · ${jobTitle}` : ""}. Bills move to Pending (approved for payment);
            Expenses move straight to Approved (paid). {APPROVE_SEND_NOTE}
          </>
        }
        footer={
          // This posts real writes to JobTread, so the confirm button is
          // full-width in the sheet's thumb zone with Cancel beside it — not
          // two small pills tucked into a corner.
          <div className="grid w-full grid-cols-2 gap-2">
            <Button
              variant="secondary"
              className="min-h-11 w-full"
              onClick={() => setApproveOpen(false)}
              disabled={approving || laborApproving}
            >
              Cancel
            </Button>
            <Button
              className="min-h-11 w-full"
              onClick={() => void approveAll()}
              disabled={
                approving ||
                laborApproving ||
                (draftBills.length === 0 && !(approveWithLabor && laborToApprove.length > 0))
              }
            >
              {approving || laborApproving
                ? "Approving…"
                : approveWithLabor && laborToApprove.length > 0
                  ? "Approve all"
                  : approveSendConfirm(draftBills.length)}
            </Button>
          </div>
        }
      >
          <ul className="space-y-2">
            {draftBills.map((b) => {
              const target = approvalTarget(b);
              const taxOn = approvalTaxOn(billTax(b));
              const pushQb = !b.qboIsIgnored;
              return (
                <li
                  key={b.id}
                  className="rounded-control border border-line px-3 py-2.5 text-sm dark:border-neutral-700"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{b.label}</span>
                    <span className="shrink-0 tabular-nums font-semibold">{money(b.cost)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>→ {target === "approved" ? "Approved (paid)" : "Pending"}</span>
                    <span
                      className={
                        pushQb
                          ? "text-ok"
                          : "text-neutral-500 dark:text-neutral-400"
                      }
                    >
                      Push to QuickBooks: {pushQb ? "On" : "Off"}
                    </span>
                    <span
                      className={
                        taxOn
                          ? "text-warn"
                          : "text-neutral-500 dark:text-neutral-400"
                      }
                    >
                      {SALES_TAX_LINE_NAME}: {taxOn ? money(billTax(b)) : "Off"}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 dark:border-neutral-700">
            <SectionLabel>Total</SectionLabel>
            <span className="text-xl font-bold tabular-nums">
              {money(billsCostTotal(draftBills))}
            </span>
          </div>
          {approveWithLabor && laborToApprove.length > 0 && (
            <div className="mt-4 border-t border-line pt-3 dark:border-neutral-700">
              <SectionLabel className="mb-2">Labor</SectionLabel>
              <p className="text-sm">
                {laborToApprove.length} time {laborToApprove.length === 1 ? "entry" : "entries"} ·{" "}
                {laborToApprove.reduce((s, t) => s + t.hours, 0).toFixed(1)}h ·{" "}
                {money(laborToApprove.reduce((s, t) => s + t.cost, 0))}
              </p>
              <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                Marks these hours approved in JobTread and changes nothing else.
              </p>
            </div>
          )}
          {data && !data.writesEnabled && (
            <p className="mt-2 text-[11px] text-warn">
              Writes are disabled on this deployment — this will preview only.
            </p>
          )}
      </Dialog>
    )}
    </>
  );

  // Embedded (the Jobs page): the same column, without the page's own frame.
  // The Jobs page has no budget column (owner, 2026-12-05).
  const railOff = railHidden || wide;
  // Notices about this job's sheet. The Jobs page draws them in the job card (embed.alertsSlot).
  const alerts = (
    <>
      {data && !data.writesEnabled && (
        <p className="mb-4 text-[11px] text-warn">
          Writes are disabled on this deployment — Sync will preview only.
        </p>
      )}

      {closed && (
        <Banner tone="info" className="mb-4">
          {monthLabel(ym)} is closed for this job
          {closed.at ? ` (${new Date(closed.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${closed.by ? `, ${closed.by}` : ""})` : ""}.
          Edits are off. Unlock it on{" "}
          <Link className="underline" href={`/invoicing-summary?ym=${ym}`}>
            Invoice Status
          </Link>
          .
        </Banner>
      )}

      {/* Unsynced work came back. Said out loud rather than restored silently:
          the figures on this page now include coding JobTread doesn't have yet,
          and that has to be visible the moment you land. Revert is one tap
          away in the toolbar and the sticky bar. */}
      {restoreMsg && (
        <Banner tone="info" className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Restored {restoreMsg.kept} unsynced coding change
              {restoreMsg.kept === 1 ? "" : "s"} from {draftSavedAtLabel(restoreMsg.savedAt)}
              {restoreMsg.dropped > 0 && (
                <> · {restoreMsg.dropped} no longer applied and were dropped</>
              )}
              . Nothing is in JobTread until you press Sync.
            </span>
            <button
              type="button"
              onClick={() => setRestoreMsg(null)}
              className="shrink-0 text-xs underline underline-offset-2 opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        </Banner>
      )}

      {syncMsg && (
        <Banner tone={syncMsg.tone} className="mb-4">
          {syncMsg.text}
        </Banner>
      )}
      {approveMsg && (
        <Banner tone={approveMsg.tone} className="mb-4">
          {approveMsg.text}
        </Banner>
      )}
    </>
  );
  // The budget column. In the hub it is its own tab (owner, 2026-12-05), never a column.
  const renderRail = (hidden: boolean) => (
    <BudgetRail
              budgetByCode={budgetByCode}
              c={c}
              canSheetGap={canSheetGap}
              codeQuery={codeQuery}
              collapsedDivs={collapsedDivs}
              dragLineIds={dragLineIds}
              dragOverCode={dragOverCode}
              dropHandlers={dropHandlers}
              headroomMostLeft={headroomMostLeft}
              jobId={jobId}
              openCodeDrill={(code) => {
                scrollToWorkbench();
                openCodeDrill(code);
              }}
              railCollapsed={railCollapsed}
              railGroups={railGroups}
              railHidden={hidden}
              noHide={wide}
              railRows={railRows}
              setCodeQuery={setCodeQuery}
              setCollapsedDivs={setCollapsedDivs}
              setHeadroomMostLeft={setHeadroomMostLeft}
              setRailCollapsed={setRailCollapsed}
              tightestCodes={tightestCodes}
              toggleDiv={(code) => {
                scrollToWorkbench();
                toggleDiv(code);
              }}
              toggleRailHidden={toggleRailHidden}
              trackingTarget={trackingTarget}
            />
  );
  const Frame = embed ? "div" : "main";
  return (
    <Frame
      className={
        embed
          ? "flex w-full flex-col pb-[calc(6rem+env(safe-area-inset-bottom))]"
          : "flex w-full max-w-2xl flex-col px-4 pad:px-7 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 lg:max-w-[110rem]"
      }
    >
      {!embed && <InvoicingTabs ym={ym} />}
      {/* The title IS the picker — this page's subject is one job, so the name
          of the job and the control that changes it are the same thing. The
          address is INSIDE the title slot, not the header's `description`: the
          toolbar wraps below the title on a phone, so a description would print
          the address under the whole toolbar instead of under the job it
          names. */}
      {!embed && (
        <PageHeader
          titleSlot={
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-w-0 items-center gap-2">
                <JobPicker
                  variant="title"
                  value={jobId}
                  onChange={onPickJob}
                  fallbackLabel={headerTitle}
                  allLabel="All jobs"
                  allDescription="Every job's month, side by side"
                  showPhaseFilter
                  defaultPhases={WORKING_PHASES}
                  showToBeInvoiced={can("recode")}
                />
                {/* The month, in the empty half of the title line — it used to
                    take a labelled full-width row of its own under the address,
                    which is a lot of phone for one word and a year. Home's
                    picker, so the month reads the same on both pages. */}
                <MonthPicker
                  value={ym}
                  options={billingMonths()}
                  onChange={(next) => {
                    setYm(next);
                    setUrlParam("ym", next);
                  }}
                  className="ml-auto min-h-11 shrink-0 lg:hidden"
                />
              </div>
              {headerAddress && (
                <p className="mt-1 truncate text-sm text-neutral-500 dark:text-neutral-400">
                  {headerAddress}
                </p>
              )}
            </div>
          }
          actionsClassName="w-full min-w-0 items-center lg:w-auto"
          actions={
            // The toolbar carries the month and nothing else. Revert, Save
            // Changes and the staged-change count moved to the docked action bar
            // at the foot of the screen, which is now rendered at EVERY width:
            // the commit belongs where the coding happens, and the top of the
            // page is the one place you are not looking after dragging a line.
            <div className="flex w-full min-w-0 flex-col gap-3 lg:w-auto lg:flex-row lg:flex-wrap lg:items-center lg:justify-end">
              {/* The desktop copy of the month. */}
              <div className="flex w-full min-w-0 flex-col gap-1.5 lg:w-52">
                {monthSelect("hidden lg:block w-full", "recode-month")}
              </div>
            </div>
          }
        />
      )}

      {/* The month's headline figure — the one number worth reading from arm's
          length, so on a phone it comes FIRST, directly under the address, with
          the budget folded in under it. From lg up it heads the bills column
          instead, where the eye already starts. It renders on each side of that
          breakpoint because CSS can hide a box but cannot move one between two
          parents; it is a pure read of `recon`, so two mounts cost nothing.

          No accent rule over it — the page header's own brand hairline is a few
          lines up, and a second one read as a stray divider between the two. The
          `sub` line carries the split that matters at invoicing time: JobTread
          won't pull a draft onto an invoice, so the figure is what the month
          WILL bill and the approved half is what it can bill today. */}
      {!embed?.summarySlot && <StatementBlock
        rule={false}
        className="mb-4 lg:hidden"
        label={headLabel}
        value={headValue}
        sub={
          headSub
        }
      />}

      {/* This job's ingested bills that never reached JobTread — the green
          "all in JobTread" all-clear, or the amber "Not in JobTread" queue.
          Under the month's figure, which is the one thing asked to come first;
          this is the next, because the figure is only true if nothing is
          stranded outside JobTread. They're absent from every
          figure on this page (budget rail, "to be invoiced", coding queue)
          because none of it is in JobTread yet. Scoped to this job; the all-jobs
          view lists the rest. Renders nothing when the queue is empty. */}
      {jobId && !loading && canManage &&
        (wide ? (
          // The Jobs page: under the bills, not between the tabs and the lists (owner, 2026-12-05).
          <div className="order-last mt-4 empty:hidden">
            <UncapturedBills jobId={jobId} />
          </div>
        ) : (
          <UncapturedBills jobId={jobId} />
        ))}

      {wide && embed?.alertsSlot ? createPortal(alerts, embed.alertsSlot) : alerts}
      {trackingSync && (
        <div className="mb-4">
          {(trackingSync.status === "queued" || trackingSync.status === "running") && (
            <div className="flex items-center gap-1.5 text-xs text-neutral-500">
              <Spinner />
              {trackingSync.status === "queued"
                ? "Queued for the Tracking Sheet…"
                : "Syncing to the Tracking Sheet…"}
            </div>
          )}
          {trackingSync.status === "error" && (
            <Banner tone="error" className="!py-2 text-xs">
              Tracking Sheet: {trackingSync.error}
            </Banner>
          )}
          {trackingSync.status === "done" && trackingSync.result && (
            <>
              <p className="text-xs text-neutral-500">
                Tracking Sheet: wrote{" "}
                <span className="font-semibold">{trackingSync.result.rowCount}</span> row
                {trackingSync.result.rowCount === 1 ? "" : "s"} ·{" "}
                <span className="font-semibold">{money(trackingSync.result.total)}</span> ·{" "}
                <a
                  href={trackingSync.result.trackingSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-accent"
                >
                  {trackingSync.result.trackingSheetName}
                </a>
              </p>
              <TrackingSheetRisks
                unmatched={trackingSync.result.unmatched}
                deadColumns={trackingSync.result.deadColumns}
                compact
                className="mt-1.5 !py-2"
              />
            </>
          )}
        </div>
      )}
      {error && (
        <Banner tone="error" className="mb-4">
          {error}
        </Banner>
      )}

      {loading && <Loading label={c("recode.loading.billsAndBudget")} />}

      {/* A refresh keeps the board where it is and says so quietly here. */}
      {refreshing && (
        <MetaLine
          className="mb-2"
          items={[
            <>
              <Spinner /> Refreshing…
            </>,
          ]}
        />
      )}

      {/* What this month is worth, and whether JobTread is ready to bill it.
          Same endpoint and same rectangle the Invoicing page uses, so the two
          pages can't drift.

          The HEADLINE is everything the month will bill — invoiceable now PLUS
          bills still sitting in draft — because that's the figure you're working
          toward while coding. JobTread's own `remaining` excludes drafts (it
          won't pull a draft onto an invoice), which on a fully-draft month reads
          as $0.00 and looks broken next to an "Include drafts" toggle that's
          switched on. That distinction is real and still shown, but demoted to
          one line describing the state of JobTread rather than driving the
          number. */}
      {/* `order-last` (not a DOM move) is what drops this BELOW the bills list
          on a phone — where it's the last thing on screen, since the coding
          drawer is xl-only — while leaving it above the columns from lg up,
          exactly as before. It works because <main> is a flex column; the
          modals below are `fixed`, so they're out of flow and unaffected. */}
      {/* Embedded (the Jobs page) it stays mounted but unseen: it is what
          reads the to-be-invoiced figure (`onData`), and the owner wants the
          check's own sentences off that page (2026-11-01). */}
      {jobId && !loading && (
        <div className={embed ? "hidden" : "order-last mt-4 lg:order-none lg:mb-4 lg:mt-0"}>
          <InvoiceReconcile key={reconNonce} jobId={jobId} ym={ym} onData={setRecon} />
        </div>
      )}

      {/* `lg:order-1` pushes the whole workbench BELOW the month's closing-action
          row, which is DOM-later — so on desktop those buttons read directly
          under the "to be invoiced" figures instead of a full workbench away at
          the foot of the page. Nothing moves on a phone: the row is `order-last`
          there and this class starts at lg. */}
      {data && !loading && embed?.view === "budget" && (
        <div className="lg:order-1">{renderRail(false)}</div>
      )}
      {data && !loading && embed?.view !== "budget" && (
        <SplitGrid
          className={`lg:order-1 ${
            railOff ? "lg:grid-cols-[0px_minmax(0,1fr)] lg:gap-x-0" : "lg:grid-cols-2"
          }`}
          hideFirst={railOff}
          thirdOpen={Boolean(openDocId)}
          head={!embed?.summarySlot && !belowXl ? summaryBlock : undefined}
        >
          {wide ? <div /> : renderRail(railHidden)}

          {centerCol}

          {codingCol}
        </SplitGrid>
      )}

      {/* THE MONTH'S LAST STEP, on touch: approve the month's draft bills, then
          raise its invoice in JobTread. `order-last` drops it below the columns.

          Desktop does NOT render this row — the same three buttons ride in the
          commit bar below and appear when the pointer comes for that corner.
          Keeping both would put the month's terminal action on screen twice. */}
      {jobId && (
        <div className={`order-last mt-4 border-t border-line pt-4 ${noHover ? "" : "lg:hidden"}`}>
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2">
            {closingActions(false)}
          </div>
        </div>
      )}

      {/* The deposit card, at the foot of the page on every width. `order-last`
          puts it after the workbench (`lg:order-1`); it is DOM-before the
          sticky action bar, which also claims `order-last`, so the bar stays
          the last thing in the column. */}
      {jobId && !loading && canManage && (
        <div className="order-last">
          <DepositCard jobId={jobId} recon={recon} writes={canWrite} />
        </div>
      )}




      <CodeDrillSheet
        c={c}
        codeDrill={codeDrill}
        contributorsError={contributorsError}
        contributorsLoading={contributorsLoading}
        drillBills={drillBills}
        drillTime={drillTime}
        headroom={headroom}
        jobId={jobId}
        setCodeDrill={setCodeDrill}
      />



      {overlays}
      {/* With a `ringsSlot` too, the figure and the rings go to separate places
          in the job card (owner, 2026-11-06). */}
      {embed?.summarySlot &&
        createPortal(embed.ringsSlot !== undefined ? totalBlock : summaryBlock, embed.summarySlot)}
      {embed?.ringsSlot && createPortal(ringsBlock, embed.ringsSlot)}
    </Frame>
  );
}

/**
 * What is off on the month's draft invoice, in one sentence, beside Update
 * draft invoice: "Draft invoice #412 doesn't match 2 bills and 1 time entry."
 */
function driftSummary(d: InvoiceDrift): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts = [
    d.bills.length ? n(d.bills.length, "bill", "bills") : "",
    d.time.length ? n(d.time.length, "time entry", "time entries") : "",
  ].filter(Boolean);
  const name = `⚠ Draft invoice${d.number != null ? ` #${d.number}` : ""}`;
  const out: string[] = [];
  if (parts.length) out.push(`${name} doesn't match ${parts.join(" and ")} (each one is tagged in the lists).`);
  if (d.lines.length) {
    const lines = d.lines.map((l) => `"${l.name}"`).join(", ");
    out.push(`${parts.length ? "It also has" : `${name} has`} ${n(d.lines.length, "line", "lines")} no bill or labor explains (${lines}), maybe changed in JobTread.`);
  }
  if (d.unchecked) out.push(`${parts.length || d.lines.length ? "Its amounts" : `${name}'s amounts`} could not be compared: ${d.unchecked}`);
  return d.unchecked ? out.join(" ") : `${out.join(" ")} Update draft invoice brings it up to date.`;
}
