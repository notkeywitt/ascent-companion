import type { Dispatch, SetStateAction } from "react";
import type { Option } from "@/components/CostCodeSelect";
import type { JobRef } from "@/components/JobPicker";
import type { VendorRef } from "@/components/ChangeVendor";
import type { LineEdit } from "@/lib/billLineMath";
import type { LineOpsView } from "./useLineOps";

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
