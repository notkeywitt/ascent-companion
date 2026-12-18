"use client";

import { APPROVE_SEND } from "@/lib/approveCopy";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { Menu, MenuItem, MenuSeparator } from "@/components/Menu";
import { CostCodeSelect, type Option } from "@/components/CostCodeSelect";
import { DocumentAccess } from "@/components/DocumentAccess";
import { JobPicker, type JobRef } from "@/components/JobPicker";
import { ChangeVendor, type VendorRef } from "@/components/ChangeVendor";
import { useAccess } from "@/components/AccessProvider";
import { BillTaskLink } from "@/app/schedule/BillTaskLink";
import { BillStatusBadge } from "@/components/BillStatusBadge";
import { BillDeleteSection } from "./BillDeleteSection";
import { ReplaceInvoiceDialog } from "./ReplaceInvoiceDialog";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  Label,
  ListCard,
  ListRow,
  SectionLabel,
  Segmented,
  Select,
  Spinner,
  Textarea,
} from "@/components/ui";
import { InvoiceAttachment, isImageFile } from "@/components/InvoiceViewer";
import { billPdfName, namedPdfHref } from "@/lib/billPdfUrl";
import type { LineEdit } from "@/lib/billLineMath";
import type { LineOpsView } from "./useLineOps";
import { descriptionForCode, round2 } from "@/lib/billLineMath";
import { evenSplit, lineCents, otherQty, pairCents, roundQty, splitGroups } from "@/lib/splitLine";
import { isTaxRecoverable, SALES_TAX_LINE_NAME } from "@/lib/salesTax";
import { money, money0 } from "@/lib/money";
import { ClosedMonthNote } from "@/components/ClosedMonthNote";
export { money, money0 };

/**
 * THE CODING CARD — the one place a vendor bill gets coded, wherever you
 * reached it from.
 *
 * Tracking Sheets shows this card in two different contexts:
 *
 *   - with a job selected, as the right column of the job workbench (Board.tsx),
 *     against that job's month of bills;
 *   - with NO job selected, as the right column of the needs-coding queue
 *     (DraftWorkbench.tsx), against whichever draft in the all-jobs list is
 *     picked.
 *
 * They used to be two hand-written cards, which is exactly how they drifted:
 * an edit to one (the Bill Number field, say) simply didn't appear in the
 * other. So the MARKUP lives here once and both callers render it. What
 * differs between them — where the bill came from, how a write is refreshed,
 * whether coding is staged for a page-level Sync or saved a bill at a time —
 * is supplied through `CodingCardCtl` and never forked inside the JSX.
 *
 * Adding something to the card? Add it here, and both surfaces get it.
 */

/** A file attached to the bill — the scan the coding decision is read off. */
export interface BillFile {
  id: string;
  name?: string;
  type?: string;
  url?: string;
  /** JobTread's own flat render of the file — page 1 as a JPEG. See BillFile in
   *  src/lib/jobtread.ts. Null when JobTread cannot rasterise the file. */
  imageUrl?: string | null;
}

/**
 * The panel's field style: a soft fill instead of a stroke, with the border
 * arriving on focus. This card puts four fields on every line of a bill, and
 * a box around each one turned a five-line bill into twenty rectangles — the
 * same reason `quietInputCls` exists in the design system, at this panel's
 * smaller size. (Kept local rather than parameterising the shared one: this is
 * the only surface that wants an 11px field.)
 */
const quietSm =
  "rounded-inner border border-transparent bg-transparent px-1.5 py-1 text-xs transition hover:bg-neutral-100 focus:border-line-strong focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent/15 dark:hover:bg-white/[0.06] dark:focus:bg-ink-raised";

/** quietSm without its size, for the line rows, which read 25% larger. */
const quietLine = quietSm.replace(" text-xs", "");

/**
 * A draft line's own fields: description, quantity × pre-tax unit price, and
 * the amount. One definition for a bill line and for the second half of a
 * split, so the two halves read as one line in two parts. No `onUnit` = the
 * price is shown but cannot be typed (a split pair shares one price).
 */
function DraftLineFields(f: {
  name: string;
  onName: (v: string) => void;
  onNameBlur?: () => void;
  qty: string;
  onQty: (v: string) => void;
  onQtyBlur?: () => void;
  unit: string;
  onUnit?: (v: string) => void;
  amount: number;
  disabled?: boolean;
  lockTitle?: string;
  unitTitle?: string;
  label?: string;
  /** The line's number, sequential from 1: sits left of the description. */
  index?: number;
  /** Beside the description at the top right (the trash button). */
  trailing?: React.ReactNode;
  /** Beside the line total (the Split button). */
  extra?: React.ReactNode;
}) {
  const of = f.label ? ` (${f.label})` : "";
  return (
    <>
      {/* Row 1: number, description, trash. The description wraps, so a long
          vendor description reads in full instead of being cut off mid-word
          ("LEVELOR FLOOR SELF LE"). */}
      <div className="flex min-w-0 basis-full items-start gap-2">
        {f.index !== undefined && (
          <span className="flex min-h-11 w-5 shrink-0 items-center font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
            {f.index}
          </span>
        )}
        <div className="min-w-0 flex-1 pt-1">
          <WrapField
            value={f.name}
            onChange={f.onName}
            onBlur={f.onNameBlur}
            placeholder="Description"
            aria-label={`Description${of}`}
            disabled={f.disabled}
            title={f.lockTitle}
            className={`${quietLine} -ml-1.5 min-h-9 w-[calc(100%+0.375rem)] text-base font-medium leading-snug disabled:opacity-60 pad:text-sm`}
          />
        </div>
        {f.trailing}
      </div>
      {/* Row 2: qty × pre-tax unit cost, then Split and the line total at the
          right. The office types what JobTread SHOWS (de-taxed); the save
          grosses every line back up together. */}
      <div className="flex min-w-0 basis-full items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
        <input
          inputMode="decimal"
          value={f.qty}
          onChange={(e) => f.onQty(e.target.value)}
          onBlur={f.onQtyBlur}
          aria-label={`Quantity${of}`}
          disabled={f.disabled}
          className={`${quietLine} min-h-11 w-16 border-line text-right font-mono text-base tabular-nums disabled:opacity-60 pad:min-h-9 pad:text-sm`}
        />
        <span className="text-xs text-neutral-400">×</span>
        <div className="relative min-w-0">
          <span aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-base text-neutral-400 pad:text-sm">
            $
          </span>
          <input
            inputMode="decimal"
            value={f.unit}
            onChange={(e) => f.onUnit?.(e.target.value)}
            aria-label={`Unit cost (pre-tax)${of}`}
            disabled={f.disabled || !f.onUnit}
            title={f.unitTitle}
            className={`${quietLine} min-h-11 w-28 min-w-0 border-line !pl-5 font-mono text-base tabular-nums disabled:opacity-60 pad:min-h-9 pad:text-sm`}
          />
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {f.extra}
          <span className="min-w-[5.5rem] text-right font-mono text-[17px] font-medium leading-none tracking-tight tabular-nums text-neutral-900 dark:text-neutral-100">
            {money(f.amount)}
          </span>
        </span>
      </div>
    </>
  );
}

/**
 * A one-line text field that grows to show everything typed in it. A line
 * description is one line of text to JobTread, so Enter and pasted line breaks
 * become spaces; the field only WRAPS, it never holds a second paragraph.
 */
function WrapField({
  value,
  onChange,
  className = "",
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
      }}
      className={`block resize-none overflow-hidden break-words ${className}`}
      {...props}
    />
  );
}

/** Re-exported: this card owned it before /bill wanted the same answer. */
export { isImageFile, flatImageSrc } from "@/components/InvoiceViewer";

/**
 * The bill's backup in Google Drive — the filed PDF and the Customer/Job/month
 * folder around it. Fetched HERE rather than threaded from the two hosts: both
 * already fetch the JobTread attachment and would each need the same second
 * request, and this one is best-effort (null until it answers, "" for a link
 * Drive can't supply, and no error surface at all).
 *
 * The Assistant has no Drive grant, so /api/bill/drive asks the Apps Script web
 * app, which resolves both from the Expenditure row's file link.
 */
interface DriveBackup {
  fileUrl: string;
  fileName: string;
  folderUrl: string;
  folderName: string;
}

function useDriveBackup(docId: string | undefined): DriveBackup | null {
  const [drive, setDrive] = useState<DriveBackup | null>(null);
  useEffect(() => {
    let cancelled = false;
    setDrive(null);
    if (!docId) return;
    fetch(`/api/bill/drive?docId=${encodeURIComponent(docId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j) return;
        setDrive({
          fileUrl: j.fileUrl ?? "",
          fileName: j.fileName ?? "",
          folderUrl: j.folderUrl ?? "",
          folderName: j.folderName ?? "",
        });
      })
      .catch(() => {
        /* best-effort — no Drive links is fine */
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);
  return drive;
}

/** The bill the card is coding, as both callers can describe it. */
export interface CodingBill {
  id: string;
  label: string;
  /** The vendor's name. When the label starts with it, that part links to the
      vendor's page (/vendors). */
  vendor?: string;
  cost: number;
  status?: string;
  reviewed?: boolean;
  /** On a customer invoice already — coding goes read-only rather than
      changing numbers the client has been sent. */
  invoiced?: boolean;
  /** The job's Phase — what says whether this bill's sales tax is recoverable. */
  jobPhase?: string | null;
  /** JobTread's own document number, shown as the Bill Number placeholder. */
  number?: string | null;
  issueDate?: string | null;
  /** JobTread's "Payment Due" — when the VENDOR's invoice is due, which is not
      the billing month (`issueDate`). Empty when the bill is on net terms. */
  dueDate?: string | null;
  /** Net terms in days, set only when there is no explicit due date. */
  dueDays?: number | null;
  /** "Bill" | "Expense" — with `qboDocumentType`, the bill's type. */
  name?: string;
  /** QuickBooks "Push as": "bill" | "purchase" (Expense) | null (Bill). */
  qboDocumentType?: string | null;
}

/**
 * One line of that bill — the same shape as Board's JobBillLine, deliberately.
 * The card hands lines back to host callbacks (leafOf, buybackLineById, …), so
 * a narrower type here would make those callbacks unassignable; matching the
 * wider shape is what lets Board pass its own functions in unchanged.
 */
export interface CodingLine {
  id: string;
  docId: string;
  /** draft | pending | approved — draft cost isn't committed spend yet. */
  billStatus: string;
  name: string;
  cost: number;
  quantity?: number;
  unitCost?: number;
  /** The cost-code number the line sits on today. */
  code: string;
  codeName: string;
  jobCostItemId: string | null;
}

/** The bill math from billLineMath, as the card consumes it. */
interface CardMath {
  isDraft: boolean;
  subtotal: number;
  total: number;
  deTax: (stored: number) => number;
  targets: { qty: number; preTaxUnit: number; curPreTaxUnit: number }[];
}

/**
 * Everything the card needs from its host. Deliberately a single object rather
 * than forty props: both callers assemble one of these from state they already
 * hold, and a new field added here shows up as one compile error per caller
 * instead of silently rendering nothing on one of them.
 */
export interface CodingCardCtl {
  /* ---- what is being coded ---- */
  bill: CodingBill | null;
  lines: CodingLine[];
  math: CardMath;
  jobId: string;
  /** Office-edited wording (Admin → Page Text). */
  c: (key: string) => string;

  /* ---- gates ---- */
  /** COMPANION_WRITES_ENABLED, as the server reported it. */
  writes: boolean;
  /** The caller holds "bill-manage" (views.ts): tax, type, due date, filing,
      add/delete/combine/buyback/split lines, client access and void. Without
      it (a lead) the card codes lines and nothing else. */
  manage: boolean;

  /* ---- coding ---- */
  codeOptions: Option[];
  /** The budget leaf a line is coded to right now, staged edits included. */
  leafOf: (l: CodingLine) => string;
  /** …and that leaf's cost-code number. */
  codeOf: (l: CodingLine) => string;
  /** Stage a line onto a leaf. Whether that writes now or on a later Sync is
      the host's business, not the card's. */
  stageLine: (lineId: string, leafId: string, originalLeafId: string | null) => void;
  /** Line ids moved from where JobTread has them — drives the "moved from" mark. */
  staged: { has: (lineId: string) => boolean };
  /** Dollars left on a cost code, or null when the host has no figure for it. */
  remainingFor: (code: string) => number | null;
  bulkCode: string;
  setBulkCode: (v: string) => void;
  applyCodeToAll: (leafId: string) => void;

  /* ---- line fields (draft bills only) ---- */
  edits: Record<string, LineEdit | undefined>;
  setLineEdit: (lineId: string, patch: LineEdit) => void;

  /* ---- document-level sales tax ---- */
  taxEdit: string | null;
  storedTax: number;
  taxView: number;
  setTax: (v: string) => void;

  /* ---- reviewed marker ---- */
  toggleReviewed: (docId: string, reviewed: boolean) => void;

  /* ---- payment due date (a JobTread write, straight away) ---- */
  /** Set the bill's "Payment Due" date, or clear it with "" to put the bill back
      on net-30. Absent = the host offers no due-date edit and the field renders
      read-only. Unlike the coding below, this writes on change rather than
      waiting for the host's Save: it changes no money, and a date the office
      types is the answer, not a staged proposal. */
  setDueDate?: (dueDate: string) => void;
  /** A due-date write is in flight on the host. */
  dueDateSaving?: boolean;

  /* ---- bill type (staged; the host's Save writes it) ---- */
  /** Pick the bill's type: its name AND QuickBooks' "Push as" (/api/bill-fields).
      `bill.name`/`bill.qboDocumentType` should show the staged pick. Absent =
      the host offers no type edit and the toggle does not render. */
  setBillType?: (t: "Bill" | "Expense") => void;

  /* The card carries NO commit of its own. Both hosts dock Save Changes in
     their own action bar — the board's is pinned to the foot of the screen at
     every width, so a copy in this card was a second button for one write,
     on screen at the same time as the first. */

  /* ---- needs-review flag (companion-local, NOT a JobTread write) ---- */
  /** Flag a bill for a correction this app cannot make itself — a paid,
      invoiced or QuickBooks-pushed bill that needs work in JobTread or
      QuickBooks — with a note saying what. Absent = the host offers no flag and
      the block does not render. */
  review?: {
    flagged: boolean;
    note: string;
    setNote: (v: string) => void;
    /** `true` flags (or re-saves the note), `false` clears the flag. */
    save: (flagged: boolean) => void;
    saving: boolean;
    msg: string;
    by?: string;
    at?: string;
  };

  /* ---- per-bill approve (JobTread status write) ---- */
  /** Approve THIS bill in JobTread. Absent = the host offers no per-bill
      approve, and the button doesn't render (the needs-coding queue). */
  approveBill?: (docId: string) => void;
  /** An approve write is in flight on the host. */
  approvingBill?: boolean;

  /* ---- delete (owner, 2026-12-01: admin deletes, office and lead mark) ---- */
  /** Called after an admin deleted the bill (/api/delete-bill: gone from
      JobTread, sheet row kept as deleted, PDF quarantined, a full copy kept in
      the app). Absent = no Delete section. The card runs the confirm and the
      request; the host only decides where to go next. */
  onVoided?: () => void;
  /** STAGE the delete (one save rule): the host's Save writes /api/delete-bill.
      When set, the admin's Delete toggles this instead of writing, and
      `onVoided` is the host's own after-save hook. */
  stageVoid?: () => void;
  /** The staged delete / add / buyback / void, so the rows can say so
      (useLineOps.ts). The bill page passes it for split lines only: it still
      writes delete, add and buyback at once (no `stageVoid` there). Absent =
      no Split. */
  lineOps?: LineOpsView;
  /** Why approving is blocked right now (staged coding not yet synced), else
      null. Approving locks a draft's descriptions and quantities in JobTread,
      so unsynced coding has to reach JobTread first. */
  approveBlocked?: string | null;

  /* ---- structural edits. One save rule (Phase 6): a host that passes
     `lineOps` STAGES delete, add, buyback and void behind its Save; the bill
     page still writes them at once. Combine stages on both. ---- */
  isCombinable: (l: CodingLine) => boolean;
  anyCombinable: boolean;
  combineSelected: string[];
  toggleCombineSel: (id: string) => void;
  combineCodeSet: Set<string>;
  combineHasEdit: boolean;
  canCombine: boolean;
  combining: boolean;
  /** STAGE the merge. It no longer writes — the host holds it and Save applies
      it, before the line writes, because it deletes lines those would target. */
  combineRows: () => void;
  combineMsg: string;
  /** The merge waiting for Save, so the rows it touches can say so. Null when
      nothing is staged. */
  combinePending?: { keepId: string; deleteIds: string[] } | null;
  /** Drop the staged merge without saving. */
  cancelCombine?: () => void;

  /** The line a buyback write is currently on, "" when idle. */
  buybackId: string;
  /** Move ONE line to the Shop bill. Returns when that write has settled, so
      the picker below can walk a multi-line selection in order. */
  buybackLineById: (l: CodingLine, name: string, extended: number) => Promise<void>;
  /** Split the bill: the given lines move to a new draft bill on the same job
      (/api/split-bill). The host reloads and says what happened. Absent on a
      host that has not wired it, and then the button does not show. */
  splitBill?: (docId: string, lineIds: string[]) => Promise<void>;
  /** Re-read the bill after Replace Invoice wrote its lines and file. Absent
      on a host that has not wired it, and then the button does not show. */
  reloadBill?: () => Promise<void>;

  deletingLineId: string;
  deleteLineById: (id: string, label: string) => void;
  deleteLineMsg: string;

  addingLine: boolean;
  setAddingLine: (v: boolean) => void;
  newLine: { name: string; quantity: string; unitCost: string; code: string };
  setNewLine: Dispatch<
    SetStateAction<{ name: string; quantity: string; unitCost: string; code: string }>
  >;
  addLine: () => void;
  addLineSaving: boolean;
  addLineMsg: string;
  setAddLineMsg: (v: string) => void;

  /* ---- the scan ---- */
  files: BillFile[];
  filesLoading: boolean;
  /**
   * The card IS the host's content, rather than one panel beside others.
   *
   * Two things follow, and both are wrong the other way round. It stops
   * capping its own height and scrolling inside itself — right for a docked
   * column that must not outgrow the viewport, a nested scrollbox on an
   * ordinary page. And it drops the "Coding" label and the bill's name, which
   * the host's own page header already carries.
   */
  standalone?: boolean;

  /** Keep the "Coding" label and the bill's name, but drop the height cap and
      the inner scroll, so the PAGE scrolls the card. The host must not be
      sticky: a sticky column taller than the viewport strands its own bottom. */
  scrollWithPage?: boolean;

  /** Drop the "Coding" caption over the card (the Jobs page, 2026-11-01). */
  hideLabel?: boolean;

  /** Height cap on the scan thumbnail. The board's panel is STICKY, so a tall
      scan there pins the column's top and strands its bottom — hence the 32rem
      default. A host that is an ordinary scrolling page (the bill page) passes
      a taller one, because there it costs nothing. */
  scanMaxHClass?: string;

  /** Where the bill's actions render (the JobTread link, History, the file
      links, the needs-review note, Drive, client access, Void). A host with
      its own bottom actions menu (the bill page) passes an element in it;
      without one the card shows them in an Actions footer of its own. Either
      way the markup is this card's, so every host shows the same list.
      `null` means the host's menu has not mounted yet — render nothing. */
  actionsSlot?: HTMLElement | null;
  /** The Jobs page's wide layout: the bill's own buttons (Link to Task, Bill/Expense, Flag,
      Bill actions, Mark reviewed) ride in a bar above the card instead of inside it. */
  actionsBar?: boolean;
  /** The bar's ‹ › arrows: the bill before and after this one in the list (missing = none). */
  step?: { prev?: () => void; next?: () => void };
  /** A host's own action, shown in the actions list above Void. */
  extraActions?: React.ReactNode;

  /* ---- filing ---- */
  billNumberDraft: string;
  setBillNumberDraft: (v: string) => void;
  saveBillNumber: () => void;
  billNumberSaving: boolean;
  monthOptions: { value: string; label: string }[];
  setBillingMonth: (ym: string) => void;
  monthSaving: boolean;
  reassignJob: (j: JobRef) => void;
  /** Change the bill's vendor (delete + recreate). A host that omits it shows no picker. */
  changeVendor?: (v: VendorRef) => void;
  reassigning: boolean;
  filingMsg: string;
}

export function BillCodingCard({ ctl }: { ctl: CodingCardCtl }) {
  const canJournal = useAccess().can("journal");
  const {
    bill,
    lines,
    math,
    jobId,
    c,
    writes,
    manage: holdsManage,
    codeOptions,
    leafOf,
    codeOf,
    stageLine,
    staged,
    remainingFor,
    bulkCode,
    setBulkCode,
    applyCodeToAll,
    edits,
    setLineEdit,
    taxEdit,
    storedTax,
    taxView,
    setTax,
    toggleReviewed,
    setDueDate,
    dueDateSaving,
    setBillType,
    review,
    approveBill,
    approvingBill,
    approveBlocked,
    onVoided,
    stageVoid,
    lineOps,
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
    reloadBill,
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
    standalone = false,
    scrollWithPage = false,
    scanMaxHClass = "max-h-[32rem]",
    actionsSlot,
    actionsBar = false,
    extraActions,
    billNumberDraft,
    setBillNumberDraft,
    saveBillNumber,
    billNumberSaving,
    monthOptions,
    setBillingMonth,
    monthSaving,
    reassignJob,
    changeVendor,
    reassigning,
    filingMsg,
  } = ctl;
  /** Docked in a sticky column: capped at the viewport, scrolling inside itself. */
  const boxed = !standalone && !scrollWithPage;
  /** The zoomed scan opens to the left of this, so the lines stay beside it:
   *  the card, or — when the scan sits beside the lines (`wide`) — the lines'
   *  own column, so the zoom covers the small scan too (owner, 2026-11-01). */
  const cardRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  /** Docked (Tracking Sheets, the popup), the scan goes beside the lines once
      the card BODY is wide enough for both — its own width, not the screen's,
      because the board's columns are dragged to any size. 44rem is two
      phone-width columns: the lines need no less than a phone gives them. */
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!bodyEl || standalone) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 704));
    ro.observe(bodyEl);
    return () => ro.disconnect();
  }, [bodyEl, standalone]);
  // Either field can say Expense — "Push as Expense" may be set in JobTread alone.
  const isExpense = bill?.qboDocumentType === "purchase" || bill?.name === "Expense";

  // The bill's Drive backup, beside the JobTread attachment the hosts fetch.
  const drive = useDriveBackup(bill?.id);

  // "Recode All Lines" is a BUTTON that opens a dialog, never an open cost-code
  // field sitting above the list — inline, that field read as the first line's
  // own code. The button moved to the top of the list; the picker did not.
  /**
   * Client access — open on demand, never on mount. The list costs two JobTread
   * reads, and a card that opened them for every bill you click would pay for
   * them on the many bills nobody shares.
   */
  const [accessOpen, setAccessOpen] = useState(false);

  // Delete (owner, 2026-12-01): admin deletes, office and lead mark for
  // deletion. The section and its requests live in BillDeleteSection.tsx.
  const { role } = useAccess();
  const voidStaged = Boolean(bill && lineOps?.voids.has(bill.id));

  const [recodeAllOpen, setRecodeAllOpen] = useState(false);

  // Buyback is a dialog too, for the same reason. It used to be a bare arrow
  // on every line — an unlabelled icon that wrote to JobTread on ONE click, and
  // whose neighbour is Delete. It sits by "Flag for review" now: one labelled
  // button, and the lines it moves are ticked in the dialog it opens.
  const [buybackOpen, setBuybackOpen] = useState(false);
  const [buybackSel, setBuybackSel] = useState<string[]>([]);
  const [buybackRunning, setBuybackRunning] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitSel, setSplitSel] = useState<string[]>([]);
  /** A split pair's second-line quantity while it is being typed, by add key. */
  const [partnerQtyText, setPartnerQtyText] = useState<Record<string, string>>({});
  const [splitRunning, setSplitRunning] = useState(false);
  // "Buy back the entire bill" reassigns to Ascent - Shop, so the browser needs
  // that job's id. /api/shop-job resolves it the same way buyback itself does
  // (by name, server-side), so the UI never grows a second idea of which job
  // Shop is. Fetched on first open, not on mount — most bills never buy back.
  const [shopJobId, setShopJobId] = useState("");

  // CREATE FILE — the missing vendor invoice, written by us. Local to the card
  // rather than threaded through CodingCardCtl: every host fetches the bill's
  // files the same way, so the card can re-read them itself after the write and
  // no caller needs a new prop. `madeFiles` is that re-read; it shows the new
  // PDF straight away while the host's own cache still says the bill has none.
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [createFileDesc, setCreateFileDesc] = useState("");
  // The header facts on the record — pre-filled from the bill, but every one
  // of them is a text field: a hand-entered bill can have the vendor's name
  // misspelled, or the office wants "Ascent - Shop" to read as plain "Shop" on
  // paper. Blank fields fall back to the bill's own value server-side, so a
  // slow prefill fetch never blocks typing the one field that matters, the
  // description.
  const [createFileFields, setCreateFileFields] = useState({
    vendor: "",
    billNumber: "",
    job: "",
    customer: "",
    issueDate: "",
    dueDate: "",
  });
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [creatingFile, setCreatingFile] = useState(false);
  const [createFileMsg, setCreateFileMsg] = useState("");
  const [madeFiles, setMadeFiles] = useState<BillFile[]>([]);
  // madeFiles first: after Create File or Replace Invoice it is the bill's
  // fresh file list, and the host's own copy is the one from before the save.
  const shownFiles = madeFiles.length ? madeFiles : files;
  const [replaceOpen, setReplaceOpen] = useState(false);

  // Pre-fill the moment the dialog opens — read fresh rather than assembled
  // from what the card already has, because vendor and customer names aren't
  // otherwise known here (CodingBill carries no vendor field).
  useEffect(() => {
    if (!createFileOpen || !bill) return;
    let cancelled = false;
    setPrefillLoading(true);
    fetch(`/api/bill/create-file?docId=${encodeURIComponent(bill.id)}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j || j.error) return;
        setCreateFileFields({
          vendor: j.vendor ?? "",
          billNumber: j.billNumber ?? "",
          job: j.job ?? "",
          customer: j.customer ?? "",
          issueDate: j.issueDate ?? "",
          dueDate: j.dueDate ?? "",
        });
      })
      .catch(() => {
        /* the office can still type every field by hand */
      })
      .finally(() => {
        if (!cancelled) setPrefillLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [createFileOpen, bill]);

  const setCreateFileField =
    (key: keyof typeof createFileFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setCreateFileFields((f) => ({ ...f, [key]: e.target.value }));

  const createFile = async () => {
    if (!bill || !createFileDesc.trim()) return;
    setCreatingFile(true);
    setCreateFileMsg("");
    try {
      const r = await fetch("/api/bill/create-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docId: bill.id,
          description: createFileDesc.trim(),
          ...createFileFields,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setCreateFileOpen(false);
      setCreateFileDesc("");
      setCreateFileMsg("File created and attached.");
      // Re-read the bill's files so the new PDF renders here immediately. The
      // host's own list refreshes on its next load.
      const f = await fetch(`/api/bill/files?docId=${encodeURIComponent(bill.id)}`)
        .then((x) => x.json())
        .catch(() => null);
      if (f?.files) setMadeFiles(f.files);
    } catch (e) {
      setCreateFileMsg(e instanceof Error ? e.message : "Could not create the file.");
    } finally {
      setCreatingFile(false);
    }
  };

  // Is the merge PICKER open? The tick boxes used to sit on every combinable
  // line all the time — a column of empty boxes down a bill nobody was merging,
  // and the commonest question they raised was "what are these for". "Combine"
  // opens them now, and it is the only thing that does.
  const [combineOpen, setCombineOpen] = useState(false);

  // The two bill-level tools, now above the list they act on. Each keeps the
  // condition it was rendered on before, so neither appears where it used to
  // be hidden.
  const showRecodeAll = Boolean(
    bill && !bill.invoiced && codeOptions.length > 0 && lines.length > 1,
  );
  const manage = writes && holdsManage;
  const showCombine = Boolean(bill && !bill.invoiced && manage && anyCombinable);
  // Same gate the per-line arrow carried: draft-only and writes-gated, because
  // buyback deletes a line off this bill and adds it to another.
  const showBuyback = Boolean(bill && math.isDraft && manage && lines.length > 0);

  // A different bill in the panel closes the dialog: it was opened against the
  // bill that was on screen, and its pick applies to whatever is open now.
  useEffect(() => {
    setRecodeAllOpen(false);
    setCombineOpen(false);
    setBuybackOpen(false);
    setBuybackSel([]);
    setSplitOpen(false);
    setSplitSel([]);
    setPartnerQtyText({});
    setCreateFileOpen(false);
    setCreateFileDesc("");
    setCreateFileMsg("");
    setMadeFiles([]);
    setReplaceOpen(false);
  }, [bill?.id]);

  /** Every line the buyback dialog can offer, with the pre-tax dollar amount
   *  the write sends — the same figure the line row shows, read off the same
   *  math, so the dialog and the list can't disagree. */
  const buybackRows = lines.map((l, i) => {
    const t = math.targets[i];
    return {
      line: l,
      name: edits[l.id]?.name ?? l.name ?? "Line item",
      extended: t ? round2(t.qty * t.preTaxUnit) : math.deTax(l.cost),
    };
  });
  const buybackTotal = buybackRows
    .filter((r) => buybackSel.includes(r.line.id))
    .reduce((sum, r) => sum + r.extended, 0);

  /*
   * SPLIT LINE (owner, 2026-12-10): one vendor line becomes two joined lines,
   * so its cost can go to two cost codes. Split halves the quantity at the
   * same unit price; changing either quantity gives the other the rest, so
   * the pair always totals the original line. STAGED like every money edit:
   * the first line is the original, edited in place, and the second is a
   * staged add marked `splitOf` (useLineOps.ts), drawn under it. Save writes
   * both; after that they are two ordinary lines. Each line's cost is held
   * in whole cents the way JobTread rounds it (pairCents), so the pair adds
   * up to the original to the cent.
   */
  const splitAdds =
    lineOps && bill
      ? lineOps.adds.filter(
          (a) => a.docId === bill.id && a.splitOf && lines.some((l) => l.id === a.splitOf),
        )
      : [];
  const partnerOf = (lineId: string) => splitAdds.find((a) => a.splitOf === lineId);
  /** Splits already saved: their lines drawn together, joined like a staged pair. */
  const savedSplits = splitGroups(lines);
  /** The subtotal and total on screen with each split pair counted as the
   *  line it came from, so a split moves no money. Summed from the lines:
   *  math.total is already rounded to the cent. */
  const shownSubtotal = round2(
    lines.reduce((sum, l, i) => {
      const t = math.targets[i];
      const a = splitAdds.find((x) => x.splitOf === l.id);
      if (a) return sum + lineCents(a.splitQty ?? 0, a.preTaxUnit) / 100;
      return t ? sum + t.qty * t.preTaxUnit : sum;
    }, 0),
  );
  const shownTotal = splitAdds.length ? round2(shownSubtotal + math.total - math.subtotal) : math.total;
  /** The second line once the first holds `firstQty`: the rest of the
   *  quantity, at the price that makes JobTread store the rest of the cents. */
  const partnerPatch = (totalQty: number, unit: number, firstQty: number) => {
    const p = pairCents(totalQty, unit, firstQty);
    return { quantity: p.secondQty, unitCost: p.secondUnit };
  };
  const splitLine = (l: CodingLine, qty: number, unit: number) => {
    const halves = evenSplit(qty);
    if (!bill || !lineOps || !halves) return;
    const leaf = leafOf(l);
    setLineEdit(l.id, { quantity: String(halves.first) });
    lineOps.stageAdd({
      docId: bill.id,
      name: (edits[l.id]?.name ?? l.name ?? "").trim() || "Line item",
      // Sales tax is a line of its own, so the price on screen is the price
      // stored (billLineMath): no gross-up. `preTaxUnit` is the shared price
      // shown; `unitCost` is what is written (see partnerPatch).
      preTaxUnit: round2(unit),
      ...partnerPatch(qty, unit, halves.first),
      jobCostItemId: leaf || undefined,
      description: descriptionForCode(leaf, codeOptions),
      splitOf: l.id,
      splitQty: qty,
    });
  };
  const unsplitLine = (l: CodingLine, key: string, qty: number) => {
    lineOps?.unstageAdd(key);
    setLineEdit(l.id, { quantity: qty === l.quantity ? undefined : String(qty) });
  };

  /** Run the ticked lines, one write each. Repeat writes against the same
   *  source bill land on the SAME Shop bill (buybackLine's externalId
   *  idempotency), so a selection needs no batch endpoint — only an order.
   *  ponytail: each write re-reads the bill, so N lines cost N reloads.
   *  Batch it server-side if the office starts moving whole bills. */
  /** The button itself, so the review row and the fallback row render the SAME
   *  control rather than two that drift apart. */
  const openBuyback = () => {
    setBuybackSel([]);
    setBuybackOpen(true);
    if (!shopJobId) {
      void fetch("/api/shop-job")
        .then((r) => r.json())
        .then((j) => setShopJobId(String(j?.id ?? "")))
        .catch(() => setShopJobId("")); // no id → the whole-bill row stays hidden
    }
  };
  const buybackBusy = buybackRunning || Boolean(buybackId);

  // SPLIT (owner, 2026-11-02): same gates as buyback — draft, writes on — and a
  // second line, since a split needs one to stay and one to go.
  const showSplit = Boolean(bill && math.isDraft && manage && lines.length > 1 && splitBill);
  /** A ticked line with unsaved coding would move with JobTread's old values. */
  const splitUnsaved = buybackRows.filter(
    (r) => splitSel.includes(r.line.id) && (staged.has(r.line.id) || edits[r.line.id] !== undefined),
  );
  const splitTotal = buybackRows
    .filter((r) => splitSel.includes(r.line.id))
    .reduce((sum, r) => sum + r.extended, 0);
  const splitBlocked =
    splitSel.length === 0
      ? "Tick the lines that go on the new bill."
      : splitSel.length >= lines.length
        ? "Leave at least one line on this bill."
        : combinePending
          ? "Save or cancel the staged combine first."
          : splitUnsaved.length > 0
            ? "Save the coding on the ticked lines first — the split copies what JobTread holds."
            : "";
  const openSplit = () => {
    setSplitSel([]);
    setSplitOpen(true);
  };
  const runSplit = async () => {
    if (!bill || !splitBill || splitBlocked || splitRunning) return;
    setSplitRunning(true);
    try {
      await splitBill(bill.id, splitSel);
    } finally {
      setSplitRunning(false);
      setSplitSel([]);
      setSplitOpen(false);
    }
  };

  const runBuyback = async () => {
    const picked = buybackRows.filter((r) => buybackSel.includes(r.line.id));
    if (picked.length === 0 || buybackRunning) return;
    setBuybackRunning(true);
    try {
      for (const r of picked) {
        await buybackLineById(r.line, r.name, r.extended);
      }
    } finally {
      setBuybackRunning(false);
      setBuybackSel([]);
      setBuybackOpen(false);
    }
  };

  // THE BILL'S ACTIONS — the things you open or do ONCE to a bill, kept off the
  // coding surface so the lines read without them. One list for every host:
  // the bill page puts it in its bottom Actions drawer (`actionsSlot`); the
  // Tracking Sheets column and the popup show it in the card's own footer.
  //
  // One layout rule throughout: every section is a caption, a quiet line
  // saying what it is for, then its control. Places to GO are rows in one
  // list (↗ leaves the app, › stays in it). Things to DO are full-width
  // buttons — secondary, except Void, which is last and the only red one.
  const actionFiles = shownFiles.filter((f) => f.url);
  const actionNote = "mb-2 text-[11px] text-neutral-500 dark:text-neutral-400";
  const actionBtn = "w-full";
  const billActions = bill ? (
    <div className="divide-y divide-line-soft text-left [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
      <section>
        <SectionLabel className="mb-2">Open</SectionLabel>
        <ListCard>
          <ListRow
            href={`https://app.jobtread.com/jobs/${jobId}/documents/${bill.id}`}
            external
            label="JobTread"
            desc="This bill in JobTread"
          />
          {actionFiles.map((f) => (
            <ListRow
              key={f.id}
              href={isImageFile(f) ? f.url : namedPdfHref(f, false)}
              external
              label="Invoice"
              desc={f.name || "The attached file"}
            />
          ))}
          {/* A PDF saved from JobTread's own link keeps its long code as the
              name, so the save goes through the app, under the Drive name
              when the filed backup has one (else JobTread's). */}
          {actionFiles
            .filter((f) => !isImageFile(f))
            .map((f) => {
              const named = { url: f.url, name: drive?.fileName || f.name };
              return (
                <ListRow
                  key={`${f.id}-save`}
                  href={namedPdfHref(named, true)}
                  download={billPdfName(named.name, f.url ?? "")}
                  label="Download invoice"
                  desc={billPdfName(named.name, f.url ?? "")}
                />
              );
            })}
          {/* The Drive backup the hourly mirror keeps. Its filename is the one
              the re-file pipeline rewrites from this bill's coding, so it is
              where you check that a recode reached the filed backup. */}
          {drive?.fileUrl && (
            <ListRow
              href={drive.fileUrl}
              external
              label="Drive backup"
              desc={drive.fileName || "The filed PDF"}
            />
          )}
          {drive?.folderUrl && (
            <ListRow
              href={drive.folderUrl}
              external
              label="Drive folder"
              desc={drive.folderName || "Where the backup is filed"}
            />
          )}
          {/* Every write the app made to this bill, from the Financial Journal —
              only for someone who can open it (admin by default). */}
          {canJournal && (
            <ListRow
              href={`/journal?docId=${encodeURIComponent(bill.id)}`}
              label="History"
              desc="Every change the app made to this bill"
            />
          )}
        </ListCard>
      </section>

      {/* Filing — bill number, billing month and job. Writes-gated like the
          rest of the card, and hidden on an invoiced bill, whose month and
          job are fixed by what the client was already sent. */}
      {manage && !bill.invoiced && (
        <section className="space-y-3">
          <SectionLabel>Filing</SectionLabel>
          {/* Vendor Bill Number (JobTread externalId); commits on blur.
              JobTread's own document number is the placeholder when unset. */}
          <div>
            <Label htmlFor="filing-bill-number">Bill number</Label>
            <Input
              id="filing-bill-number"
              type="text"
              value={billNumberDraft}
              maxLength={32}
              disabled={billNumberSaving || monthSaving || reassigning}
              onChange={(e) => setBillNumberDraft(e.target.value)}
              onBlur={saveBillNumber}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder={bill.number ? `#${bill.number}` : "Invoice / bill number"}
              className="font-mono"
            />
          </div>
          <div>
            <Label htmlFor="filing-billing-month">Billing month</Label>
            <Select
              id="filing-billing-month"
              disabled={monthSaving || reassigning}
              value={(bill.issueDate ?? "").slice(0, 7)}
              onChange={(e) => setBillingMonth(e.target.value)}
            >
              <option value="">— set billing month —</option>
              {monthOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <ClosedMonthNote ym={(bill.issueDate ?? "").slice(0, 7)} />
          </div>
          {/* Draft-only: JobTread locks a committed bill, and the move is a
              delete+recreate. The picker is an action, not a selection — what
              it displays stays this bill's job — so the move runs off onSelect. */}
          {math.isDraft && (
            <div>
              <Label>Move to job</Label>
              <JobPicker
                value={jobId}
                includeAll={false}
                placeholder={c("recode.placeholder.chooseJob")}
                onChange={() => {}}
                onSelect={(j) => {
                  if (j) reassignJob(j);
                }}
              />
            </div>
          )}
          {/* Draft-only, same reason: JobTread can't change a bill's vendor, so
              the old draft is deleted and recreated under the new one. */}
          {math.isDraft && changeVendor && (
            <div>
              <Label htmlFor="filing-change-vendor">Change vendor</Label>
              <ChangeVendor disabled={reassigning} onPick={changeVendor} />
            </div>
          )}
          {(monthSaving || reassigning) && (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {reassigning ? "Moving…" : "Saving…"}
            </p>
          )}
          {filingMsg && (
            <Banner tone="neutral" className="!px-2 !py-1.5 !text-[11px]">
              {filingMsg}
            </Banner>
          )}
        </section>
      )}

      {/* Needs review — the note on a flagged bill: a correction this app cannot
          make itself. Companion-local, NOT a JobTread write, so an invoiced
          bill still gets it. The flag itself is the button on the bill. */}
      {review && (
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <SectionLabel>Needs review</SectionLabel>
            {review.flagged && <Chip tone="warning">⚑ Flagged</Chip>}
          </div>
          <p className={actionNote}>
            For a fix this app can&rsquo;t make — a paid, invoiced, or QuickBooks-pushed bill that
            needs work in JobTread or QuickBooks.
          </p>
          <Textarea
            value={review.note}
            onChange={(e) => review.setNote(e.target.value)}
            placeholder="What needs fixing?"
            rows={2}
          />
          <Button
            variant="secondary"
            size="sm"
            className={`mt-2 ${actionBtn}`}
            disabled={review.saving}
            onClick={() => review.save(true)}
            title="Saves the note and flags the bill"
          >
            {review.saving ? <Spinner className="mr-1.5" /> : null}
            {review.flagged ? "Save note" : "Save note and flag"}
          </Button>
          {(review.msg || (review.flagged && review.by)) && (
            <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              {review.msg ||
                `Flagged by ${review.by}${
                  review.at
                    ? ` · ${new Date(review.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                    : ""
                }`}
            </p>
          )}
        </section>
      )}

      {/* Client access — this bill on the client's "Document Access" list in
          JobTread. Not hidden on an invoiced bill: that is exactly the one a
          client asks to see. */}
      {manage && (
        <section>
          <SectionLabel className="mb-2">Client access</SectionLabel>
          <p className={actionNote}>Let the client open this vendor invoice in JobTread.</p>
          <Button
            variant="secondary"
            size="sm"
            className={actionBtn}
            onClick={() => setAccessOpen((o) => !o)}
          >
            {accessOpen ? "Hide client access" : "Share this bill"}
          </Button>
          {accessOpen && (
            <div className="mt-2">
              <DocumentAccess docId={bill.id} scopeLabel="this bill" />
            </div>
          )}
        </section>
      )}

      {/* The host's own actions (the bill page's tracking-sheet push). */}
      {/* `empty:hidden`: the push renders nothing for a job with no sheet. */}
      {extraActions && <section className="empty:hidden">{extraActions}</section>}

      {/* DELETE. Admin deletes; office and lead mark for deletion. Not
          offered on an invoiced bill: its figures are already on the client's
          invoice. Last, so it is never the first thing a thumb lands on. */}
      {(stageVoid || onVoided) && !bill.invoiced && (
        <BillDeleteSection
          docId={bill.id}
          label={bill.label}
          role={role}
          canDelete={role === "admin" && manage}
          staged={voidStaged}
          stageDelete={stageVoid}
          onDeleted={onVoided}
          noteClass={actionNote}
          btnClass={actionBtn}
        />
      )}
    </div>
  ) : null;
  /** The card's own Actions footer, for a host with no actions menu. */
  const [footerOpen, setFooterOpen] = useState(false);
  /** The Bill / Expense pills, in the card's header or in the wide layout's bar. */
  const typeToggle = bill && setBillType ? (
    manage ? (
      <span
        className="inline-flex"
        title="Bill: paid later, on terms. Expense: already paid. QuickBooks records it the same way."
      >
        <Segmented
          label="Bill or expense"
          value={isExpense ? "Expense" : "Bill"}
          options={[
            { value: "Bill", label: "Bill" },
            { value: "Expense", label: "Expense" },
          ]}
          onChange={(t) => {
            const on = (isExpense ? "Expense" : "Bill") === t;
            const qbo = t === "Expense" ? "purchase" : "bill";
            // "On" trusts either field, so a tap on it still writes when the two disagree.
            if (!on || bill.name !== t || (bill.qboDocumentType ?? "bill") !== qbo) setBillType(t);
          }}
        />
      </span>
    ) : (
      <span className="font-semibold text-neutral-700 dark:text-neutral-300">{isExpense ? "Expense" : "Bill"}</span>
    )
  ) : null;
  // Due date as ONE chip: the word and the date never part, and the date field
  // is wide enough that a phone draws "Dec 16, 2026" on one line instead of
  // stacking it three high in a squeezed column.
  const dueBox = bill ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <label className="relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-page py-0.5 pl-2.5 pr-1 text-xs dark:bg-ink-raised text-neutral-500 dark:text-neutral-400">
        <span className="font-semibold">Due</span>
        {/* No date yet: a quiet dash, with the date field laid invisibly over the
            pill so a tap still opens the date picker. */}
        {!bill.dueDate && <span className="px-1.5 py-1 tabular-nums">—</span>}
        <input
          type="date"
          value={(bill.dueDate ?? "").slice(0, 10)}
          min={(bill.issueDate ?? "").slice(0, 10) || undefined}
          disabled={!setDueDate || !manage || Boolean(dueDateSaving)}
          onChange={(e) => setDueDate?.(e.target.value)}
          title="Payment due — the date this vendor invoice has to be paid. JobTread calls it Payment Due."
          className={`${quietSm} whitespace-nowrap !rounded-pill text-neutral-800 tabular-nums disabled:opacity-60 dark:text-neutral-100 ${
            bill.dueDate ? "w-[9.5rem] min-w-[9.5rem]" : "absolute inset-0 h-full w-full cursor-pointer opacity-0"
          }`}
        />
      </label>
      {/* A bill with no due date is not undated — it is on net terms, and
          saying which is the difference between "nobody filled this in" and
          "30 days from the bill date". */}
      {!bill.dueDate && bill.dueDays ? (
        <span className="text-xs text-neutral-500 dark:text-neutral-400">net-{bill.dueDays}</span>
      ) : null}
      {dueDateSaving && <Spinner />}
    </span>
  ) : null;
  const [linkTaskOpen, setLinkTaskOpen] = useState(false);
  const canLinkTask = useAccess().can("schedule-links") && bill?.status !== "denied" && !!jobId;
  // The phone's Tools menu also carries what the one-row header has no room for.
  const phoneTools = Boolean(bill && standalone && !actionsBar);
  // Phone: the same due date as a compact chip. The date field lies invisibly over
  // it, so a tap still opens the picker; no date reads "Due —".
  const dueChipPhone = bill ? (
    <label
      className={`relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-page px-2 py-0.5 text-xs tabular-nums dark:bg-ink-raised ${
        setDueDate && manage ? "cursor-pointer" : ""
      }`}
    >
      <span className="font-semibold">Due</span>
      <span>{bill.dueDate ? bill.dueDate.slice(5, 10) : "—"}</span>
      <Input
        type="date"
        aria-label="Payment due date"
        value={(bill.dueDate ?? "").slice(0, 10)}
        min={(bill.issueDate ?? "").slice(0, 10) || undefined}
        disabled={!setDueDate || !manage || Boolean(dueDateSaving)}
        onChange={(e) => setDueDate?.(e.target.value)}
        className="absolute inset-0 !h-full !min-h-0 w-full cursor-pointer !border-0 !bg-transparent !p-0 opacity-0 disabled:cursor-default"
      />
    </label>
  ) : null;
  const actionsDialog = bill ? (
    <Dialog
                    size="md"
                    onClose={() => setFooterOpen(false)}
                    title="Bill actions"
                    footer={
                      <Button variant="secondary" size="xs" onClick={() => setFooterOpen(false)}>
                        Close
                      </Button>
                    }
                  >
                    {actionsBar && bill.reviewed && (
                      <Button
                        variant="secondary"
                        size="xs"
                        className="mb-4 w-full"
                        onClick={() => {
                          toggleReviewed(bill.id, false);
                          setFooterOpen(false);
                        }}
                      >
                        Un-review this bill
                      </Button>
                    )}
                    {billActions}
                  </Dialog>
  ) : null;

  return (
    <>
      {/* THE HEIGHT CAP GOES ON THIS WRAPPER, not on the Card, and that is the
        whole point of the wrapper: the cap is measured from the top of the
        sticky column, and the "Coding" caption sits inside that column too. Cap
        the Card alone and the card ends one caption's height too low — which is
        how Filing kept landing behind the commit bar. Capping the pair spends
        the same budget the column actually has.
        Docked only. Standalone or scrollWithPage the PAGE scrolls, and capping
        here would put a scrollbox inside a scrollbox. */}
      <div ref={cardRef} className={boxed ? "flex max-h-below-header flex-col" : ""}>
        {!standalone && !ctl.hideLabel && <SectionLabel className="mb-2">Coding</SectionLabel>}
        {/* THE BILL'S BUTTON BAR (Jobs page, wide layout): the same card as the Tools bar,
            above the bill, so the two line up across the page. */}
        {bill && actionsBar && (
          <Card pad={false} className="mb-2 shrink-0">
            <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-3 py-2">
              {ctl.step && (
                <span className="flex items-center">
                  <IconButton
                    label="Previous bill"
                    disabled={!ctl.step.prev}
                    onClick={ctl.step.prev}
                    className="!h-7 !w-7 text-base"
                  >
                    ‹
                  </IconButton>
                  <IconButton
                    label="Next bill"
                    disabled={!ctl.step.next}
                    onClick={ctl.step.next}
                    className="!h-7 !w-7 text-base"
                  >
                    ›
                  </IconButton>
                </span>
              )}
              {typeToggle}
              <BillTaskLink
                docId={bill.id}
                jobId={jobId}
                voided={bill.status === "denied"}
                className="!min-h-0 !rounded-control !border-accent !bg-transparent !px-2.5 !py-1.5 !text-accent hover:!bg-accent/10"
              />
              {actionsSlot === undefined && (
                <Button variant="outline" size="xs" aria-haspopup="dialog" onClick={() => setFooterOpen(true)}>
                  Bill actions
                </Button>
              )}
              {/* Mark reviewed, then the same spot approves (a draft) — un-review is in Bill actions. */}
              {!bill.reviewed ? (
                <Button variant="outline" size="xs" className="ml-auto" onClick={() => toggleReviewed(bill.id, true)}>
                  Mark reviewed
                </Button>
              ) : approveBill && bill.status === "draft" ? (
                <Button
                  size="xs"
                  className="ml-auto"
                  onClick={() => approveBill(bill.id)}
                  disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                  title={approveBlocked ?? undefined}
                >
                  {approvingBill ? "Approving…" : APPROVE_SEND}
                </Button>
              ) : (
                <span className="ml-auto px-1 text-xs font-semibold text-accent">✓ Reviewed</span>
              )}
              {review && (
                <IconButton
                  disabled={review.saving}
                  onClick={() => review.save(!review.flagged)}
                  label={review.flagged ? "Clear the review flag" : "Flag for review"}
                  aria-pressed={review.flagged}
                  className={`!h-7 !w-7 text-sm ${review.flagged ? "!bg-warn/15 !text-warn" : ""}`}
                >
                  {review.saving ? <Spinner /> : "⚑"}
                </IconButton>
              )}
            </div>
            {footerOpen && actionsDialog}
          </Card>
        )}
        {!bill ? (
          <EmptyState>{c("recode.empty.selectBill")}</EmptyState>
        ) : (
          // Docked, the card is a flex column of two parts: a header that stays,
          // and a body that scrolls. `min-h-0 flex-1` lets it take what the capped
          // wrapper has left. `pad={false}` because the two parts need their own
          // padding — the header's has to reach the card edge for its hairline.
          <Card
            pad={false}
            className={
              // Standalone on a desktop the card is a two-column grid: the
              // scan pinned on the left for its full height, and on the right
              // the bill's summary over its lines, so the invoice and the
              // coding read side by side. The body below steps aside
              // (`lg:contents`) so its two parts are the grid's own cells.
              standalone
                ? "p-2 pad:p-5 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8"
                : boxed
                  ? "flex min-h-0 flex-1 flex-col"
                  : ""
            }
          >
            {/* THE HEADER STAYS PUT. Vendor and total are what you check every
            line against, so they must not scroll away with the bill.
            Three rows, each with one job: who and how much; what state the
            bill is in (lines, status, type, due date); what to do next. They
            used to share two crowded rows, which wrapped the due date into a
            sliver and pushed the buttons onto lines of their own at random.
            Standalone on a desktop it is the right-hand column's top, beside
            the scan (the Card's grid below). */}
            <div
              className={
                standalone
                  ? "mb-2 pad:mb-4 pad:border-b pad:border-line-soft pad:pb-4 lg:col-start-2 lg:row-start-1"
                  : "shrink-0 border-b border-line-soft px-4 pb-3 pt-4"
              }
            >
              {/* The host's page header already names the bill and its total
              when the card is its whole content, so standalone drops this row. */}
              {!standalone && (
              <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate text-[15px] font-semibold tracking-tight">
                    {bill.vendor && bill.label.startsWith(bill.vendor) ? (
                      <>
                        <Link
                          href={`/vendors?vendor=${encodeURIComponent(bill.vendor)}`}
                          className="hover:underline"
                          title="Open this vendor's page"
                        >
                          {bill.vendor}
                        </Link>
                        {bill.label.slice(bill.vendor.length)}
                      </>
                    ) : (
                      bill.label
                    )}
                  </p>
                {/* Same size and weight as the vendor: the two together ARE the
              bill's identity, so neither is the quiet half. */}
                {actionsBar ? (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <p className="text-2xl font-semibold tracking-tight tabular-nums">
                      {money(math.isDraft ? shownTotal : bill.cost)}
                    </p>
                    {dueBox}
                  </div>
                ) : (
                  <p className="shrink-0 text-[15px] font-semibold tracking-tight tabular-nums">
                    {money(math.isDraft ? shownTotal : bill.cost)}
                  </p>
                )}
              </div>
              )}
              {/* What state the bill is in: line count and status as one quiet
              phrase, then the type and the due date — the two you can change,
              so they alone look like controls. */}
              {/* PHONE: one row above the invoice. Left, what the bill is (status, date,
                  line count, due, terms); right, the ONE next step: Mark reviewed, then
                  Approve in the same spot. Type and the total are in the page's top row. */}
              {!actionsBar && standalone && (
                <div className="flex min-h-11 items-center gap-2 pad:hidden">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                    {bill.status && <BillStatusBadge status={bill.status} />}
                    {bill.issueDate && <span>{bill.issueDate.slice(0, 10)}</span>}
                    <span className="whitespace-nowrap">
                      · {lines.length} line{lines.length === 1 ? "" : "s"}
                    </span>
                    {dueChipPhone}
                    {!bill.dueDate && bill.dueDays ? <span>net-{bill.dueDays}</span> : null}
                    {dueDateSaving && <Spinner />}
                  </div>
                  {!bill.reviewed ? (
                    <Button variant="secondary" size="md" className="min-h-11 shrink-0 !rounded-control" onClick={() => toggleReviewed(bill.id, true)}>
                      Mark reviewed
                    </Button>
                  ) : approveBill && bill.status === "draft" ? (
                    <Button
                      size="md"
                      className="min-h-11 shrink-0 !rounded-control"
                      onClick={() => approveBill(bill.id)}
                      disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                      title={approveBlocked ?? undefined}
                    >
                      {approvingBill ? "Approving…" : "Approve"}
                    </Button>
                  ) : (
                    <span className="shrink-0 px-1 text-xs font-semibold text-accent">✓ Reviewed</span>
                  )}
                </div>
              )}
              <div
                className={`${standalone ? "max-pad:hidden" : "mt-2"} flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400`}
              >
                <span className="whitespace-nowrap">
                  {lines.length} line{lines.length === 1 ? "" : "s"}
                  {bill.status ? ` · ${bill.status}` : ""}
                </span>
                {/* Type: the name AND QuickBooks' Push as Bill/Expense. The host's
              Save writes it, and makes it this vendor's default. */}
                {setBillType && !actionsBar && typeToggle}
                {!actionsBar && dueBox}
              </div>
              {/* What to do next. The schedule task on the left; review and
              approve on the right, approve the one filled button once the bill
              is reviewed. On a phone approve takes the full width under the
              others rather than squeezing beside them. */}
              {!actionsBar && (
                <div className={`mt-3 flex flex-col gap-2 pad:flex-row pad:flex-wrap pad:items-center ${standalone ? "max-pad:hidden" : ""}`}>
                  <div className="grid grid-cols-2 gap-2 pad:contents [&>*:only-child]:col-span-2">
                  <BillTaskLink
                    docId={bill.id}
                    jobId={jobId}
                    voided={bill.status === "denied"}
                    className="!min-h-11 w-full !rounded-control pad:!min-h-9 pad:w-auto"
                  />
                  <Button
                    variant={bill.reviewed ? "ghost" : "secondary"}
                    size="xs"
                    className="min-h-11 w-full !rounded-control pad:ml-auto pad:min-h-9 pad:w-auto"
                    onClick={() => toggleReviewed(bill.id, !bill.reviewed)}
                    title={bill.reviewed ? "Tap to mark it not reviewed" : undefined}
                  >
                    {bill.reviewed ? "✓ Reviewed" : "Mark reviewed"}
                  </Button>
                  </div>
                  {/* Approve this ONE bill — the single-bill case of the closing
                row's "Approve & send to QuickBooks", same write, same gate and
                the same words (src/lib/approveCopy.ts): approving is what sends a
                bill to QuickBooks. Only a draft has a status to leave. */}
                  {approveBill && bill.status === "draft" && (
                    <Button
                      variant={bill.reviewed ? "primary" : "secondary"}
                      size="lg"
                      className="min-h-12 w-full !rounded-control pad:min-h-9 pad:w-auto pad:!py-1.5 pad:!text-xs"
                      onClick={() => approveBill(bill.id)}
                      disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                      title={approveBlocked ?? undefined}
                    >
                      {approvingBill ? "Approving…" : APPROVE_SEND}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* pb-8, not pb-3: the card now ENDS above the commit bar, so this is
            slack rather than the fix. A scroll container whose last line stops
            flush with its own bottom edge reads as cut off whether it is or
            not, and Filing is the block that gets read that way. */}
            <div
              ref={setBodyEl}
              className={
                // Side by side on a desktop: the scan pinned on the left, the
                // lines scrolling on the right. Standalone by screen width;
                // docked by the card's own width (`wide`). A phone keeps one column.
                (standalone
                  ? "lg:contents"
                  : boxed
                    ? "min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4"
                    : "px-4 pb-4 pt-4") + (wide ? " grid grid-cols-2 items-start gap-4" : "")
              }
            >
              {/* The scanned invoice, FIRST — the coding decision is read off it,
              so it opens the panel rather than sitting under a long line list.
              It scrolls away with everything else; the vendor and the total
              stay put in the header above.

              Shown as a flat image with a lightbox behind it — never an
              iframe. InvoiceViewer.tsx carries the reasoning; the cap is this
              card's own business. 32rem, because this panel is `sticky`: a
              sticky column taller than the viewport pins its own top and
              strands its bottom, so the invoice is not allowed to set the
              card's height. Reading it properly is the lightbox's job, not
              this thumbnail's. */}
              <div
                className={
                  "mb-4 border-b border-line-soft pb-4" +
                  (standalone
                    ? " sticky-below-header lg:sticky lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mb-0 lg:border-0 lg:pb-0"
                    : "") +
                  // Docked, the scroller is the card body, so pin to its top.
                  // Scrolling with the page, pin under the app header instead —
                  // top-0 parks the scan's top behind it.
                  (wide
                    ? (boxed ? " sticky top-0" : " sticky sticky-below-header") +
                      " !mb-0 !border-0 !pb-0"
                    : "")
                }
              >
                {filesLoading && <p className="text-xs text-neutral-400">Loading…</p>}
                {/* NO FILE. A bill with no document never reaches Drive, so the
                month's backup keeps a hole no amount of coding closes. Create
                File writes the missing document instead: the bill's own figures
                on Ascent paper, plus the office's note saying what the charge
                was for. Offered only while there is nothing attached — it is a
                substitute for a missing invoice, never a second copy over a
                real one. */}
                {!filesLoading && shownFiles.length === 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-neutral-400">No file attached to this bill.</p>
                    {bill && writes && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => setCreateFileOpen(true)}
                        title="Create an Ascent record PDF for this bill and attach it"
                      >
                        Create File
                      </Button>
                    )}
                  </div>
                )}
                {/* REPLACE INVOICE: the vendor sent an updated invoice. Same
                gates as Split (writes on, manage, not on a client invoice),
                and closed while coding is unsaved, because the pop-up starts
                from JobTread's lines, not the staged ones. */}
                {!filesLoading && shownFiles.length > 0 && bill && manage && !bill.invoiced && reloadBill && (
                  <div className="mb-2 flex justify-end">
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={lines.some((l) => staged.has(l.id) || edits[l.id] !== undefined)}
                      title={
                        lines.some((l) => staged.has(l.id) || edits[l.id] !== undefined)
                          ? "Save or discard your changes first"
                          : "Upload the vendor's updated invoice and change the lines to match"
                      }
                      onClick={() => setReplaceOpen(true)}
                    >
                      Replace invoice
                    </Button>
                  </div>
                )}
                {createFileMsg && (
                  <p className="mt-1.5 text-[11px] text-neutral-500">{createFileMsg}</p>
                )}
                <div className="space-y-2">
                  {shownFiles.map((f) => (
                    <InvoiceAttachment
                      key={f.id}
                      file={drive?.fileName ? { ...f, saveName: drive.fileName } : f}
                      maxHClass={scanMaxHClass}
                      // Docked beside the card only in the Tracking Sheets column.
                      // Standalone (the bill page, /bills) the space to the left is
                      // the scan column or the bill list, so it opens full screen.
                      dockLeftOf={standalone ? undefined : wide ? linesRef : cardRef}
                      hideLink
                    />
                  ))}
                </div>
              </div>

              {/* Everything under the scan, as ONE grid cell — the right-hand
                  column when standalone on a desktop, a plain block otherwise. */}
              <div
                ref={linesRef}
                className={`min-w-0${standalone ? " lg:col-start-2 lg:row-start-2" : ""}`}
              >
              {bill.invoiced && (
                <Banner tone="info" className="mb-3 !py-1.5 !text-[11px]">
                  Already on a customer invoice — coding is read-only here so recoding can&apos;t
                  change numbers already sent to the client.
                </Banner>
              )}

              {/* Bill-level tools, ABOVE the list they act on. Both apply to the
            whole bill rather than to one line, and both are things you decide
            BEFORE you start working down the lines — "code the whole thing to
            one place" is usually the first move on a bill, not the last. They
            used to sit under the list, past the tax row, where a long bill hid
            them below the fold.

            Combine writes to JobTread immediately — it is a structural merge,
            not a trial-and-error choice; a recode only stages. The hairline is
            BELOW the row here, so the tools read as a header over the list
            instead of a footer under the tax. */}
              {(showRecodeAll || showCombine || showSplit || showBuyback || (review && !actionsBar) || phoneTools) && (
                <div className="mb-2 pb-1">
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {/* The reshaping tools live in one menu, so the top of the
                        list carries one button instead of a row of them. */}
                    {!combineOpen && !combinePending && (
                      <Menu
                        trigger={
                          <Button variant="secondary" size="xs" className="shrink-0">
                            Tools ▾
                          </Button>
                        }
                      >
                        {showRecodeAll && (
                          <MenuItem onClick={() => setRecodeAllOpen(true)}>Recode All Lines</MenuItem>
                        )}
                        {showCombine && (
                          <MenuItem onClick={() => setCombineOpen(true)}>Combine lines</MenuItem>
                        )}
                        {showSplit && (
                          <MenuItem disabled={splitRunning} onClick={openSplit}>
                            {splitRunning ? "Splitting…" : "Split Bill"}
                          </MenuItem>
                        )}
                        {showBuyback && (
                          <MenuItem disabled={buybackBusy} onClick={openBuyback}>
                            {buybackRunning ? "Buying back…" : "Buy back lines"}
                          </MenuItem>
                        )}
                        {phoneTools && canLinkTask && (
                          <MenuItem className="pad:hidden" onClick={() => setLinkTaskOpen(true)}>
                            Link to Task
                          </MenuItem>
                        )}
                        {phoneTools && bill.reviewed && (
                          <MenuItem className="pad:hidden" onClick={() => toggleReviewed(bill.id, false)}>
                            Mark not reviewed
                          </MenuItem>
                        )}
                        {review && !actionsBar && (
                          <>
                            <MenuSeparator />
                            <MenuItem disabled={review.saving} onClick={() => review.save(!review.flagged)}>
                              {review.flagged ? "Clear review flag" : "Flag for review"}
                            </MenuItem>
                          </>
                        )}
                      </Menu>
                    )}
                    {linkTaskOpen && bill && (
                      <BillTaskLink
                        docId={bill.id}
                        jobId={jobId}
                        voided={bill.status === "denied"}
                        startOpen
                        onClosed={() => setLinkTaskOpen(false)}
                      />
                    )}
                    {showCombine && combineOpen && !combinePending && (
                      <>
                        <Button
                          variant="secondary"
                          size="xs"
                          className="shrink-0"
                          onClick={() => {
                            setCombineOpen(false);
                            combineSelected.forEach(toggleCombineSel);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="xs"
                          className="shrink-0"
                          onClick={() => {
                            combineRows();
                            setCombineOpen(false);
                          }}
                          disabled={!canCombine || combining}
                        >
                          {`Merge${combineSelected.length >= 2 ? ` (${combineSelected.length})` : ""}`}
                        </Button>
                      </>
                    )}
                    {/* Staged: the only thing left to do here is take it back. Save
                  applies it; Revert on the host's action bar drops it along
                  with everything else staged. */}
                    {combinePending && cancelCombine && (
                      <Button
                        variant="secondary"
                        size="xs"
                        className="shrink-0"
                        onClick={cancelCombine}
                      >
                        Undo merge
                      </Button>
                    )}
                  </div>

                  {/* What the button is waiting for, under it rather than above: the
                tick boxes it refers to are in the list below, so the sentence
                sits between the two. */}
                  {showCombine && combineOpen && !combinePending && (
                    <p className="mt-1.5 text-right text-[11px] text-neutral-500">
                      {combineSelected.length < 2
                        ? "Check 2+ lines with the same code."
                        : combineCodeSet.size > 1
                          ? "Different codes selected."
                          : combineHasEdit
                            ? "Save or discard those lines' edits first."
                            : `Merging ${combineSelected.length} lines.`}
                    </p>
                  )}
                  {combinePending && (
                    <p className="mt-1.5 text-right text-[11px] font-semibold text-warn">
                      {combinePending.deleteIds.length + 1} lines merge on Save.
                    </p>
                  )}
                  {combineMsg && (
                    <Banner tone="neutral" className="mt-1.5 !px-2 !py-1.5 !text-[11px]">
                      {combineMsg}
                    </Banner>
                  )}
                </div>
              )}

              <ul className="divide-y divide-line-strong/70 border-y border-line-strong/70">
                {savedSplits.flat().map((i, n) => {
                  const l = lines[i];
                  // A saved split: where this line sits in its joined group.
                  const group = savedSplits.find((g) => g.includes(i)) ?? [i];
                  const joined = group.length > 1;
                  const joinFirst = group[0] === i;
                  const joinLast = group[group.length - 1] === i;
                  const current = leafOf(l);
                  const moved = staged.has(l.id);
                  const code = codeOf(l);
                  const t = math.targets[i];
                  const extended = t ? round2(t.qty * t.preTaxUnit) : math.deTax(l.cost);
                  const setEdit = (patch: LineEdit) => setLineEdit(l.id, patch);
                  // Staged merge, seen from this line: it is either the survivor or
                  // one of the lines folded into it.
                  const mergeKeeps = combinePending?.keepId === l.id;
                  const mergeInto = Boolean(combinePending?.deleteIds.includes(l.id));
                  // A staged merge carries the SUMMED cost and the code of the lines
                  // as they were when it was staged. Editing one of them afterwards
                  // would make that sum wrong by the time Save applies it, so the
                  // lines it touches are locked until the merge is saved or undone.
                  const mergeLocked = mergeKeeps || mergeInto;
                  // Staged structural edits (one save rule): the row stays,
                  // marked, until Save writes it.
                  const gone = Boolean(lineOps?.deleted.has(l.id));
                  const bought = Boolean(lineOps?.bought.has(l.id));
                  // The second half of a split, staged under this line.
                  const partner = partnerOf(l.id);
                  const pairQty = partner?.splitQty ?? 0;
                  const usesFields = math.isDraft && Boolean(t);
                  // Split: one line into two joined lines, half the quantity
                  // each. STAGED, so Save writes the edit and the add.
                  const splitBtn = math.isDraft && manage && lineOps && t && !partner && !mergeLocked && !gone && !bought && extended > 0.01 && evenSplit(t.qty) && (
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => splitLine(l, t.qty, t.preTaxUnit)}
                            title="Split this line into two lines, half each, to put part of it on another cost code"
                            className="shrink-0"
                          >
                            Split
                          </Button>
                        );
                  // Delete: removes this line from the bill entirely. Draft-only
                  // and writes-gated, like Buyback, Combine and Add line.
                  const deleteBtn = math.isDraft && manage && !mergeLocked && !partner && (gone ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() =>
                                deleteLineById(l.id, edits[l.id]?.name ?? l.name ?? "Line item")
                              }
                              disabled={deletingLineId === l.id}
                              title="Keep this line"
                              className="shrink-0 no-underline"
                            >
                              Undo
                            </Button>
                          ) : (
                            <IconButton
                              tone="danger"
                              onClick={() =>
                                deleteLineById(l.id, edits[l.id]?.name ?? l.name ?? "Line item")
                              }
                              disabled={deletingLineId === l.id}
                              label="Delete line"
                              title={stageVoid ? "Delete this line when you save" : "Delete this line"}
                              className="-mr-2"
                            >
                              {deletingLineId === l.id ? (
                                <Spinner />
                              ) : (
                              <svg
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                aria-hidden="true"
                                className="h-4 w-4"
                              >
                                <path
                                  fillRule="evenodd"
                                  clipRule="evenodd"
                                  d="M16.5 4.478v.227a48.816 48.816 0 0 1 3.878.512.75.75 0 1 1-.256 1.478l-.209-.035-1.005 13.07a3 3 0 0 1-2.991 2.77H8.084a3 3 0 0 1-2.991-2.77L4.087 6.66l-.209.035a.75.75 0 0 1-.256-1.478A48.567 48.567 0 0 1 7.5 4.705v-.227c0-1.564 1.213-2.9 2.816-2.951a52.662 52.662 0 0 1 3.369 0c1.603.051 2.815 1.387 2.815 2.951Zm-6.136-1.452a51.196 51.196 0 0 1 3.273 0C14.39 3.05 15 3.684 15 4.478v.113a49.488 49.488 0 0 0-6 0v-.113c0-.794.609-1.428 1.364-1.452Zm-.355 5.945a.75.75 0 1 0-1.5.058l.347 9a.75.75 0 1 0 1.499-.058l-.346-9Zm5.48.058a.75.75 0 1 0-1.498-.058l-.347 9a.75.75 0 0 0 1.5.058l.345-9Z"
                                />
                              </svg>
                              )}
                            </IconButton>
                          )
                        );
                  return (
                    <li
                      key={l.id}
                      className={`relative py-3 ${partner || joined ? "pl-3.5" : ""} ${
                        joined && !joinFirst ? "!border-t-0" : ""
                      } ${
                        mergeInto || gone || bought ? "opacity-50" : ""
                      } ${gone ? "line-through" : ""}`}
                    >
                      {/* The bracket that joins a split pair down the left edge. */}
                      {partner && (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute bottom-4 left-0 top-5 w-2 rounded-l-control border-y-2 border-l-2 border-accent"
                        />
                      )}
                      {/* The same bracket across a saved split's lines. */}
                      {joined && (
                        <span
                          aria-hidden
                          className={`pointer-events-none absolute left-0 w-2 border-l-2 border-accent ${
                            joinFirst ? "top-5 rounded-tl-control border-t-2" : "top-0"
                          } ${joinLast ? "bottom-4 rounded-bl-control border-b-2" : "bottom-0"}`}
                        />
                      )}
                      {joined && !joinFirst && (
                        <div className="mb-2 flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                          <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                          {joinLast && (
                            <span className="shrink-0 tabular-nums">
                              Split · together {money(group.reduce((s, j) => s + lines[j].cost, 0))}
                            </span>
                          )}
                          <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                        </div>
                      )}
                      {(gone || bought) && (
                        <span className="absolute right-0 top-0 text-[10px] font-semibold leading-none text-warn no-underline">
                          {gone ? "Deleted when you save" : "→ Shop when you save"}
                        </span>
                      )}
                      {/* Description. JobTread locks it (with qty/amount) once a
                    bill leaves draft, so those inputs only appear on
                    drafts; re-coding still works in any status. */}
                      <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {combineOpen && !bill.invoiced && writes && isCombinable(l) && (
                          <Checkbox
                            checked={combineSelected.includes(l.id)}
                            onChange={() => toggleCombineSel(l.id)}
                            aria-label="Select line to combine"
                            title="Combine with other lines that share this code"
                            className=""
                          />
                        )}
                        {math.isDraft && t ? (
                          <DraftLineFields
                            name={edits[l.id]?.name ?? l.name ?? ""}
                            onName={(v) => setEdit({ name: v })}
                            qty={edits[l.id]?.quantity ?? String(l.quantity ?? 0)}
                            onQty={(v) => {
                              setEdit({ quantity: v });
                              // A split pair: the other line takes the rest.
                              const rest = partner ? otherQty(pairQty, v) : null;
                              if (partner && rest !== null)
                                lineOps?.updateAdd(
                                  partner.key,
                                  partnerPatch(pairQty, partner.preTaxUnit, roundQty(pairQty - rest)),
                                );
                            }}
                            onQtyBlur={() => {
                              // Left on a quantity the pair cannot take: put back the last good one.
                              if (partner && otherQty(pairQty, edits[l.id]?.quantity ?? "") === null)
                                setEdit({ quantity: String(roundQty(pairQty - partner.quantity)) });
                            }}
                            unit={edits[l.id]?.unitCost ?? t.curPreTaxUnit.toFixed(2)}
                            onUnit={partner ? undefined : (v) => setEdit({ unitCost: v })}
                            unitTitle={partner ? "Split lines share one price. Unsplit to change it." : undefined}
                            // A split line in whole cents, as JobTread will hold it.
                            amount={partner ? lineCents(t.qty, t.preTaxUnit) / 100 : t.qty * t.preTaxUnit}
                            disabled={mergeLocked || !holdsManage}
                            lockTitle={mergeLocked ? "Locked until the staged merge is saved or undone" : undefined}
                            label={partner ? "first line" : undefined}
                            index={n + 1}
                            trailing={deleteBtn}
                            extra={splitBtn}
                          />
                        ) : (
                          <div className="min-w-0 basis-full">
                            {/* Locked once approved, but still worth reading —
                            in full, so it wraps rather than cutting off. */}
                            <p className="flex gap-2 break-words text-sm font-medium leading-snug">
                              <span className="w-5 shrink-0 font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                                {n + 1}
                              </span>
                              <span className="min-w-0">{l.name || "(unnamed line)"}</span>
                            </p>
                            <div className="mt-1.5 flex items-baseline justify-between gap-3">
                              {l.quantity != null && l.unitCost != null ? (
                                <span className="pl-7 font-mono text-sm tabular-nums text-neutral-500 dark:text-neutral-400">
                                  {roundQty(l.quantity)} × {money(l.unitCost)}
                                </span>
                              ) : (
                                <span />
                              )}
                              <span className="shrink-0 text-right text-[19px] font-medium leading-none tracking-tight tabular-nums">
                                {money(l.cost)}
                              </span>
                            </div>
                          </div>
                        )}
                        {!usesFields && (<>{splitBtn}{deleteBtn}</>)}
                      </div>
                      {bill.invoiced || mergeLocked ? (
                        <p className="rounded-control border border-line-soft px-2.5 py-2 text-sm text-neutral-500">
                          {code || "uncoded"}
                        </p>
                      ) : (
                        <CostCodeSelect
                          textCls="min-h-11 text-base pad:min-h-10 pad:text-sm"
                          // The budget list leaves out Labor leaves and JobTread's
                          // "Uncategorized" items, but JT still codes bill lines to
                          // them. Add the line's own leaf back so the box names it.
                          options={
                            l.jobCostItemId && !codeOptions.some((o) => o.id === l.jobCostItemId)
                              ? [...codeOptions, { id: l.jobCostItemId, number: l.code, name: l.codeName }]
                              : codeOptions
                          }
                          value={current}
                          onChange={(leafId) => stageLine(l.id, leafId, l.jobCostItemId)}
                        />
                      )}
                      <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11.75px] empty:hidden">
                        {/* A staged merge outranks a staged recode in this slot: the
                      line is about to stop existing, which is the more useful
                      thing to know about it. Both are undone by the same
                      Revert. */}
                        {(mergeInto || mergeKeeps || moved) && (
                        <span className="text-warn">
                          {mergeInto
                            ? "merging into the line above"
                            : mergeKeeps
                              ? `absorbing ${combinePending!.deleteIds.length} line${
                                  combinePending!.deleteIds.length === 1 ? "" : "s"
                                }`
                              : moved
                                ? `moved from ${l.code || "uncoded"}`
                                : ""}
                        </span>
                        )}
                      </div>
                      {partner && t && (
                        <>
                          {/* The seam between the two halves: what they add up to,
                              and the way back to one line. */}
                          <div className="my-2 flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                            <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                            <span className="shrink-0 tabular-nums">
                              Split · together {roundQty(pairQty)} × {money(partner.preTaxUnit)} ={" "}
                              {money(lineCents(pairQty, partner.preTaxUnit) / 100)}
                            </span>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => unsplitLine(l, partner.key, pairQty)}
                              title="Put the two lines back into one"
                              className="shrink-0"
                            >
                              Unsplit
                            </Button>
                            <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                          </div>
                          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <DraftLineFields
                              name={partner.name}
                              onName={(v) => lineOps?.updateAdd(partner.key, { name: v })}
                              onNameBlur={() => {
                                if (!partner.name.trim())
                                  lineOps?.updateAdd(partner.key, { name: edits[l.id]?.name ?? l.name ?? "Line item" });
                              }}
                              qty={partnerQtyText[partner.key] ?? String(partner.quantity)}
                              onQty={(v) => {
                                setPartnerQtyText((p) => ({ ...p, [partner.key]: v }));
                                const rest = otherQty(pairQty, v);
                                if (rest === null) return;
                                lineOps?.updateAdd(partner.key, partnerPatch(pairQty, partner.preTaxUnit, rest));
                                setEdit({ quantity: String(rest) });
                              }}
                              onQtyBlur={() =>
                                setPartnerQtyText((p) => {
                                  const next = { ...p };
                                  delete next[partner.key];
                                  return next;
                                })
                              }
                              unit={partner.preTaxUnit.toFixed(2)}
                              unitTitle="Split lines share one price. Unsplit to change it."
                              amount={Math.round(partner.quantity * partner.unitCost * 100) / 100}
                              label="second line"
                            />
                          </div>
                          <CostCodeSelect
                            textCls="min-h-11 text-base pad:min-h-10 pad:text-sm"
                            // As on the line above: name a leaf the budget list leaves out.
                            options={
                              l.jobCostItemId && !codeOptions.some((o) => o.id === l.jobCostItemId)
                                ? [...codeOptions, { id: l.jobCostItemId, number: l.code, name: l.codeName }]
                                : codeOptions
                            }
                            value={partner.jobCostItemId ?? ""}
                            onChange={(leafId) =>
                              lineOps?.updateAdd(partner.key, {
                                jobCostItemId: leafId || undefined,
                                description: descriptionForCode(leafId, codeOptions),
                              })
                            }
                          />
                          <p className="mt-1.5 text-[11.75px] text-warn">added when you save</p>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Lines staged to be added — on the bill when you save. */}
              {lineOps && bill && lineOps.adds.some((a) => a.docId === bill.id && !splitAdds.includes(a)) && (
                <ul className="mt-1 space-y-1">
                  {lineOps.adds
                    .filter((a) => a.docId === bill.id && !splitAdds.includes(a))
                    .map((a) => (
                      <li
                        key={a.key}
                        className="flex items-center justify-between gap-2 rounded-control border border-dashed border-warn/60 px-2.5 py-1.5 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {a.name}
                          <span className="ml-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                            {a.quantity} × {money(a.preTaxUnit)} · added when you save
                          </span>
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => lineOps.unstageAdd(a.key)}
                          className="-mr-1 shrink-0"
                        >
                          Undo
                        </Button>
                      </li>
                    ))}
                </ul>
              )}

              {deleteLineMsg && (
                <Banner tone="neutral" className="mt-2 !px-2 !py-1.5 !text-[11px]">
                  {deleteLineMsg}
                </Banner>
              )}

              {/* Sales tax — a LINE on the bill coded 88 80 00, split out of the list
            above so it reads as a total rather than as something to code
            (src/lib/salesTax.ts). Staged like a line edit — nothing writes until
            Sync — so typing here moves math.total live. It sits at the FOOT of
            the list, where a paper invoice puts it: under the lines it is charged
            on. The bill-level tools that used to follow it are above the
            list now. */}
              {math.isDraft && manage && !bill.invoiced && (
                <label className="mt-4 flex items-center justify-end gap-3">
                  <span className="text-sm text-neutral-500 dark:text-neutral-400">
                    {SALES_TAX_LINE_NAME}
                  </span>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-neutral-400">
                      $
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={taxEdit ?? String(storedTax)}
                      onChange={(e) => setTax(e.target.value)}
                      aria-label="Sales tax"
                      className={`${quietLine} w-28 !border-line py-1.5 pl-5 pr-2 text-right text-sm tabular-nums`}
                    />
                  </div>
                </label>
              )}
              {taxView > 0 && (
                <p className="mb-1 mt-2 text-right font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                  Subtotal {money(splitAdds.length ? shownSubtotal : math.subtotal)} + {money(taxView)} tax ·{" "}
                  {isTaxRecoverable(bill.jobPhase) ? "recoverable" : "not recoverable"}
                </p>
              )}

              {/* Add a new line (createCostItem) — ported from the bill page.
            Draft-only + writes-gated, like Delete/Combine/Buyback. */}
              {math.isDraft && manage && (
                <div className="mt-4">
                  {!addingLine ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        setAddLineMsg("");
                        setAddingLine(true);
                      }}
                      className="min-h-12 w-full border-dashed"
                    >
                      + Add line
                    </Button>
                  ) : (
                    <div className="rounded-control border border-line-soft p-2.5">
                      <input
                        type="text"
                        value={newLine.name}
                        onChange={(e) => setNewLine((n) => ({ ...n, name: e.target.value }))}
                        placeholder={c("recode.placeholder.lineDescription")}
                        className={`${quietSm} w-full`}
                      />
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={newLine.quantity}
                          onChange={(e) => setNewLine((n) => ({ ...n, quantity: e.target.value }))}
                          aria-label="Quantity"
                          className={`${quietSm} w-14 text-right tabular-nums`}
                        />
                        <span className="text-[11px] text-neutral-400">×</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={newLine.unitCost}
                          onChange={(e) => setNewLine((n) => ({ ...n, unitCost: e.target.value }))}
                          aria-label="Unit cost (pre-tax)"
                          className={`${quietSm} w-24 text-right tabular-nums`}
                        />
                      </div>
                      <div className="mt-1.5">
                        <CostCodeSelect
                          options={codeOptions}
                          value={newLine.code}
                          onChange={(id) => setNewLine((n) => ({ ...n, code: id }))}
                        />
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <Button
                          size="xs"
                          onClick={addLine}
                          disabled={addLineSaving || !newLine.name.trim()}
                        >
                          {addLineSaving ? "Adding…" : "Add line"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => {
                            setAddingLine(false);
                            setAddLineMsg("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                  {addLineMsg && (
                    <Banner tone="neutral" className="mt-1.5 !px-2 !py-1.5 !text-[11px]">
                      {addLineMsg}
                    </Banner>
                  )}
                </div>
              )}

              </div>
            </div>

            {/* No host menu: the actions fold into a footer, docked at the
                card's foot like the bill page's drawer. `hidden`, not
                unmounted, so an open client-access list survives a collapse. */}
            {actionsSlot === undefined && !actionsBar && (
              <div className="shrink-0 border-t border-line-soft">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setFooterOpen(true)}
                  aria-haspopup="dialog"
                  className="min-h-10 w-full !rounded-none"
                >
                  Bill actions
                </Button>
                {footerOpen && actionsDialog}
              </div>
            )}
          </Card>
        )}
      </div>
      {actionsSlot && billActions && createPortal(billActions, actionsSlot)}

      {/* Buy back — pick the lines. A Dialog, like Recode All. The tick boxes
        are the whole point; nothing writes until the button at the foot is
        pressed. */}
      {buybackOpen && showBuyback && (
        <Dialog
          label="Buy back lines"
          size="sm"
          busy={buybackRunning}
          onClose={() => setBuybackOpen(false)}
          title="Buy back to Ascent - Shop"
          description={
            <>
              Ticked lines move onto a draft bill on the Shop job and come off this bill. They all
              land on the SAME Shop bill. This writes to JobTread straight away.
            </>
          }
          footer={
            <>
              <span className="mr-auto text-[11px] tabular-nums text-neutral-500">
                {buybackSel.length === 0
                  ? "Nothing selected"
                  : `${buybackSel.length} line${buybackSel.length === 1 ? "" : "s"} · ${money(buybackTotal)}`}
              </span>
              <Button
                variant="secondary"
                size="xs"
                disabled={buybackRunning}
                onClick={() => setBuybackOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={buybackSel.length === 0 || buybackRunning}
                onClick={() => void runBuyback()}
              >
                {buybackRunning ? <Spinner className="mr-1.5" /> : null}
                {buybackRunning ? "Buying back…" : `Buy back ${buybackSel.length || ""}`.trim()}
              </Button>
            </>
          }
        >

            {/* The WHOLE bill is a different operation, not "tick every line".
              Moving every line one at a time would leave an empty bill behind on
              the client job; moving the BILL is the job reassignment — one
              delete+recreate on Shop, PDF and all, re-filed in Drive. So it is the
              reassign path, and it runs in the background like any other move. */}
            {shopJobId && shopJobId !== jobId && (
              <Button
                variant="secondary"
                size="xs"
                disabled={buybackRunning || reassigning}
                onClick={() => {
                  setBuybackOpen(false);
                  reassignJob({ id: shopJobId, name: "Shop", customer: "Ascent" });
                }}
                className="mb-2 w-full !flex-col !items-start !whitespace-normal !py-2 text-left"
              >
                <span className="block text-xs font-semibold">Buy back the entire bill</span>
                <span className="mt-0.5 block text-[11px] font-normal text-neutral-500">
                  Moves the whole bill — every line and its PDF — onto Ascent - Shop, instead of
                  copying lines across. {money(math.isDraft ? math.total : (bill?.cost ?? 0))}
                </span>
              </Button>
            )}

            <ul className="-mx-1 px-1">
              {buybackRows.map((r) => (
                <li
                  key={r.line.id}
                  className="border-t border-line-soft first:border-0 dark:border-neutral-800"
                >
                  <label className="flex cursor-pointer items-start gap-2 py-2">
                    <Checkbox
                      checked={buybackSel.includes(r.line.id)}
                      disabled={buybackRunning}
                      onChange={() =>
                        setBuybackSel((sel) =>
                          sel.includes(r.line.id)
                            ? sel.filter((x) => x !== r.line.id)
                            : [...sel, r.line.id],
                        )
                      }
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1 text-xs">{r.name}</span>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {money(r.extended)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
        </Dialog>
      )}

      {/* Split — tick the lines that go on the new bill. Nothing writes until
          the button at the foot. */}
      {splitOpen && showSplit && (
        <Dialog
          label="Split bill"
          size="sm"
          busy={splitRunning}
          onClose={() => setSplitOpen(false)}
          title="Split this bill"
          description={
            <>
              Ticked lines move to a new draft bill on this job: same vendor, same dates, invoice
              number with “-2”, and a copy of the PDF. The rest stay here. This writes to JobTread
              straight away.
            </>
          }
          footer={
            <>
              <span className="mr-auto text-[11px] tabular-nums text-neutral-500">
                {splitBlocked && splitSel.length > 0
                  ? splitBlocked
                  : splitSel.length === 0
                    ? "Nothing selected"
                    : `${splitSel.length} line${splitSel.length === 1 ? "" : "s"} · ${money(splitTotal)}`}
              </span>
              <Button variant="secondary" size="xs" disabled={splitRunning} onClick={() => setSplitOpen(false)}>
                Cancel
              </Button>
              <Button size="xs" disabled={Boolean(splitBlocked) || splitRunning} onClick={() => void runSplit()}>
                {splitRunning ? <Spinner className="mr-1.5" /> : null}
                {splitRunning ? "Splitting…" : "Split"}
              </Button>
            </>
          }
        >
          <ul className="-mx-1 px-1">
            {buybackRows.map((r) => (
              <li key={r.line.id} className="border-t border-line-soft first:border-0 dark:border-neutral-800">
                <label className="flex cursor-pointer items-start gap-2 py-2">
                  <Checkbox
                    checked={splitSel.includes(r.line.id)}
                    disabled={splitRunning}
                    onChange={() =>
                      setSplitSel((sel) =>
                        sel.includes(r.line.id) ? sel.filter((x) => x !== r.line.id) : [...sel, r.line.id],
                      )
                    }
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1 text-xs">{r.name}</span>
                  <span className="shrink-0 text-xs font-semibold tabular-nums">{money(r.extended)}</span>
                </label>
              </li>
            ))}
          </ul>
        </Dialog>
      )}

      {/* Recode All Lines. A Dialog at every width — a bottom sheet on a
        phone, a centred dialog from sm up, like the board's other dialogs — so
        the one code it asks for is the only thing on screen, and picking it
        can't be mistaken for coding the line it sat above. */}
      {recodeAllOpen && showRecodeAll && (
        <Dialog
          size="sm"
          onClose={() => setRecodeAllOpen(false)}
          title="Recode all lines"
          description={
            <>
              One cost code for all {lines.length} lines of this bill. Staged like any other recode
              — nothing writes until you sync.
            </>
          }
          footer={
            <>
              <Button variant="secondary" size="xs" onClick={() => setRecodeAllOpen(false)}>
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={!bulkCode}
                onClick={() => {
                  applyCodeToAll(bulkCode);
                  setRecodeAllOpen(false);
                }}
              >
                Apply to all {lines.length}
              </Button>
            </>
          }
        >
          <CostCodeSelect options={codeOptions} value={bulkCode} onChange={setBulkCode} inline />
        </Dialog>
      )}

      {replaceOpen && bill && reloadBill && (
        <ReplaceInvoiceDialog
          docId={bill.id}
          lines={lines}
          onClose={() => setReplaceOpen(false)}
          onSaved={(msg, fresh) => {
            setReplaceOpen(false);
            setCreateFileMsg(msg);
            if (fresh) setMadeFiles(fresh);
            void reloadBill();
          }}
        />
      )}

      {/* Create File. A Dialog, like the two above. Every field on the record is
        pre-filled from the bill and editable: a hand-entered bill can carry a
        misspelled vendor or the wrong job label, and the ONE fact the bill
        can't supply — what the charge was for — is the field below them. */}
      {createFileOpen && bill && (
        <Dialog
          busy={creatingFile}
          onClose={() => setCreateFileOpen(false)}
          title="Create a file for this bill"
          description={
            <>
              Makes an Ascent record PDF — its {lines.length} line{lines.length === 1 ? "" : "s"}{" "}
              and {money(math.total)} — and attaches it in JobTread. Pre-filled from the bill;
              change anything before creating it.
              {prefillLoading && " Loading…"}
            </>
          }
          footer={
            <>
              <Button
                variant="secondary"
                size="xs"
                disabled={creatingFile}
                onClick={() => setCreateFileOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={creatingFile || !createFileDesc.trim()}
                onClick={createFile}
              >
                {creatingFile ? "Creating…" : "Create File"}
              </Button>
            </>
          }
        >
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label htmlFor="cf-vendor">Vendor</Label>
                <Input
                  id="cf-vendor"
                  autoFocus
                  value={createFileFields.vendor}
                  onChange={setCreateFileField("vendor")}
                />
              </div>
              <div>
                <Label htmlFor="cf-number">Bill number</Label>
                <Input
                  id="cf-number"
                  value={createFileFields.billNumber}
                  onChange={setCreateFileField("billNumber")}
                />
              </div>
              <div>
                <Label htmlFor="cf-job">Job</Label>
                <Input
                  id="cf-job"
                  value={createFileFields.job}
                  onChange={setCreateFileField("job")}
                />
              </div>
              <div>
                <Label htmlFor="cf-customer">Customer</Label>
                <Input
                  id="cf-customer"
                  value={createFileFields.customer}
                  onChange={setCreateFileField("customer")}
                />
              </div>
              <div>
                <Label htmlFor="cf-issue">Bill date</Label>
                <Input
                  id="cf-issue"
                  type="date"
                  value={createFileFields.issueDate}
                  onChange={setCreateFileField("issueDate")}
                />
              </div>
              <div>
                <Label htmlFor="cf-due">Payment due</Label>
                <Input
                  id="cf-due"
                  value={createFileFields.dueDate}
                  placeholder="e.g. net-30"
                  onChange={setCreateFileField("dueDate")}
                />
              </div>
            </div>
            <div className="mt-2.5">
              <Label htmlFor="cf-desc">Description</Label>
              <Textarea
                id="cf-desc"
                rows={4}
                value={createFileDesc}
                placeholder="e.g. Counter charge for lumber picked up 8/14 — no invoice given at the yard."
                onChange={(e) => setCreateFileDesc(e.target.value)}
              />
            </div>
            {createFileMsg && (
              <p className="mt-1.5 text-[11px] text-danger">{createFileMsg}</p>
            )}
        </Dialog>
      )}
    </>
  );
}
