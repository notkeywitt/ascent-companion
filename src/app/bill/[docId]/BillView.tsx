"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { type Option } from "@/components/CostCodeSelect";
import { useBillMove } from "@/components/BillMove";
import {
  Banner,
  Card,
  Loading,
  SectionHeading,
} from "@/components/ui";
import { TrackingSheetSyncFor } from "@/components/TrackingSheetSync";
import { billLineMath, codingOnly, recodeLog } from "@/lib/billLineMath";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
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
  loadDraft,
  reconcileDraft,
  saveDraft,
} from "@/lib/codingDraft";
import { isTaxRecoverable, SALES_TAX_LINE_NAME, splitSalesTax } from "@/lib/salesTax";
import { postSplitBill } from "@/lib/splitBillClient";
import { hubHref } from "@/lib/hubUrl";
import { useAccess } from "@/components/AccessProvider";
import { useLineOps } from "@/app/trackingsheet/useLineOps";
import {
  billCache,
  cachedBillPayload,
  fetchBillPayload,
  reloadJtWindow,
  type BillPayload,
  type FileNode,
  type Header,
  type Line,
} from "./billPayload";
import { useBillHeaderActions } from "./useBillHeaderActions";
import { BillViewHeader } from "./BillViewHeader";
import { BillSaveBar } from "./BillSaveBar";

export { prefetchBill } from "./billPayload";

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
  const [bulkCode, setBulkCode] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [saved, setSaved] = useState(false); // Save has been clicked on this bill (assistant-local)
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

  // The bill's header-level actions — see useBillHeaderActions.ts.
  const {
    reassignMsg,
    reassigning,
    monthSaving,
    dueDateSaving,
    needsReview,
    reviewNote,
    setReviewNote,
    reviewFlaggedBy,
    reviewFlaggedAt,
    reviewSaving,
    reviewMsg,
    split,
    billNumber,
    setBillNumber,
    billNumberSaving,
    billNumberMsg,
    saveBillNumber,
    patchBill,
    pushConfirm,
    setPushConfirm,
    pushSending,
    sendConfirmedPush,
    reassignJob,
    changeVendor,
    setBillingMonth,
    setDueDate,
    toggleReviewed,
    saveReview,
  } = useBillHeaderActions({
    docId,
    jobId,
    header,
    setHeader,
    setSaveMsg,
    reviewed,
    setReviewed,
    lines,
    changeCount,
    invalidateBills,
    reloadHeader,
    router,
    startBillMove,
  });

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

  // Discard: drop every unsaved edit on this bill (the sticky bar's button).
  function discardChanges() {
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
  }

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
      <BillViewHeader
        {...{ embedded, phoneRow, onBack, backLabel, backHref, goBack, billLink, qIdx, queue, prevId }}
        {...{ nextId, docId, jobId, header, lines, title, total, canManage, isExpense, saved }}
        {...{ reviewed, saveMsg, restored, setRestored, needsReview, reviewNote, split, patchBill }}
        {...{ pushConfirm, pushSending, setPushConfirm, sendConfirmedPush }}
      />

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

      <BillSaveBar
        {...{ embedded, inset, header, drawerOpen, setDrawerOpen, setActionsSlot, changeCount }}
        {...{ saving, saveCoding }}
        onDiscard={discardChanges}
      />
    </Shell>
  );
}

/** The page's own <main>, or a plain block when the bill sits inside another page. */
function Shell({ embedded, ...props }: React.HTMLAttributes<HTMLElement> & { embedded?: boolean }) {
  return embedded ? <div {...props} /> : <main {...props} />;
}
