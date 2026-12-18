"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/Toast";
import type { Option } from "@/components/CostCodeSelect";
import { jobAddress } from "@/components/JobPicker";
import { useConnectable } from "./InvoiceConnectButton";
import type { RowMark } from "@/lib/invoiceDrift";
import type { InvoiceDrift } from "@/lib/jobtread";
import type { CostDonutRow } from "./CostDonuts";
import { type CodingCardCtl, money } from "./BillCodingCard";
import { billLineMath } from "@/lib/billLineMath";
import {
  allTimeRingRowsOf,
  laneRowsOf,
  monthInvoicedTotal,
  monthIsInvoiced,
  remainingForCode,
  taxViewOf,
  timeHeadroomOf,
  toBeInvoiced,
} from "./boardMath";
import type { CodeHeadroom } from "@/components/TimeEntryList";
import { useLineDrag } from "./useLineDrag";
import { useCodeDrill } from "./useCodeDrill";
import { useBillFiles } from "./useBillFiles";
import { useLineEdits } from "./useLineEdits";
import { useBillReview } from "./useBillReview";
import { useHandwriting } from "./useHandwriting";
import { useBillFields } from "./useBillFields";
import { saveCoding } from "./saveCoding";
import { useBillApproval } from "./useBillApproval";
import { reconStatus } from "@/components/InvoiceReconcile";
import { driveMainWindowToDoc } from "@/components/BillingSummary";
import { type FindingLink, sourceLinkOf } from "./PreSendCheck";
import type { Selection } from "./DraftWorkbench";
import { type LaborFocus, readLaborFocus, withoutFocus } from "./findingFocus";
import type { Finding } from "@/lib/invoiceReview/types";
import { confirmLeaveIfDirty } from "@/lib/useUnsavedChanges";
import { discardDraft } from "@/lib/codingDraft";
import { billingMonths } from "@/lib/billingMonths";
import type { BoardEmbed } from "./boardTypes";
import { useBoardData } from "./useBoardData";

/**
 * Everything the tracking-sheet board holds, for ./Board and the panels it
 * draws (BoardCenterCol, BoardCodingCol, BoardOverlays, BoardClosing,
 * BoardBillRow). First half in ./useBoardData.
 */
export function useBoard(embed: BoardEmbed | undefined) {
  const d = useBoardData(embed);
  const {
    allTime, autosaveArmedRef, belowXl, billCodeOptions, billMove, billTax, c, canApprove,
    canManage, canWrite, closed, codeOf, combinePending, data, dirty, draftKey, edits, headroom,
    jobId, leafById, leafOf, leavesByCode, lineOps, linesByDoc, load, loading, markTimeApproved,
    mode, monthTime, openDocId, openIndex, orderedBills, params, railHidden, recon, reconNonce,
    restoreStartedRef, role, router, setBillBlockOpen, setBillCodeFilter, setCombinePending,
    setData, setEdits, setMode, setOpenDocId, setOpenTimeId, setReconNonce, setRestoreMsg,
    setStaged, setSunsetBlockOpen, setSyncing, setSyncMsg, setTaxEdits, setTimeBlockOpen,
    setTimeEdits, setTimeSelected, setTimeStaged, setTypeEdits, staged, startBillMove, stepBill,
    sunsetDocIds, taxEdits, timeCodeOf, timeEdits, timeFilters, timeStaged, typeEdits, wide, ym,
  } = d;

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
  }, [setStaged, setSyncMsg]);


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
    reloadBill: () => load({ preserveStaged: true }),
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

  const afterInvoice = () => {
    void load({ preserveStaged: true });
    setReconNonce((n) => n + 1);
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

  // Embedded (the Jobs page): the same column, without the page's own frame.
  // The Jobs page has no budget column (owner, 2026-12-05).
  const railOff = railHidden || wide;

  return {
    ...d,
    approveOpen, setApproveOpen, approving, approveMsg, setApproveMsg, draftBills, approvalTarget,
    approveOneBill, approveDraftBills, allApproved, approveWithLabor, setApproveWithLabor,
    laborApproving, setLaborApproving, laborToApprove, approveAll, showApprove, reconReady,
    draftInvoice, checksDrift, connectable, invoiceDrift, setInvoiceDrift, onInvoiceDrift,
    driftMarks, timeHeadroomFor, openBill, review, saveReview, setReview, handwritten, openLines,
    openStoredTax, openTaxEdit, openTaxView, openMath, addLine, addLineMsg, addLineSaving,
    addingLine, anyCombinable, applyCodeToAll, bulkCode, buybackId, buybackLineById, splitBill,
    canCombine, cancelCombine, combineCodeSet, combineHasEdit, combineMsg, combineRows,
    combineSelected, combining, deleteLineById, deleteLineMsg, deletingLineId, isCombinable,
    newLine, setAddLineMsg, setAddingLine, setBulkCode, setCombineMsg, setCombining, setNewLine,
    toggleCombineSel, openBillDirty, billNumberDraft, billNumberSaving, changeVendor,
    dueDateSaving, filingMsg, monthSaving, reassignJob, saveBillNumber, setBillNumberDraft,
    setBillingMonth, setDueDate, stageBillType, files, filesLoading, laneRows, codeOptions,
    stageLine, toggleReviewed, codingCtl, revertAll, codeDrill, contributors, contributorsError,
    contributorsLoading, donutDetail, drillBills, drillTime, ensureContributors, openCodeDrill,
    setCodeDrill, allTimeRingRows, beginDrag, dragLineIds, dragOverCode, dropHandlers, endDrag,
    leafPicker, moveLinesToLeaf, setLeafPicker, save, barHover, setBarHover, noHover, setNoHover,
    billPopup, setBillPopup, focusLabor, urlFocus, focusBill, focusDone, onOpenBill, jobTitle,
    customerName, headerTitle, headerAddress, onPickJob, afterInvoice, billOrder, openBillInPlace,
    openFindingBill, findingLink, invoicedMonth, headLabel, headValue, headSub, sharedCodeOptions,
    railOff,
  };
}

export type BoardState = ReturnType<typeof useBoard>;
