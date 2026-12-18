"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { useRouter } from "next/navigation";
import { jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import type { VendorRef } from "@/components/ChangeVendor";
import type { useBillMove } from "@/components/BillMove";
import { issueDateFor } from "@/lib/billingMonths";
import { billDraftKey, discardDraft } from "@/lib/codingDraft";
import type { QboPushConfirm } from "@/lib/qboPushGuard";
import { hubHref } from "@/lib/hubUrl";
import { reloadJtWindow, type Header, type Line } from "./billPayload";

/**
 * The bill's header-level actions, lifted out of BillView unchanged: its Vendor
 * Bill Number, billing month, due date, Bill/Expense type and QuickBooks push,
 * the "reviewed" and "Needs review" flags, the split-bill check, and moving it
 * to another job or vendor. BillView passes in the state it shares with them.
 */
export function useBillHeaderActions({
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
}: {
  docId: string;
  jobId: string;
  header: Header | null;
  setHeader: Dispatch<SetStateAction<Header | null>>;
  setSaveMsg: Dispatch<SetStateAction<string>>;
  reviewed: boolean;
  setReviewed: Dispatch<SetStateAction<boolean>>;
  lines: Line[] | null;
  changeCount: number;
  invalidateBills: () => void;
  reloadHeader: () => Promise<void>;
  router: ReturnType<typeof useRouter>;
  startBillMove: ReturnType<typeof useBillMove>["start"];
}) {
  const [reassignMsg, setReassignMsg] = useState("");
  const [reassigning, setReassigning] = useState(false);
  const [monthSaving, setMonthSaving] = useState(false);
  const [dueDateSaving, setDueDateSaving] = useState(false);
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

  // Vendor Bill Number editor (JobTread externalId). Local draft synced from the
  // header; committed on blur so we don't write on every keystroke.
  const [billNumber, setBillNumber] = useState("");
  const [billNumberSaving, setBillNumberSaving] = useState(false);
  const [billNumberMsg, setBillNumberMsg] = useState("");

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

  return {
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
  };
}
