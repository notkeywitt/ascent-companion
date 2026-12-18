"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { type Option } from "@/components/CostCodeSelect";
import { jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import type { VendorRef } from "@/components/ChangeVendor";
import { useBillMove } from "@/components/BillMove";
import { PageTitle } from "@/components/PageTitle";
import { BillStatusBadge } from "@/components/BillStatusBadge";
import {
  Banner,
  Button,
  Card,
  Chip,
  Loading,
  MetaLine,
  SectionHeading,
  Segmented,
  StatementBlock,
} from "@/components/ui";
import { TrackingSheetSyncFor } from "@/components/TrackingSheetSync";
import { billLineMath, codingOnly, recodeLog } from "@/lib/billLineMath";
import { billingMonths, issueDateFor, monthLabel } from "@/lib/billingMonths";
import { buildCombine, postCombine, type CombineRequest } from "@/lib/combineLines";
import {
  BillCodingCard,
  type CodingCardCtl,
  type CodingLine,
} from "@/app/trackingsheet/BillCodingCard";
import { useCopy } from "@/components/CopyProvider";
import { markBillTouched } from "@/lib/billTouch";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import {
  billDraftKey,
  discardDraft,
  draftSavedAtLabel,
  loadDraft,
  reconcileDraft,
  saveDraft,
} from "@/lib/codingDraft";
import { isTaxRecoverable, SALES_TAX_LINE_NAME, splitSalesTax } from "@/lib/salesTax";
import { money } from "@/lib/money";
import type { QboPushConfirm } from "@/lib/qboPushGuard";
import { QboPushConfirmDialog } from "@/components/QboPushConfirm";
import { postSplitBill } from "@/lib/splitBillClient";
import { hubHref } from "@/lib/hubUrl";
import { useAccess } from "@/components/AccessProvider";
import { useLineOps } from "@/app/trackingsheet/useLineOps";

interface Line {
  id: string;
  name?: string;
  cost?: number;
  quantity?: number;
  unitCost?: number;
  costCode?: { number?: string; name?: string } | null;
  jobCostItem?: { id?: string } | null;
}
interface Header {
  id: string;
  name?: string;
  subject?: string;
  fromName?: string;
  /** The bill's own job and its customer. */
  jobName?: string;
  customerName?: string;
  number?: string;
  externalId?: string;
  status?: string;
  cost?: number;
  issueDate?: string;
  /** JobTread's "Payment Due" — when the vendor's invoice is due. Empty when the
   *  bill runs on net terms instead. */
  dueDate?: string;
  /** Net terms in days, set only when there is no explicit due date. */
  dueDays?: number | null;
  qboIsIgnored?: boolean;
  /** QuickBooks "Push as": "bill" | "purchase" (Expense) | null (Bill). */
  qboDocumentType?: string | null;
  /** Legacy document tax field — non-zero only on a bill pushed before 2026-09-05.
   *  A bill's real sales tax comes off its 88 80 00 line (splitSalesTax). */
  nonRecoverableTax?: number;
  /** JobTread's "Record Tax" toggle. On means the bill shows a document tax row —
   *  which the 88 80 00 model forbids, so a Save turns it off. */
  recordsTax?: boolean;
}
interface FileNode {
  id: string;
  name?: string;
  type?: string;
  url?: string;
  /** JobTread's own flat render of the file — page 1 as a JPEG. See BillFile in
   *  src/lib/jobtread.ts, and InvoiceViewer.tsx for why the scan is never
   *  iframed. */
  imageUrl?: string | null;
}

/** Everything /api/bill returns — the whole bill view in one payload. */
interface BillPayload {
  header?: Header | null;
  lines?: Line[];
  budget?: Option[];
  costToComplete?: Record<string, { budget: number; actual: number; remaining: number }>;
  files?: FileNode[];
  /** The bill's own job, resolved server-side — present even when the link that
   *  opened this page carried no ?jobId. */
  jobId?: string;
  /** That job's Phase — what decides whether this bill's sales tax is recoverable. */
  jobPhase?: string;
  writesEnabled?: boolean;
  reviewed?: boolean;
  saved?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// BILL PAYLOAD CACHE
// Coding is a queue: the bill you open next is almost always the one ‹ prev /
// next › points at. So keep recent payloads here and fetch the neighbours in the
// background while you read the current bill — stepping through the queue then
// costs a state update instead of a round trip. Entries are short-lived, and a
// cache hit still revalidates behind the scenes, so a stale read (someone edited
// the bill in JobTread meanwhile) corrects itself a few hundred ms after landing.
// Module scope, so it survives navigation between bills but not a page reload.
// ---------------------------------------------------------------------------
const BILL_CACHE_TTL_MS = 30_000;
const billCache = new Map<string, { at: number; payload: BillPayload }>();
const billCacheKey = (docId: string, jobId: string) => `${docId}|${jobId}`;

async function fetchBillPayload(docId: string, jobId: string): Promise<BillPayload> {
  const res = await fetch(
    `/api/bill?docId=${encodeURIComponent(docId)}&jobId=${encodeURIComponent(jobId)}`,
  );
  const json = (await res.json()) as BillPayload;
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  billCache.set(billCacheKey(docId, jobId), { at: Date.now(), payload: json });
  return json;
}

function cachedBillPayload(docId: string, jobId: string): BillPayload | null {
  const key = billCacheKey(docId, jobId);
  const hit = billCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > BILL_CACHE_TTL_MS) {
    billCache.delete(key);
    return null;
  }
  return hit.payload;
}

/** Warm a bill into the cache ahead of a click — /bills does this down its list. */
export function prefetchBill(docId: string, jobId: string): Promise<unknown> {
  if (cachedBillPayload(docId, jobId)) return Promise.resolve();
  return fetchBillPayload(docId, jobId).catch(() => {
    /* best-effort; opening the bill retries and shows any error */
  });
}

// In the side panel, ask the extension to open a bill in the docked JobTread
// window (no-op on mobile / standalone).
function driveMainWindowToDoc(jobId: string, docId: string) {
  try {
    if (typeof window !== "undefined" && window.top !== window.self && jobId) {
      window.parent.postMessage(
        { type: "ascentOpenJtDoc", href: `https://app.jobtread.com/jobs/${jobId}/documents/${docId}` },
        "*",
      );
    }
  } catch {
    /* unframed — ignore */
  }
}

// Ask the extension to reload the docked JobTread tab so JobTread's page shows
// what the assistant just wrote (its SPA doesn't live-update from API writes).
function reloadJtWindow() {
  try {
    if (typeof window !== "undefined" && window.top !== window.self) {
      window.parent.postMessage({ type: "ascentReloadJt" }, "*");
    }
  } catch {
    /* unframed — ignore */
  }
}

/**
 * One bill: its lines, coding, scan and actions. The /bill/[docId] page renders
 * it alone; /bills renders it `embedded`, beside the list (SplitView). Embedded,
 * it drops the page's Back link, its ‹ prev / next › links stay on /bills, and
 * the action drawer docks to the bill's own column instead of the whole width.
 */
export function BillView({
  docId,
  embedded = false,
  inset = false,
  onBack,
  backLabel = "Back",
}: {
  docId: string;
  embedded?: boolean;
  /** Embedded beside a list: closes the bill (a phone's way back to the list). */
  onBack?: () => void;
  backLabel?: string;
  /** Embedded in a Dialog with no padding of its own: pad the bill's edges. */
  inset?: boolean;
}) {
  const search = useSearchParams();
  const router = useRouter();
  // A phone, bill open beside the list: the page's top is one row (see below).
  const phoneRow = embedded && Boolean(onBack);
  // Heavy bill writes (views.ts "bill-manage"); a lead codes lines only.
  const canManage = useAccess().can("bill-manage");
  // Bill moves run in the background, owned by the root layout — see BillMove.tsx.
  const { start: startBillMove } = useBillMove();
  // The link that opened this page usually carries ?jobId, but some review /
  // digest bill links don't. When it's absent, /api/bill still returns the bill
  // (it knows its own job) plus that job's id, which we adopt below so the Back
  // link, coding-queue pager and neighbour prefetch keep working.
  const urlJobId = search.get("jobId") ?? "";
  // Office-edited wording (Admin → Page Text), for the shared coding card.
  const c = useCopy();
  const [resolvedJobId, setResolvedJobId] = useState("");
  const jobId = urlJobId || resolvedJobId;
  // Where Back returns to WHEN there's no in-app history to step back through
  // (a bill opened cold from a digest / search / shared link). Back itself is a
  // general "‹ Back" that prefers the browser's own history — see the handler on
  // the link below — and only uses this computed destination as the fallback.
  // Pages that deep-link here say so with ?from=… — the three Tracking Sheets
  // surfaces (`recode` the workbench, `invoicing` the all-jobs month roster,
  // `drafts` the needs-coding queue) and the Sunset Statements page (`payments`).
  // `stage` is the retired Invoicing page, still reachable by URL; anything
  // unrecognised falls back to the workbench.
  const from = search.get("from");
  // Tracking Sheets carries its billing month through so Back lands on the same
  // month; the `#bill-<id>` anchor is the bill you tapped, so you return to your
  // exact spot in that list.
  const ym = search.get("ym") ?? "";
  const ymQs = ym ? `&ym=${encodeURIComponent(ym)}` : "";
  const backHref =
    from === "invoicing"
      ? // The roster re-opens the card you left from (?open=), the month-list
        // equivalent of the workbench's #bill-<id> anchor.
        `/trackingsheet?open=${encodeURIComponent(jobId)}${ymQs}`
      : from === "payments"
        ? "/payments"
        : hubHref(jobId, ym);
  // A general Back: return to the previous page via the browser's history when
  // there is one, so Back lands wherever you actually came from (search, the
  // digest, a shared link) instead of always claiming "Tracking Sheets". Falls
  // back to the computed destination above when the bill was opened cold (no
  // in-app history), which also keeps a right-click / open-in-new-tab useful.
  function goBack(e: MouseEvent<HTMLAnchorElement>) {
    if (typeof window !== "undefined" && window.history.length > 1) {
      e.preventDefault();
      router.back();
    }
  }
  const billLink = (id: string) =>
    embedded
      ? `/bills?docId=${encodeURIComponent(id)}&jobId=${encodeURIComponent(jobId)}`
      : `/bill/${id}?jobId=${encodeURIComponent(jobId)}${navContext}`;
  // Stepping ‹ prev / next › between bills must keep the SAME Back destination —
  // otherwise the neighbour loses ?from/?ym and Back falls back to the coding
  // queue. Carry both through every bill link.
  const navContext =
    `${from ? `&from=${encodeURIComponent(from)}` : ""}` +
    `${ym ? `&ym=${encodeURIComponent(ym)}` : ""}`;

  const [header, setHeader] = useState<Header | null>(null);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [budget, setBudget] = useState<Option[]>([]);
  const [ctc, setCtc] = useState<Record<string, { budget: number; actual: number; remaining: number }>>({});
  const [files, setFiles] = useState<FileNode[]>([]);
  // The bill's job Phase — the one input to whether its sales tax is recoverable.
  const [jobPhase, setJobPhase] = useState<string>("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<
    Record<string, { name?: string; quantity?: string; unitCost?: string }>
  >({});
  /** Only split lines stage here (BillCodingCard's Split): Save adds their
   *  second halves. The page's other line actions still write at once. */
  const lineOps = useLineOps();
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [writes, setWrites] = useState(false);
  const [queue, setQueue] = useState<string[]>([]);
  const [reassignMsg, setReassignMsg] = useState("");
  const [reassigning, setReassigning] = useState(false);
  const [monthSaving, setMonthSaving] = useState(false);
  const [dueDateSaving, setDueDateSaving] = useState(false);
  const [bulkCode, setBulkCode] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [saved, setSaved] = useState(false); // Save has been clicked on this bill (assistant-local)
  const [reviewLoading, setReviewLoading] = useState(false);
  // "Needs review" — a companion-local flag + note for a billing correction the
  // app can't make (a paid / invoiced / QuickBooks-pushed bill). See /api/bill-review.
  const [needsReview, setNeedsReview] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewFlaggedBy, setReviewFlaggedBy] = useState("");
  const [reviewFlaggedAt, setReviewFlaggedAt] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewMsg, setReviewMsg] = useState("");
  // Split from / split into another bill — do the pieces still add up? Read
  // from /api/split-bill (GET). Null = never split, or a role without the gate.
  const [split, setSplit] = useState<{
    pieces: { docId: string; externalId: string }[];
    originalTotal: number;
    total: number;
    totalDiff: number;
    lineCount: number;
    lineDiff: number;
    matches: boolean;
  } | null>(null);
  const [addingLine, setAddingLine] = useState(false);
  const [newLine, setNewLine] = useState({ name: "", quantity: "1", unitCost: "0", code: "" });
  const [addLineSaving, setAddLineSaving] = useState(false);
  const [addLineMsg, setAddLineMsg] = useState("");
  const [selected, setSelected] = useState<string[]>([]); // line ids checked to combine
  /** The merge waiting for Save — see combineRows. */
  const [combinePending, setCombinePending] = useState<CombineRequest | null>(null);
  const [combineMsg, setCombineMsg] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [buybackId, setBuybackId] = useState("");
  const [taxEdit, setTaxEdit] = useState<string | null>(null); // null = not editing (shows JT's value)
  /** Set when unsynced coding for this bill was offered back on open. */
  const [restored, setRestored] = useState<{
    kept: number;
    dropped: number;
    savedAt: string;
  } | null>(null);
  // Vendor Bill Number editor (JobTread externalId). Local draft synced from the
  // header; committed on blur so we don't write on every keystroke.
  const [billNumber, setBillNumber] = useState("");
  const [billNumberSaving, setBillNumberSaving] = useState(false);
  const [billNumberMsg, setBillNumberMsg] = useState("");
  // Bottom drawer holding the bill's secondary actions (open in JobTread, mark
  // reviewed, tracking-sheet sync). Collapsed by default so the save row and
  // the bill itself keep the screen; the panel is hidden, not unmounted.
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The coding card renders the bill's actions into this, inside the drawer.
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  // Bumped whenever the cache is dropped, so the prefetch effect re-warms the
  // neighbours after a write instead of leaving them cold until you navigate.
  const [cacheEpoch, setCacheEpoch] = useState(0);
  // Whether the user has started editing THIS bill. A background revalidation
  // must never overwrite line edits in progress, and this is the same signal the
  // sticky Save bar counts (assigned below, once `changeCount` exists).
  const dirtyRef = useRef(false);

  /** Drop every cached payload — any write can move the job's budget/CTC numbers. */
  function invalidateBills() {
    billCache.clear();
    setCacheEpoch((n) => n + 1);
    // Every write path here funnels through this, so it is also where the pages
    // that cache a LIST of bills (e.g. /payments) learn their snapshot is stale.
    markBillTouched(docId);
  }

  function applyBill(json: BillPayload) {
    setHeader(json.header ?? null);
    setLines(json.lines ?? []);
    setBudget(json.budget ?? []);
    setCtc(json.costToComplete ?? {});
    setFiles(json.files ?? []);
    setWrites(Boolean(json.writesEnabled));
    setReviewed(Boolean(json.reviewed));
    setSaved(Boolean(json.saved));
    setJobPhase(json.jobPhase ?? "");
    // Adopt the bill's own job when the URL didn't provide one.
    if (json.jobId) setResolvedJobId(json.jobId);
  }

  useEffect(() => {
    let alive = true;
    // A prefetched neighbour renders immediately; anything else shows the spinner.
    const cached = cachedBillPayload(docId, jobId);
    setError("");
    setSelected([]);
    setTaxEdit(null);
    // Edits belong to the bill they were typed on — arriving at a different one
    // starts clean (and keeps `dirtyRef` honest for the revalidation below).
    setPicked({});
    setEdits({});
    lineOps.clear();
    setRestored(null);
    if (cached) applyBill(cached);
    setLoading(!cached);
    (async () => {
      try {
        const json = await fetchBillPayload(docId, jobId);
        if (!alive) return;
        // Revalidating what's already on screen: leave it alone once the user has
        // started editing, rather than resetting their work under them.
        if (cached && dirtyRef.current) return;
        applyBill(json);
      } catch (e) {
        // A failed revalidation keeps the (still usable) cached view; only a load
        // with nothing to show is an error.
        if (alive && !cached) setError(e instanceof Error ? e.message : "Network error");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, jobId]);

  // Coding-queue order for this job, so we can step ‹ prev / next › between bills.
  // Re-fetch on each bill (docId) so the queue only ever holds CURRENT draft
  // bills — ones you've already processed (payable/paid) drop out, so the nav
  // arrows skip them. The current bill is kept as an anchor even once it leaves
  // draft, so Next still works right after you approve it.
  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    fetch(`/api/coding-queue?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const drafts: string[] = (j.bills ?? []).map((b: { id: string }) => b.id);
        setQueue(drafts.includes(docId) ? drafts : [docId, ...drafts]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [jobId, docId]);

  const qIdx = queue.indexOf(docId);
  const prevId = qIdx > 0 ? queue[qIdx - 1] : null;
  const nextId = qIdx >= 0 && qIdx < queue.length - 1 ? queue[qIdx + 1] : null;

  // Warm ‹ prev / next › in the background once this bill is on screen, so the
  // arrows render from cache instead of waiting on JobTread. Held until the
  // current load finishes so the prefetches never compete with it.
  useEffect(() => {
    if (loading || !jobId) return;
    for (const id of [nextId, prevId]) {
      if (!id || cachedBillPayload(id, jobId)) continue;
      fetchBillPayload(id, jobId).catch(() => {
        /* best-effort warm-up; navigating there will retry and surface any error */
      });
    }
  }, [prevId, nextId, jobId, loading, cacheEpoch]);

  // Keep the Bill Number draft in step with the header JobTread returns (on load,
  // navigation between bills, and after a save re-reads the doc).
  useEffect(() => {
    setBillNumber(header?.externalId ?? "");
    setBillNumberMsg("");
  }, [header?.externalId, docId]);

  // Persist the edited Vendor Bill Number (JobTread externalId). Optimistic, with
  // a revert on failure; runs on blur only when the value actually changed.
  async function saveBillNumber() {
    const next = billNumber.trim();
    const current = (header?.externalId ?? "").trim();
    if (next === current) return;
    setBillNumberSaving(true);
    setBillNumberMsg("");
    setHeader((h) => (h ? { ...h, externalId: next } : h)); // optimistic
    try {
      const res = await fetch("/api/bill-number", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, externalId: next }),
      });
      const json = await res.json();
      if (!res.ok) {
        setHeader((h) => (h ? { ...h, externalId: current } : h)); // revert
        setBillNumberMsg(json.error ?? "Save failed");
      } else if (json.previewed) {
        setHeader((h) => (h ? { ...h, externalId: current } : h)); // nothing written
        setBillNumberMsg("Writes are OFF — nothing saved to JobTread.");
      } else {
        setBillNumberMsg("Saved.");
        invalidateBills(); // cached payload still carries the old number
        reloadJtWindow(); // refresh JobTread's view
      }
    } catch (e) {
      setHeader((h) => (h ? { ...h, externalId: current } : h)); // revert
      setBillNumberMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setBillNumberSaving(false);
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  // Sales tax is its OWN cost item coded 88 80 00 (src/lib/salesTax.ts), so it comes
  // out of the line list here and drives the Tax row in the totals block instead. A
  // bill pushed before 2026-09-05 still carries it in `nonRecoverableTax` and has its
  // line costs stored tax-INCLUSIVE; `legacyTaxField` is what de-taxes those, and a
  // Save migrates the bill by writing the de-taxed costs and moving the tax onto a
  // line. On every current bill both are inert and what is on screen is what is stored.
  const legacyTaxField = header?.nonRecoverableTax ?? 0;
  const { lines: codeableLines, taxAmount: storedTax } = splitSalesTax(
    (lines ?? []).map((l) => ({ ...l, jobCostItemId: l.jobCostItem?.id ?? null })),
    legacyTaxField,
  );
  const taxName = SALES_TAX_LINE_NAME;
  // While the office edits the Tax field, preview with the typed value.
  const taxView = taxEdit !== null && taxEdit !== "" ? Number(taxEdit) || 0 : storedTax;
  const taxChanged = taxEdit !== null && round2(taxView) !== round2(storedTax);
  const invId = header?.externalId || header?.number || "";
  const vendor = header?.fromName || header?.subject || header?.name || "Vendor bill";
  // Sunset keeps "Vendor \u00b7 Invoice ID"; every other vendor shows just its name.
  const isSunsetBill = /sunset/i.test(vendor);
  // "Customer - Job" after the vendor, so the title says whose bill it is.
  const job = [header?.customerName, header?.jobName].filter(Boolean).join(" - ");
  const title = [isSunsetBill && invId ? `${vendor} \u00b7 ${invId}` : vendor, job]
    .filter(Boolean)
    .join(" \u00b7 ");
  // The browser tab names the bill too, and gives the old name back on leave.
  const loaded = Boolean(header);
  useEffect(() => {
    if (!loaded) return;
    const prev = document.title;
    document.title = title;
    return () => {
      document.title = prev;
    };
  }, [loaded, title]);

  // The de-tax / pre-tax-edit / gross-up model lives in src/lib/billLineMath.ts,
  // shared with Tracking Sheets (/trackingsheet) so the two pages can never disagree
  // about what a save writes. Read that file for the model itself.
  const {
    deTax,
    subtotal,
    total,
    targets,
    pendingCount,
    lineChanges: allLineChanges,
  } = billLineMath({
    lines: codeableLines,
    storedTax,
    legacyTaxField,
    taxView,
    status: header?.status,
    edits,
    picked,
    budget,
  });

  // A bill still carrying tax in the document field is migrated by any Save: the
  // line write below sends de-taxed costs, so the tax must move to its own line
  // in the same Save or the bill total falls by the tax amount.
  //
  // A bill with "Record Tax" still toggled ON is migrated too, even at 0.00. The
  // empty tax row it leaves on the document is the one anyone can type into, and
  // a figure typed there is counted on top of the 88 80 00 line.
  const needsTaxMigration = legacyTaxField > 0 || header?.recordsTax === true;

  // Edits made here but not yet pushed. Save stays enabled at zero (it re-sends the bill
  // regardless); this only drives the bar's label and the Discard button.
  // A staged merge counts as one change however many lines it folds
  // together — it is one decision, and the bar counts decisions.
  const changeCount =
    pendingCount + (taxChanged ? 1 : 0) + (combinePending ? 1 : 0) + lineOps.count;

  // Warn before leaving with unsaved edits (the same changes the sticky Save bar counts)
  // — covers refresh/close, in-app links, and Back/Forward. A reminder that
  // JobTread hasn't got them yet, not a warning that they're about to go: the
  // autosave below keeps them (see src/lib/codingDraft.ts).
  useUnsavedChanges(
    changeCount > 0,
    "This bill has unsaved coding changes. They'll be saved and offered back when you return — leave now?",
  );

  // ---- durable drafts -----------------------------------------------------
  /**
   * Unsaved coding on this bill is written continuously and offered back when
   * the bill is next opened — ANYWHERE. The scope key is the bill, the same one
   * the Tracking Sheets coding panel uses, so coding started on a phone here is
   * waiting in the desktop workbench (and the other way round). It is not sent
   * to JobTread; Save still is. See src/lib/codingDraft.ts.
   *
   * TWO refs, not one: opening a bill empties the staged state and the restore
   * that follows is async, so arming the autosave when the restore STARTS would
   * fire it on that emptiness and delete the draft still being read.
   */
  const draftKey = docId ? billDraftKey(docId) : "";
  const restoreStartedRef = useRef("");
  const autosaveArmedRef = useRef("");

  useEffect(() => {
    if (!draftKey || !header || !lines) return;
    if (restoreStartedRef.current === draftKey) return;
    restoreStartedRef.current = draftKey;
    let alive = true;
    (async () => {
      try {
        const draft = await loadDraft(draftKey);
        if (!alive || !draft) return;
        const r = reconcileDraft(draft, {
          lines: lines.map((l) => ({ id: l.id, jobCostItemId: l.jobCostItem?.id ?? null })),
          bills: [{ id: docId, salesTax: storedTax }],
          budgetIds: budget.map((b) => b.id),
        });
        if (r.kept === 0) {
          if (r.dropped > 0) discardDraft(draftKey);
          return;
        }
        // Only ever ADD to an empty state — the read is async, and anything typed
        // while it was in flight outranks what was stored earlier.
        setPicked((prev) => (Object.keys(prev).length > 0 ? prev : r.staged));
        setEdits((prev) => (Object.keys(prev).length > 0 ? prev : r.edits));
        setTaxEdit((prev) => (prev !== null ? prev : (r.taxEdits[docId] ?? null)));
        setRestored({ kept: r.kept, dropped: r.dropped, savedAt: draft.savedAt });
      } finally {
        if (alive) autosaveArmedRef.current = draftKey;
      }
    })();
    return () => {
      alive = false;
    };
    // `budget` arrives with `lines` in the same payload; those two are the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, header, lines]);

  useEffect(() => {
    if (!draftKey || autosaveArmedRef.current !== draftKey) return;
    saveDraft(
      draftKey,
      {
        staged: picked,
        edits,
        taxEdits: taxEdit !== null && taxEdit !== "" ? { [docId]: taxEdit } : {},
      },
      // What the "unfinished work" list on Tracking Sheets calls this row — the
      // vendor and their own invoice number, the way the bill is named here.
      [vendor, header?.externalId || header?.number].filter(Boolean).join(" · "),
    );
  }, [draftKey, docId, picked, edits, taxEdit, vendor, header?.externalId, header?.number]);

  // Same signal, readable from the load effect's async callback (see dirtyRef).
  dirtyRef.current = changeCount > 0;

  // Re-read the bill's header from JobTread (authoritative) without disturbing
  // in-progress line edits. Used after any header write so the toggles/status
  // reflect JT's true state — including fields JT changes on its own (e.g.
  // qboIsIgnored can flip when a bill is approved).
  async function reloadHeader() {
    invalidateBills(); // the write that prompted this may have moved the job's numbers
    try {
      const json = await fetchBillPayload(docId, jobId);
      setHeader(json.header ?? null);
      setWrites(Boolean(json.writesEnabled));
      setReviewed(Boolean(json.reviewed));
      setSaved(Boolean(json.saved));
    } catch {
      /* keep optimistic state */
    }
  }

  // Optimistically patch a bill header flag (name = Bill/Expense, qboIsIgnored =
  // Push-to-QB), persist via /api/bill-fields, then re-read JT's truth.
  //
  // Turning Push to QuickBooks ON for a bill that has left draft sends it to
  // QuickBooks at once, so the server answers 409 `needsQboPushConfirm` and an
  // admin must confirm the bill and its amount (src/lib/qboPushGuard.ts).
  async function patchBill(
    fields: {
      name?: string;
      qboIsIgnored?: boolean;
      qboDocumentType?: string;
    },
    confirmQboPushAmount?: number,
  ) {
    setHeader((h) => (h ? { ...h, ...fields } : h)); // optimistic
    try {
      const r = await fetch("/api/bill-fields", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, ...fields, confirmQboPushAmount }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.needsQboPushConfirm) setPushConfirm(j.needsQboPushConfirm as QboPushConfirm);
      else if (j.error || j.vendorWarning) setSaveMsg(String(j.error || j.vendorWarning));
    } catch {
      /* optimistic; the reload below reflects the true state */
    }
    await reloadHeader();
    reloadJtWindow(); // refresh JobTread's view of the change
  }
  const [pushConfirm, setPushConfirm] = useState<QboPushConfirm | null>(null);
  const [pushSending, setPushSending] = useState(false);
  async function sendConfirmedPush(amount: number) {
    setPushSending(true);
    try {
      setPushConfirm(null);
      await patchBill({ qboIsIgnored: false }, amount);
    } finally {
      setPushSending(false);
    }
  }

  // Either field can say Expense — "Push as Expense" may be set in JobTread alone.
  const isExpense = header?.qboDocumentType === "purchase" || header?.name === "Expense";
  const pushToQb = header?.qboIsIgnored === false;
  // JobTread locks quantity/unitCost/description once a bill leaves draft.
  const linesEditable = (header?.status ?? "draft") === "draft";
  const [approving, setApproving] = useState(false);

  // Full re-read of the bill (header + lines + budget/CTC) from JobTread.
  async function loadBill() {
    invalidateBills(); // never serve a pre-write payload to this bill or its neighbours
    try {
      applyBill(await fetchBillPayload(docId, jobId));
    } catch {
      /* keep current state */
    }
  }

  // (A page-local Refresh button used to live here. It's gone — the app
  // header's reload remounts this page, and the load effect always revalidates
  // against JobTread, so the two did the same job.)

  // A Bill is "approved for payment" (payable) = JobTread status `pending`.
  // An Expense is already paid, so "record payment" = status `approved` (paid).
  async function approveBill() {
    const target = isExpense ? "approved" : "pending";
    setApproving(true);
    setSaveMsg("");
    const prev = header?.status;
    setHeader((h) => (h ? { ...h, status: target } : h)); // optimistic
    try {
      // 1. While still draft (description editable — JT locks it once payable),
      //    persist coding and set each coded line's description to its code.
      const changes = (lines ?? []).flatMap((l) => {
        const current = picked[l.id] ?? l.jobCostItem?.id ?? "";
        if (!current) return [];
        const opt = budget.find((o) => o.id === current);
        const change: {
          costItemId: string;
          jobCostItemId?: string;
          quantity?: number;
          unitCost?: number;
          description?: string;
        } = { costItemId: l.id, jobCostItemId: current };
        if (opt) change.description = opt.name ? `${opt.number} - ${opt.name}` : opt.number;
        const q = edits[l.id]?.quantity;
        if (q !== undefined && q !== "") change.quantity = Number(q);
        const u = edits[l.id]?.unitCost;
        if (u !== undefined && u !== "") change.unitCost = Number(u);
        return [change];
      });
      if (changes.length) {
        const codingLog = recodeLog(
          (lines ?? []).map((l) => ({ id: l.id, name: l.name, jobCostItemId: l.jobCostItem?.id ?? null })),
          picked,
          budget,
        );
        const codeRes = await fetch("/api/code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ changes, docId, codingLog }),
        });
        const codeJson = await codeRes.json().catch(() => ({}));
        // Do not approve a bill whose coding did not fully save: approving can
        // push it to QuickBooks, which then locks the lines that failed.
        if (!codeRes.ok || codeJson.ok === false) {
          setHeader((h) => (h ? { ...h, status: prev } : h));
          setSaveMsg(codeJson.error ?? "Coding did not save, so the bill was not approved.");
          return;
        }
      }
      // 2. Approve (moves out of draft; description is now locked).
      const res = await fetch("/api/bill-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, status: target }),
      });
      const j = await res.json();
      if (!res.ok) {
        setHeader((h) => (h ? { ...h, status: prev } : h)); // revert on failure
        setSaveMsg(j.error ?? "Approve failed");
      } else {
        setPicked({});
        setEdits({});
      }
    } catch {
      setHeader((h) => (h ? { ...h, status: prev } : h));
      setSaveMsg("Network error");
    } finally {
      setApproving(false);
    }
    await loadBill(); // reflect saved codes/descriptions + new status
    reloadJtWindow(); // refresh JobTread's view
  }

  // Move this bill to a different JobTread job. JT can't move bills, so Apps
  // Script voids and recreates it on the new job (draft only) via its
  // reassignment guard, keeping the sheet + Drive in sync. That chain runs for
  // 30-90 seconds, so it is handed to BillMoveProvider and runs in the
  // BACKGROUND: we leave for the new job's coding queue at once (this page's
  // docId dies with the void) and the provider's banner reports the result on
  // whatever page the user is looking at by then.
  function reassignJob(target: JobRef) {
    if (!target.id || target.id === jobId) return;
    if ((header?.status ?? "draft") !== "draft") {
      setReassignMsg("Only draft bills can be moved. Set it back to Draft in JobTread first.");
      return;
    }
    if (
      !window.confirm(
        `Move this bill to ${jobRefLabel(target)}?\n\nJobTread can't move bills, so it will be voided and recreated on the new job. It stays a draft, keeps its PDF, and re-files in Drive.` +
          (changeCount > 0
            ? `\n\nIts ${changeCount} unsaved change${changeCount === 1 ? "" : "s"} will be lost — the recreated bill is a new document, so they can't be applied to it.`
            : "") +
          `\n\nThe move runs in the background — you can keep working while it finishes.`,
      )
    )
      return;
    setReassigning(true);
    // The recreate mints a NEW document, so any draft held against this docId is
    // dead — same reason the workbench drops its own.
    discardDraft(billDraftKey(docId));
    startBillMove({ docId, jobId: target.id, jobLabel: jobRefLabel(target) });
    // Deliberately still `reassigning` — the navigation is what ends it, and
    // re-enabling the picker first would offer a second move against a doc
    // that is already being voided.
    router.push(hubHref(target.id));
  }

  // Change this bill's vendor. JT can't do that either: Apps Script voids the
  // bill and recreates it under the new vendor on the same job (draft only). The
  // docId dies with the void, so we leave for the job's page at once and the
  // provider's banner reports the result.
  function changeVendor(vendor: VendorRef) {
    if (!vendor.id) return;
    if ((header?.status ?? "draft") !== "draft") {
      setReassignMsg("Only draft bills can change vendor. Set it back to Draft in JobTread first.");
      return;
    }
    if (
      !window.confirm(
        `Change this bill's vendor to ${vendor.name}?\n\nJobTread can't change a bill's vendor, so it will be voided and recreated under that vendor. It stays a draft on this job, keeps its PDF, and re-files in Drive.` +
          (changeCount > 0
            ? `\n\nIts ${changeCount} unsaved change${changeCount === 1 ? "" : "s"} will be lost — the recreated bill is a new document, so they can't be applied to it.`
            : "") +
          `\n\nThe change runs in the background — you can keep working while it finishes.`,
      )
    )
      return;
    setReassigning(true);
    discardDraft(billDraftKey(docId));
    startBillMove({ docId, jobId, jobLabel: vendor.name, vendorAccountId: vendor.id });
    router.push(hubHref(jobId));
  }

  /**
   * File this bill in a different billing month. Lifted verbatim out of the
   * Select this page used to draw; the card calls it with a `ym`, and
   * `issueDateFor` turns that into the last-day issueDate `/api/bill-issuedate`
   * expects — the same helper the board uses, so the two can't disagree.
   */
  async function setBillingMonth(targetYm: string) {
    if (!targetYm) return;
    setMonthSaving(true);
    try {
      const issueDate = issueDateFor(targetYm);
      setHeader((h) => (h ? { ...h, issueDate } : h));
      await fetch("/api/bill-issuedate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, issueDate }),
      });
      invalidateBills(); // cached payload still carries the old issueDate
    } finally {
      setMonthSaving(false);
    }
  }

  /**
   * Set this bill's PAYMENT DUE date — when the vendor has to be paid. It is a
   * different field from the billing month above (`issueDate`), and changing it
   * moves no money and re-files nothing.
   *
   * Optimistic, then reconciled: the route answers with what JobTread stored, so
   * a rejected date (JT refuses one before the bill's own date) comes straight
   * back as a message instead of a field that silently reverts. "" clears the
   * date and puts the bill back on net-30.
   */
  async function setDueDate(next: string) {
    const prev = header?.dueDate ?? "";
    if (next === prev) return;
    setDueDateSaving(true);
    setSaveMsg("");
    setHeader((h) => (h ? { ...h, dueDate: next } : h)); // optimistic
    try {
      const res = await fetch("/api/bill-duedate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, dueDate: next }),
      });
      const json = await res.json();
      if (!res.ok) {
        setHeader((h) => (h ? { ...h, dueDate: prev } : h)); // revert
        setSaveMsg(json.error ?? "Couldn't set the due date.");
      } else if (json.previewed) {
        setHeader((h) => (h ? { ...h, dueDate: prev } : h)); // nothing written
        setSaveMsg("Preview only — writes are OFF. The due date wasn't changed.");
      } else {
        setHeader((h) =>
          h ? { ...h, dueDate: json.dueDate ?? next, dueDays: json.dueDays ?? null } : h,
        );
        invalidateBills(); // cached payload still carries the old due date
      }
    } catch (e) {
      setHeader((h) => (h ? { ...h, dueDate: prev } : h)); // revert
      setSaveMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setDueDateSaving(false);
    }
  }

  // Toggle the assistant-local "reviewed" flag. Not a JobTread write — just
  // records that the office marked this bill done — so it works with writes OFF.
  async function toggleReviewed() {
    const next = !reviewed;
    setReviewed(next); // optimistic
    setReviewLoading(true);
    try {
      const res = await fetch("/api/bill-reviewed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, reviewed: next }),
      });
      if (!res.ok) setReviewed(!next); // revert on failure
      else invalidateBills(); // cached payload still carries the old flag
    } catch {
      setReviewed(!next); // revert on error
    } finally {
      setReviewLoading(false);
    }
  }

  // Load this bill's "Needs review" flag + note once, on open. Kept separate
  // from the main bill fetch so it doesn't ride the JobTread cache.
  useEffect(() => {
    let alive = true;
    fetch(`/api/bill-review?docId=${encodeURIComponent(docId)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive || j?.error) return;
        setNeedsReview(Boolean(j.needsReview));
        setReviewNote(String(j.note ?? ""));
        setReviewFlaggedBy(String(j.flaggedBy ?? ""));
        setReviewFlaggedAt(String(j.flaggedAt ?? ""));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [docId]);

  // Re-read after every bill load, so a split just made or a piece just edited shows.
  useEffect(() => {
    if (!lines) return;
    let alive = true;
    fetch(`/api/split-bill?docId=${encodeURIComponent(docId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (alive) setSplit(j?.split ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [docId, lines]);

  // Set/clear the "Needs review" flag with the current note. Companion-local
  // (writes to saved_bills), never a JobTread write — works with writes OFF.
  async function saveReview(next: boolean) {
    setReviewSaving(true);
    setReviewMsg("");
    try {
      const res = await fetch("/api/bill-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, needsReview: next, note: reviewNote }),
      });
      const j = await res.json();
      if (!res.ok) {
        setReviewMsg(j?.error ?? "Couldn't save.");
        return;
      }
      setNeedsReview(next);
      if (!next) {
        setReviewNote("");
        setReviewFlaggedBy("");
        setReviewFlaggedAt("");
        setReviewMsg("Cleared.");
      } else {
        setReviewMsg("Flagged for review.");
      }
    } catch (e) {
      setReviewMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setReviewSaving(false);
    }
  }

  // Add a new line to this bill (createCostItem on the document). On success we
  // reload the bill so the new line appears exactly as JobTread stored it.
  async function addLine() {
    const name = newLine.name.trim();
    if (!name) return;
    setAddLineSaving(true);
    setAddLineMsg("");
    try {
      const opt = budget.find((o) => o.id === newLine.code);
      const description = opt ? (opt.name ? `${opt.number} - ${opt.name}` : opt.number) : "";
      // Unit $ is entered PRE-TAX (matching the line editor). On a taxed bill, gross it
      // up so JobTread displays the entered pre-tax; the tax rides on the new, larger
      // pre-tax base. On a tax-free bill this is a no-op (reTaxAdd === 1).
      const qty = Number(newLine.quantity) || 0;
      const preTaxUnit = Number(newLine.unitCost) || 0;
      const newSumPreTax = subtotal + preTaxUnit * qty;
      const reTaxAdd = newSumPreTax > 0 ? (newSumPreTax + taxView) / newSumPreTax : 1;
      const res = await fetch("/api/add-line", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docId,
          name,
          quantity: qty,
          unitCost: round2(preTaxUnit * reTaxAdd),
          jobCostItemId: newLine.code || undefined,
          description,
        }),
      });
      const json = await res.json();
      if (!res.ok) setAddLineMsg(json.error ?? "Add failed");
      else if (json.previewed)
        setAddLineMsg("Preview only — writes are OFF. Nothing was added to JobTread.");
      else {
        setAddingLine(false);
        setNewLine({ name: "", quantity: "1", unitCost: "0", code: "" });
        await loadBill(); // pull the new line from JobTread
        reloadJtWindow();
      }
    } catch (e) {
      setAddLineMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setAddLineSaving(false);
    }
  }

  async function saveCoding() {
    // Save is always live, so it can land here with nothing edited — that still re-pushes
    // every line. Only a bill with no lines and no tax change has literally nothing to send.
    if (
      allLineChanges.length === 0 &&
      !taxChanged &&
      !(needsTaxMigration && linesEditable) &&
      !combinePending &&
      lineOps.count === 0
    ) {
      setSaveMsg("Nothing to save.");
      return;
    }
    setSaving(true);
    setSaveMsg("");
    try {
      let failed = 0;
      // 1) Push the lines that changed (QBO_MONEY_AUDIT 2.6) — every line only on a
      //    draft still carrying the legacy tax field (see lineChanges in billLineMath).
      if (allLineChanges.length) {
        const codingLog = recodeLog(
          (lines ?? []).map((l) => ({ id: l.id, name: l.name, jobCostItemId: l.jobCostItem?.id ?? null })),
          picked,
          budget,
        );
        const res = await fetch("/api/code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ changes: canManage ? allLineChanges : allLineChanges.map(codingOnly), docId, codingLog }),
        });
        const json = await res.json();
        if (!res.ok) {
          setSaveMsg(json.error ?? "Save failed");
          return;
        }
        if (json.previewed) {
          setSaveMsg("Preview only — writes are OFF. The bill would be re-sent to JobTread.");
          return;
        }
        const results = (json.results ?? []) as { costItemId: string; ok: boolean }[];
        failed = results.filter((r) => !r.ok).length;
      }
      // 2) Push the sales tax in the same Save. Also runs UNCHANGED on a bill
      //    still carrying the legacy document field: step 1 just wrote the
      //    de-taxed line costs, so the tax has to move onto its 88 80 00 line
      //    and the field has to be cleared, or the bill's total drops by the tax.
      //    Migration is a DRAFT job: step 1 writes line costs only on a draft,
      //    so a non-draft bill has nothing to re-tax — and on a bill already in
      //    QuickBooks this write is refused (src/lib/qboLock.ts), which would
      //    report a failure for a re-code that landed.
      if (canManage && (taxChanged || (needsTaxMigration && linesEditable))) {
        const res = await fetch("/api/bill-tax", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId, taxAmount: round2(taxView) }),
        });
        const json = await res.json();
        if (!res.ok) {
          setSaveMsg(json.error ?? "Tax save failed");
          return;
        }
        if (json.previewed) {
          setSaveMsg("Preview only — writes are OFF. Nothing saved to JobTread.");
          return;
        }
      }
      // 2b) The second halves of split lines (the only thing this page stages
      //     in lineOps; delete, add and buyback still write at once here).
      //     After the line writes, so the first half has already taken its
      //     share. A failed add stays staged for the next Save.
      const ops = lineOps.count ? await lineOps.run() : { failures: [] as string[] };
      // 3) Clear edits and re-read JobTread's truth (its stored tax-inclusive costs), which
      //    the display de-taxes back to exactly the pre-tax amounts the office typed.
      setPicked({});
      setEdits({});
      setTaxEdit(null);
      setRestored(null);
      if (failed) {
        // Some lines didn't land, and the state on screen is about to be emptied
        // and re-read. Re-arm the restore rather than dropping the draft:
        // reconcileDraft removes everything JobTread has now taken, which leaves
        // exactly the changes that failed.
        restoreStartedRef.current = "";
        autosaveArmedRef.current = "";
      } else {
        discardDraft(billDraftKey(docId)); // it's in JobTread now
      }
      // THE STAGED MERGE GOES LAST, after every line write.
      //
      // Combining DELETES lines, so running it first would leave the whole-bill
      // push above posting updates against ids that no longer exist. Run last,
      // every write above targets a line that still exists. The card locks the
      // lines a staged merge touches, so its summed cost cannot go stale in
      // between.
      let combineErr = "";
      if (combinePending) {
        combineErr = await postCombine(combinePending);
        setCombineMsg(combineErr);
        if (!combineErr) {
          setCombinePending(null);
          setSelected([]);
        }
      }
      setSaveMsg(
        combineErr
          ? `Saved the lines, but the merge failed. ${combineErr}`
          : ops.failures.length
            ? `Saved, but a split line was not added: ${ops.failures.join("; ")} Save again to retry.`
          : failed
            ? `Saved, ${failed} line(s) failed.`
            : "Saved.",
      );
      // The stored flag only records a LINE write (same rule the coding queue uses),
      // so flip the marker optimistically on that condition; loadBill re-reads it.
      if (allLineChanges.length && failed < allLineChanges.length) setSaved(true);
      await loadBill();
      reloadJtWindow();
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  // Stage one cost code onto every line (into `picked`, so it flows through the
  // same pending/Save-changes path as per-line edits). Re-coding is allowed in
  // any status — only qty/unit/description are locked once a bill leaves draft —
  // so this works on payable/paid bills too. Nothing is written until Save.
  function applyCodeToAll(id: string) {
    if (!id || !lines) return;
    setPicked((p) => {
      const n = { ...p };
      for (const l of lines) n[l.id] = id;
      return n;
    });
  }

  // --- Combine rows: group lines by their EFFECTIVE cost code (an unsaved pick
  // wins over the saved code), so a code shared by 2+ lines is combinable. ---
  const effCode = (l: Line) => picked[l.id] ?? l.jobCostItem?.id ?? "";
  const byId = new Map((lines ?? []).map((l) => [l.id, l] as const));
  const codeCounts = new Map<string, number>();
  for (const l of lines ?? []) {
    const c = effCode(l);
    if (c) codeCounts.set(c, (codeCounts.get(c) ?? 0) + 1);
  }
  const isCombinable = (l: Line) => (codeCounts.get(effCode(l)) ?? 0) >= 2;
  const anyCombinable = [...codeCounts.values()].some((n) => n >= 2);
  const selCodeSet = new Set(
    selected.map((id) => byId.get(id)).filter(Boolean).map((l) => effCode(l as Line)).filter(Boolean),
  );
  // Combining reads each line's STORED name + cost, so an unsaved description/
  // qty/unit edit would be silently dropped — block until it's saved or discarded.
  const selHasEdit = selected.some((id) => {
    const e = edits[id];
    return Boolean(
      e && (e.name !== undefined || e.quantity !== undefined || e.unitCost !== undefined),
    );
  });
  const canCombine = selected.length >= 2 && selCodeSet.size === 1 && !selHasEdit;

  const toggleSel = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  /**
   * STAGE the merge. It used to POST straight to /api/combine-lines, which made
   * it the one edit on this page that Discard could not take back. It is held
   * here now and saveCoding applies it, AFTER the line writes — see there.
   */
  function combineRows() {
    const sel = selected.map((id) => byId.get(id)).filter(Boolean) as Line[];
    const req = buildCombine(docId, sel, effCode, (leafId) => {
      const opt = budget.find((o) => o.id === leafId);
      return opt ? (opt.name ? `${opt.number} - ${opt.name}` : opt.number) : undefined;
    });
    if (!req) return;
    setCombineMsg("");
    setCombinePending(req);
    setSelected([]);
  }

  /** Drop the staged merge. Discard clears it too, with everything else. */
  function cancelCombine() {
    setCombinePending(null);
    setCombineMsg("");
  }

  // Delete a single line from the bill (draft only; writes-gated on the server).
  async function deleteLineById(id: string, label: string) {
    if (!window.confirm(`Delete this line?\n\n${label}\n\nThis removes it from the bill in JobTread.`))
      return;
    setDeletingId(id);
    setSaveMsg("");
    try {
      const res = await fetch("/api/delete-line", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docId, costItemId: id }),
      });
      const json = await res.json();
      if (!res.ok) setSaveMsg(json.error ?? "Delete failed");
      else if (json.previewed)
        setSaveMsg("Preview only — writes are OFF. Nothing was deleted in JobTread.");
      else {
        setSelected((s) => s.filter((x) => x !== id));
        setPicked((p) => {
          const n = { ...p };
          delete n[id];
          return n;
        });
        setEdits((e) => {
          const n = { ...e };
          delete n[id];
          return n;
        });
        await loadBill();
        reloadJtWindow();
      }
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setDeletingId("");
    }
  }

  // Buyback: move a line off this client bill onto a draft bill on Ascent - Shop
  // instead of billing it to the job. Repeat clicks on other lines of THIS bill
  // land on the same Shop bill (see buybackLine's externalId idempotency) — no
  // client-side tracking of "which Shop bill" is needed. Draft-only + writes-
  // gated, like Delete/Add/Combine line. `extended` is the line's current
  // pre-tax dollar amount (handles both a stored line and one mid-edit).
  async function buybackLineById(l: Line, name: string, extended: number) {
    // No confirm here: the card's buyback dialog is the confirmation, and it can
    // hand over several lines in a row.
    setBuybackId(l.id);
    setSaveMsg("");
    try {
      const opt = budget.find((o) => o.id === (picked[l.id] ?? l.jobCostItem?.id ?? ""));
      const description = opt ? (opt.name ? `${opt.number} - ${opt.name}` : opt.number) : undefined;
      const res = await fetch("/api/buyback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceDocId: docId,
          costItemId: l.id,
          name,
          unitCost: round2(extended),
          description,
        }),
      });
      const json = await res.json();
      if (!res.ok) setSaveMsg(json.error ?? "Buyback failed");
      else if (json.previewed)
        setSaveMsg("Preview only — writes are OFF. Nothing was moved in JobTread.");
      else {
        setSaveMsg(
          json.created ? "Moved to a new Shop bill." : "Added to the existing Shop bill.",
        );
        setSelected((s) => s.filter((x) => x !== l.id));
        setPicked((p) => {
          const n = { ...p };
          delete n[l.id];
          return n;
        });
        setEdits((e) => {
          const n = { ...e };
          delete n[l.id];
          return n;
        });
        await loadBill();
        reloadJtWindow();
      }
    } catch (e) {
      setSaveMsg(e instanceof Error ? e.message : "Network error");
    } finally {
      setBuybackId("");
    }
  }

  /**
   * The card's control object — this page's half of the shared contract.
   *
   * Every handler here already existed; none of them changed. What changed is
   * that the MARKUP they drive is now BillCodingCard's instead of a second copy
   * written out on this page. The adapters below exist only because the card
   * speaks `CodingLine` (the board's line shape) while this page's handlers were
   * written against its own `Line` — so each one looks the real line back up by
   * id rather than the two shapes being forced to converge.
   */
  const cardLines: CodingLine[] = codeableLines.map((l) => ({
    id: l.id,
    docId,
    billStatus: header?.status ?? "draft",
    name: l.name ?? "",
    cost: l.cost ?? 0,
    quantity: l.quantity,
    unitCost: l.unitCost,
    code: l.costCode?.number ?? "",
    codeName: l.costCode?.name ?? "",
    jobCostItemId: l.jobCostItem?.id ?? null,
  }));
  const lineById = (id: string) => codeableLines.find((l) => l.id === id);

  const codingCtl: CodingCardCtl = {
    bill: header
      ? {
          id: docId,
          label: title,
          vendor: header.fromName || header.subject || header.name || undefined,
          cost: total,
          status: header.status,
          reviewed,
          // Left unset on purpose. `invoiced` makes the card read-only, and
          // /api/bill does not report whether this bill is on a customer
          // invoice — only the board's payload does. Editing here stays gated on
          // draft status alone (math.isDraft), exactly as this page always
          // gated it; claiming `false` would be asserting something unknown.
          jobPhase,
          number: header.number ?? null,
          issueDate: header.issueDate ?? null,
          dueDate: header.dueDate ?? null,
          dueDays: header.dueDays ?? null,
        }
      : null,
    lines: cardLines,
    math: { isDraft: linesEditable, subtotal, total, deTax, targets },
    jobId,
    c,
    writes,
    manage: canManage,
    codeOptions: budget,
    leafOf: (l) => picked[l.id] ?? lineById(l.id)?.jobCostItem?.id ?? "",
    codeOf: (l) =>
      budget.find((o) => o.id === (picked[l.id] ?? lineById(l.id)?.jobCostItem?.id ?? ""))?.number ??
      "",
    // This page commits with its own Save bar, so a pick is staged in `picked`
    // exactly as it always was — the card does not know or care which.
    stageLine: (lineId, leafId) => setPicked((prev) => ({ ...prev, [lineId]: leafId })),
    staged: { has: (lineId) => picked[lineId] !== undefined },
    remainingFor: (code) => (code && ctc[code] ? ctc[code].remaining : null),
    bulkCode,
    setBulkCode,
    applyCodeToAll,

    edits,
    setLineEdit: (lineId, patch) =>
      setEdits((prev) => ({ ...prev, [lineId]: { ...prev[lineId], ...patch } })),

    taxEdit,
    storedTax,
    taxView,
    setTax: (v) => setTaxEdit(v),

    toggleReviewed: () => void toggleReviewed(),

    setDueDate: (d) => void setDueDate(d),
    dueDateSaving,

    review: {
      flagged: needsReview,
      note: reviewNote,
      setNote: setReviewNote,
      save: (flagged) => void saveReview(flagged),
      saving: reviewSaving,
      msg: reviewMsg,
      by: reviewFlaggedBy,
      at: reviewFlaggedAt,
    },

    approveBill: writes ? () => void approveBill() : undefined,
    approvingBill: approving,
    onVoided: () => router.push(embedded ? "/bills" : backHref),
    // Approving locks the lines, so a split's second line must be saved first.
    lineOps: lineOps.view,
    approveBlocked: lineOps.count ? "Save the split line first." : null,

    isCombinable: (l) => {
      const real = lineById(l.id);
      return real ? isCombinable(real) : false;
    },
    anyCombinable,
    combineSelected: selected,
    toggleCombineSel: toggleSel,
    combineCodeSet: selCodeSet,
    combineHasEdit: selHasEdit,
    canCombine,
    combining: false,
    combineRows,
    combineMsg,
    combinePending,
    cancelCombine,

    buybackId,
    buybackLineById: async (l, name, extended) => {
      const real = lineById(l.id);
      if (real) await buybackLineById(real, name, extended);
    },
    splitBill: async (id, lineIds) => {
      setSaveMsg("");
      const r = await postSplitBill(id, lineIds);
      setSaveMsg(r.text);
      if (r.ok) {
        await loadBill();
        reloadJtWindow();
      }
    },
    reloadBill: async () => {
      await loadBill();
      reloadJtWindow();
    },

    deletingLineId: deletingId,
    deleteLineById: (id, label) => void deleteLineById(id, label),
    // Empty on purpose: this page reports a failed delete through `saveMsg`, in
    // the banner under the header, which is where it has always appeared.
    deleteLineMsg: "",

    addingLine,
    setAddingLine,
    newLine,
    setNewLine,
    addLine: () => void addLine(),
    addLineSaving,
    addLineMsg,
    setAddLineMsg,

    files,
    filesLoading: loading,
    // This page IS the card — it scrolls, and its header already names the bill.
    standalone: true,
    // Not a sticky column here — the scan can be as tall as it wants.
    scanMaxHClass: "max-h-[70dvh]",
    actionsSlot,
    // Push this bill's billing month into the job's tracking sheet — the month
    // of its Invoice Date, which IS its billing month. Renders nothing if the
    // job has no tracking sheet.
    extraActions:
      jobId && header?.issueDate ? (
        <TrackingSheetSyncFor
          jtJobId={jobId}
          ym={header.issueDate.slice(0, 7)}
          monthLabel={monthLabel(header.issueDate.slice(0, 7))}
        />
      ) : null,

    billNumberDraft: billNumber,
    setBillNumberDraft: setBillNumber,
    saveBillNumber: () => void saveBillNumber(),
    billNumberSaving,
    monthOptions: billingMonths(),
    setBillingMonth,
    monthSaving,
    reassignJob,
    changeVendor,
    reassigning,
    filingMsg: reassignMsg || billNumberMsg,
  };

  return (
    // The bottom action drawer is `fixed` to the bottom edge, so the page's own
    // bottom padding has to clear BOTH the drawer and the home-indicator inset
    // (the layout sets viewportFit: "cover", so `env()` is live here).
    <Shell
      embedded={embedded}
      className={
        embedded
          ? inset
            ? "w-full px-3 pt-2"
            : "w-full"
          : "w-full max-w-2xl px-4 pad:max-w-3xl pad:px-7 lg:max-w-6xl 2xl:max-w-7xl pb-[calc(7rem+env(safe-area-inset-bottom))] pt-5"
      }
    >
      {/* Back owns the top row at a 44px hit height (Apple HIG / WCAG 2.5.5
          target size). There is no Refresh here any more — the app header's
          reload button (in the job-picker bar) remounts this page, which
          re-runs the load effect and re-reads the bill from JobTread, so a
          second one on the page was the same action twice. */}
      {!embedded && (
        <div className="flex items-center gap-2">
          <Link
            href={backHref}
            onClick={goBack}
            className="-ml-2 inline-flex min-h-11 items-center rounded-control px-2 text-sm font-semibold text-accent transition hover:bg-accent/10 dark:text-accent-soft"
          >
            ‹ Back
          </Link>
        </div>
      )}

      {/* Flagged for a billing correction — shown up top, and made loud on
          purpose (thick red edge, uppercase heading) so it's the first thing
          seen without scrolling to the coding panel, where the note and its
          controls live. */}
      {needsReview && (
        <Banner tone="warning" className="mt-3 !py-2.5">
          <span aria-hidden className="mr-1.5">
            ⚑
          </span>
          <b>Needs review</b> — {reviewNote ? reviewNote : "flagged for a billing correction."}
        </Banner>
      )}

      {/* One top row, at least 44px tall: Back on the left, the bill's place in the
          queue and its two arrows on the right. Embedded on a phone this row is
          the only navigation above the bill (the section tabs and the list's own
          Back row step aside). */}
      {/* PHONE, embedded: ONE row replaces this one and the total/type block below.
          ‹ back, the total, ‹ 13/99 ›, then Bill | Expense. */}
      {phoneRow && (
        <div className="flex min-h-11 items-center gap-1 pad:hidden">
          <Button variant="ghost" size="md" aria-label={backLabel} onClick={onBack} className="-ml-2 !h-11 !w-9 !px-0 text-xl !text-accent">
            ‹
          </Button>
          <p className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight tabular-nums">
            {lines ? money(total) : ""}
          </p>
          {qIdx >= 0 && queue.length > 1 && (
            <span className="flex shrink-0 items-center">
              {prevId ? (
                <Link
                  href={billLink(prevId)}
                  onClick={() => driveMainWindowToDoc(jobId, prevId)}
                  aria-label="Previous bill"
                  className="inline-flex h-11 w-8 items-center justify-center rounded-control text-xl leading-none text-accent dark:text-accent-soft"
                >
                  ‹
                </Link>
              ) : (
                <span aria-hidden className="inline-flex h-11 w-8 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700">
                  ‹
                </span>
              )}
              <span className="text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                {qIdx + 1}/{queue.length}
              </span>
              {nextId ? (
                <Link
                  href={billLink(nextId)}
                  onClick={() => driveMainWindowToDoc(jobId, nextId)}
                  aria-label="Next bill"
                  className="inline-flex h-11 w-8 items-center justify-center rounded-control text-xl leading-none text-accent dark:text-accent-soft"
                >
                  ›
                </Link>
              ) : (
                <span aria-hidden className="inline-flex h-11 w-8 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700">
                  ›
                </span>
              )}
            </span>
          )}
          {lines &&
            (canManage ? (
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
                  if (!on || header?.name !== t || (header?.qboDocumentType ?? "bill") !== qbo) {
                    patchBill({ name: t, qboDocumentType: qbo });
                  }
                }}
              />
            ) : (
              <span className="text-sm font-semibold">{isExpense ? "Expense" : "Bill"}</span>
            ))}
        </div>
      )}
      {(embedded && onBack) || (qIdx >= 0 && queue.length > 1) ? (
        <nav aria-label="Coding queue" className={`flex min-h-11 items-center gap-0.5 ${phoneRow ? "max-pad:hidden" : ""}`}>
          {embedded && onBack && (
            <Button variant="ghost" size="md" onClick={onBack} className="-ml-3 !text-accent lg:hidden">
              ‹ {backLabel}
            </Button>
          )}
          {qIdx >= 0 && queue.length > 1 && (
            <>
              <span className="ml-auto mr-1 text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                Bill {qIdx + 1} of {queue.length}
              </span>
              {prevId ? (
                <Link
                  href={billLink(prevId)}
                  onClick={() => driveMainWindowToDoc(jobId, prevId)}
                  aria-label="Previous bill"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control text-xl leading-none text-accent transition hover:bg-accent/10 dark:text-accent-soft"
                >
                  ‹
                </Link>
              ) : (
                <span
                  aria-hidden
                  className="inline-flex h-11 w-11 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700"
                >
                  ‹
                </span>
              )}
              {nextId ? (
                <Link
                  href={billLink(nextId)}
                  onClick={() => driveMainWindowToDoc(jobId, nextId)}
                  aria-label="Next bill"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control text-xl leading-none text-accent transition hover:bg-accent/10 dark:text-accent-soft"
                >
                  ›
                </Link>
              ) : (
                <span
                  aria-hidden
                  className="inline-flex h-11 w-11 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700"
                >
                  ›
                </span>
              )}
            </>
          )}
        </nav>
      ) : null}

      <header className="mb-3 mt-1 pad:mb-5">
        <PageTitle>{title}</PageTitle>
        {/* Status, the saved marker and the document's own identifiers are all
            metadata about the same thing, so they share one wrapping strip
            under the title rather than stacking as separate rows. */}
        {/* One quiet strip of metadata, not a row of pills. Status, the saved
            marker, the date and the id are all the same KIND of fact — "what
            this document is" — so they read as one line of small text, and the
            only thing that keeps a coloured chip is the flag, which is the one
            thing here that means act on it. */}
        <MetaLine
          className={`${phoneRow ? "max-pad:!hidden " : ""}mt-1 !flex-nowrap overflow-hidden whitespace-nowrap pad:mt-2 pad:!flex-wrap`}
          items={[
            needsReview && (
              <Chip
                key="flag"
                tone="danger"
                title="Flagged for a billing correction — see the note above"
              >
                ⚑ Needs review
              </Chip>
            ),
            header?.status && <BillStatusBadge key="status" status={header.status} />,
            saved && !reviewed && (
              <span
                key="saved"
                title="Save has been clicked on this bill"
                className="font-semibold text-ok"
              >
                ✓ Saved
              </span>
            ),
            header?.issueDate && (
              <span key="date" className="tabular-nums">
                {header.issueDate}
              </span>
            ),
            <span key="id" className="truncate font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
              {docId}
            </span>,
          ]}
        />

        {/* The total is the number checked on every single bill, so it leads at
            display size in tabular figures. The tax that makes it up is NOT
            here — it sits in the totals block under the line items, where a
            paper invoice puts it. */}
        {lines && (
          <div className={`${phoneRow ? "max-pad:hidden " : ""}mt-2 flex items-end justify-between gap-x-8 gap-y-3 pad:mt-4 pad:flex-wrap pad:justify-start`}>
            {/* The line count is the coding card's (it leaves out the tax line),
                so it is said once, there. */}
            <StatementBlock label="Bill total" value={money(total)} rule={false} className="pad:border-t-[3px] pad:border-accent pad:pt-3" />
            {/* Type: one tap sets the name AND QuickBooks' Push as Bill/Expense, and makes
               it this vendor's default (/api/bill-fields). */}
            <div className="flex items-center gap-2 pb-1">
              <span className="text-[10px] uppercase tracking-wide text-neutral-400">Type</span>
              {canManage ? (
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
                    if (!on || header?.name !== t || (header?.qboDocumentType ?? "bill") !== qbo) {
                      patchBill({ name: t, qboDocumentType: qbo });
                    }
                  }}
                />
              ) : (
                <span className="text-sm font-semibold">{isExpense ? "Expense" : "Bill"}</span>
              )}
            </div>
          </div>
        )}

        {split && (
          <Banner tone={split.matches ? "neutral" : "warning"} className="mt-3 !px-3 !py-2.5 !text-xs">
            Split bill: {split.pieces.map((p) => p.externalId || p.docId).join(" + ")} sum to {money(split.total)}
            {split.matches
              ? `, matches the original ${money(split.originalTotal)}.`
              : `, differs from the original ${money(split.originalTotal)} by ${money(split.totalDiff)}${
                  split.lineDiff ? ` and ${split.lineDiff > 0 ? "+" : ""}${split.lineDiff} lines` : ""
                }.`}
          </Banner>
        )}

        {saveMsg && (
          <Banner tone="neutral" className="mt-3 !px-3 !py-2.5 !text-xs">
            {saveMsg}
          </Banner>
        )}

        {/* Unsaved coding on this bill came back. Said out loud rather than
            restored silently: the figures below now include changes JobTread
            doesn't have, and Save is what sends them. */}
        {restored && (
          <Banner tone="info" className="mt-3 !px-3 !py-2.5 !text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>
                Restored {restored.kept} unsaved change{restored.kept === 1 ? "" : "s"} from{" "}
                {draftSavedAtLabel(restored.savedAt)}
                {restored.dropped > 0 && <> · {restored.dropped} no longer applied</>}. Nothing is
                in JobTread until you Save.
              </span>
              <Button variant="ghost" size="xs" onClick={() => setRestored(null)} className="-my-1 shrink-0">
                Dismiss
              </Button>
            </div>
          </Banner>
        )}

        {/* An admin confirms before a finished bill is sent to QuickBooks. */}
        {pushConfirm && (
          <QboPushConfirmDialog
            confirm={pushConfirm}
            busy={pushSending}
            onCancel={() => setPushConfirm(null)}
            onSend={sendConfirmedPush}
          />
        )}

        {/* Push-to-QB toggle and the Approve-for-payment / Record-payment
            action were hidden 2026-07-18 per request. Their handlers
            (patchBill/pushToQb, approveBill) stay for an easy restore; git holds
            the old markup. Restored, the toggle is a `Segmented` and the action
            a full-width primary `Button`, and a Yes on a bill that has left
            draft opens the admin confirm above. Status still shows via the
            BillStatusBadge above. */}
      </header>

      {loading && <Loading label="Loading bill from JobTread…" />}
      {error && <Banner tone="error">{error}</Banner>}

      {/* THE CODING PANEL — the SAME component the Tracking Sheets workbench
          shows in its right-hand column (BillCodingCard). This page used to
          hand-write its own copy of it: two implementations of one bill, ~480
          lines each, that had to be fixed twice and had already drifted three
          ways (per-line headroom, the needs-review flag, and a billing-month
          picker whose option values did not match the board's, so the same
          Select showed the month on one surface and blank on the other).

          The page keeps what is genuinely page chrome — the title, the status
          badge, the bill total, the sticky Save bar and the tracking-sheet push
          — and the card carries the bill itself: the lines, the coding, the
          scan, the Drive backup, Filing and the needs-review flag. `writes` and
          the commit stay this page's business, exactly as they are the board's:
          the card owns no write of its own. */}
      {lines && (
        <>
          {/* The preview warning qualifies the whole panel, so it sits above
              it. */}
          {!writes && (
            <Banner tone="warning" className="mb-3 !px-3 !py-2.5 !text-xs">
              Saving to JobTread is switched off. Save shows a preview and sends nothing to JobTread.
              Ask an admin to switch it back on.
            </Banner>
          )}
          <BillCodingCard ctl={codingCtl} />
        </>
      )}

      {/* Sticky bottom drawer — always shown once the bill loads, so Save can re-push the
          bill to JobTread even with nothing edited here (JT's stored costs can drift on
          their own). Save re-sends the WHOLE bill (every line + the tax). The page's
          bottom padding keeps content clear of it. */}
      {header && (
        // Docked ABOVE the tab bar via --tabbar-h (globals.css) — both are
        // `fixed` to the bottom edge, so without the offset the tab bar would
        // sit on top of Save. The variable already carries the safe-area inset,
        // which is why this bar no longer adds its own.
        <div
          style={
            embedded
              ? { bottom: "var(--tabbar-h, 0px)", paddingBottom: "var(--bar-pad, 0px)" }
              : { bottom: "var(--tabbar-h, 0px)", left: "var(--rail-w, 0px)" }
          }
          className={`${embedded ? `sticky mt-4 ${inset ? "-mx-3" : ""}` : "fixed inset-x-0"} z-30 print:hidden ${
            // Open, it reads as a sheet over the bill: a full edge, a shadow,
            // and a see-through ground blurring what is behind it. Closed, it
            // is the quiet strip it always was.
            drawerOpen
              ? "rounded-t-card border border-b-0 border-line-strong bg-page/70 shadow-lg backdrop-blur-xl dark:bg-ink/70"
              : "border-t border-line-strong bg-page shadow-[0_-4px_12px_rgba(0,0,0,0.06)] dark:border-white/10 dark:bg-ink"
          }`}
        >
          <div className={embedded ? "px-3" : "max-w-2xl px-4 pad:max-w-3xl pad:px-7 lg:max-w-6xl 2xl:max-w-7xl"}>
            {/* `hidden` rather than a conditional render: TrackingSheetSyncFor
                owns its own sync state, and unmounting it on collapse would
                throw away the result of a sync the office kicked off and
                scrolled away from. Open, the list sits ABOVE the bar's one row,
                so Save never moves under the thumb. */}
            <div
              id="bill-actions"
              hidden={!drawerOpen}
              className="max-h-[70dvh] overflow-y-auto border-b border-line py-3 dark:border-white/10"
            >
              {/* The bill's actions — the coding card renders them here
                  (`actionsSlot`), the same list the Tracking Sheets column
                  shows in its Actions footer, plus this page's tracking-sheet
                  push (`extraActions`). */}
              <div ref={setActionsSlot} />
            </div>

            {/* ONE row, always: the actions toggle, where the bill stands, and
                Save. It used to be two (a handle over a status-and-buttons
                row), and on a phone the status wrapped onto a second line
                between them. Discard shows only when there is something to
                discard, and Save stays a quiet outline until there are
                changes — it still works with none, to re-send the bill (JT's
                stored costs can drift on their own). */}
            <div className="flex min-h-14 items-center gap-2 py-1.5">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                aria-controls="bill-actions"
                className="-ml-2 shrink-0"
              >
                <span
                  aria-hidden
                  className={`inline-block text-[9px] transition-transform ${drawerOpen ? "rotate-180" : ""}`}
                >
                  ▲
                </span>
                {drawerOpen ? "Hide actions" : "Actions"}
              </Button>
              {/* Unsaved work is stated in amber — the same "something is
                  pending" colour the rest of the app uses — so the bar reads
                  differently at a glance depending on whether it matters. */}
              <span className="min-w-0 flex-1 truncate whitespace-nowrap text-right text-xs">
                {changeCount === 0 ? (
                  <span className="text-neutral-500 dark:text-neutral-400">No unsaved changes</span>
                ) : (
                  <span className="font-semibold text-warn">
                    {changeCount} unsaved
                  </span>
                )}
              </span>
              {changeCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    setPicked({});
                    setEdits({});
                    setTaxEdit(null);
                    setCombinePending(null);
                    setCombineMsg("");
                    setSelected([]);
                    lineOps.clear();
                    setRestored(null);
                    // Discard is the office saying "I don't want this work" — so
                    // the saved draft goes with it, on every device.
                    discardDraft(billDraftKey(docId));
                  }}
                  disabled={saving}
                >
                  Discard
                </Button>
              )}
              <Button
                variant={changeCount === 0 ? "secondary" : "primary"}
                size={changeCount === 0 ? "sm" : "lg"}
                className={changeCount === 0 ? "shrink-0" : "min-w-28 flex-1 pad:flex-none"}
                onClick={saveCoding}
                disabled={saving}
              >
                {saving ? "Saving…" : changeCount === 0 ? "Save" : `Save (${changeCount})`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Shell>
  );
}

/** The page's own <main>, or a plain block when the bill sits inside another page. */
function Shell({ embedded, ...props }: React.HTMLAttributes<HTMLElement> & { embedded?: boolean }) {
  return embedded ? <div {...props} /> : <main {...props} />;
}
