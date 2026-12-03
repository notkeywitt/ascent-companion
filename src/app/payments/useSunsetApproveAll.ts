"use client";

import { useState } from "react";
import type { SunsetMonthInvoice } from "@/lib/jobtread";
import { money as moneyN } from "@/lib/money";
import {
  approvalStatusFor,
  monthKeyLabel,
  sunsetMonthFixes,
  sunsetMonthPlan,
  type MonthReconcile,
  type SunsetMonthFix,
} from "@/lib/sunsetStatementMonth";

/** One bill Approve all approves. */
interface ApproveItem {
  docId: string;
  label: string;
  name: string;
  /** A statement bill (stays out of QuickBooks), not an invoice. */
  statement: boolean;
}
interface ApproveBatch {
  items: ApproveItem[];
  /** What the invoices send to QuickBooks. */
  sendTotal: number;
  /** The statements' printed total, before the early-pay discount. */
  statementTotal: number;
}
type Msg = { tone: "success" | "error"; text: string } | null;

/**
 * Approve all on the Sunset Statements page (owner, 2026-12-03). Every statement
 * of the month must be green. The bills those statements print — moved, split,
 * credits and buybacks included — go to QuickBooks as Bills; the statement bills
 * are approved too but stay in JobTread only, so nothing is counted twice. Any
 * setting that is off is listed with one button that fixes it and approves.
 */
export function useSunsetApproveAll(args: {
  activeMonth: string;
  recon: Record<string, unknown>;
  statementBills: readonly { expId: string; docId: string; status: string; name: string; qboIsIgnored?: boolean }[];
  stmtName: (expId: string) => string;
  /** Re-read the page after a write. */
  reload: () => void;
}) {
  const { activeMonth, statementBills, stmtName, reload } = args;
  const [approving, setApproving] = useState("");
  const [approveMsg, setApproveMsg] = useState<Msg>(null);
  /** What must change before Approve all runs; null = not checked yet. */
  const [fixes, setFixes] = useState<SunsetMonthFix[] | null>(null);
  /** What the last check would approve, kept for the fix-then-approve button. */
  const [approveBatch, setApproveBatch] = useState<ApproveBatch | null>(null);

  /** Step 1: the checks. All green approves at once. */
  async function approveAll() {
    if (!activeMonth || approving) return;
    setApproveMsg(null);
    setFixes(null);
    const plan = sunsetMonthPlan(args.recon as Record<string, MonthReconcile>, activeMonth);
    if (!plan.expIds.length) {
      setApproveMsg({ tone: "error", text: "The invoice check has not loaded for this month yet. Try again in a moment." });
      return;
    }
    if (!plan.partsListed) {
      setApproveMsg({
        tone: "error",
        text: "Nothing was approved. The Sunset check on the back end needs an update before it can list every return and split part. Ask for the Apps Script deploy.",
      });
      return;
    }
    if (plan.notGreen.length) {
      setApproveMsg({
        tone: "error",
        text: `Nothing was approved. These statements do not reconcile yet: ${plan.notGreen.map(stmtName).join(", ")}. Get them green first, so QuickBooks gets exactly what Sunset billed.`,
      });
      return;
    }
    setApproving("checking");
    try {
      const r = await fetch("/api/sunset-statements/month-invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docIds: plan.docIds }),
      });
      const j = await r.json();
      if (!r.ok || j.ok === false) throw new Error(j.error ?? "Could not read the month's Sunset invoices");
      const invoices = (j.invoices ?? []) as SunsetMonthInvoice[];
      const batch: ApproveBatch = {
        items: [
          ...invoices
            .filter((i) => i.status === "draft")
            .map((i) => ({ docId: i.docId, label: `#${i.number || i.docId}`, name: i.name, statement: false })),
          ...statementBills
            .filter((b) => b.status === "draft")
            .map((b) => ({ docId: b.docId, label: stmtName(b.expId), name: b.name, statement: true })),
        ],
        sendTotal: Math.round(invoices.reduce((t, i) => t + i.cost, 0) * 100) / 100,
        statementTotal: plan.statementTotal,
      };
      setApproveBatch(batch);
      const found = sunsetMonthFixes(invoices, statementBills);
      setFixes(found);
      setApproving("");
      if (found.length) return;
      if (!batch.items.length) {
        const credits = await creditsStep(batch.statementTotal);
        setApproveMsg({ tone: credits.ok ? "success" : "error", text: `Every bill for ${monthKeyLabel(activeMonth)} is already approved. ${credits.text}` });
      } else await approveItems(batch);
    } catch (e) {
      setApproving("");
      setApproveMsg({ tone: "error", text: `Nothing was approved. ${e instanceof Error ? e.message : "Request failed"}` });
    }
  }

  /** Step 2: make every listed change, then approve if all of them took. */
  async function applyFixes() {
    if (!fixes?.length || approving || !approveBatch) return;
    const failures: string[] = [];
    for (let i = 0; i < fixes.length; i++) {
      setApproving(`fixing ${i + 1} of ${fixes.length}`);
      const f = fixes[i];
      try {
        const r = await fetch("/api/bill-fields", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: f.docId, ...f.change }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.error) failures.push(`${f.label} ${j.error ?? "Save failed"}`);
        else if (j.previewed) failures.push("JobTread writes are off, so nothing was changed.");
      } catch (e) {
        failures.push(`${f.label} ${e instanceof Error ? e.message : "Request failed"}`);
      }
    }
    setApproving("");
    if (failures.length) {
      setApproveMsg({
        tone: "error",
        text: `Nothing was approved. ${failures.length} change${failures.length === 1 ? "" : "s"} did not save: ${failures.join(" ")}`,
      });
      reload();
      return;
    }
    // Every fix took: the renamed invoices are now Bills (approvalStatusFor reads the name).
    const renamed = new Set(fixes.filter((f) => f.change.name).map((f) => f.docId));
    setFixes([]);
    await approveItems({
      ...approveBatch,
      items: approveBatch.items.map((i) => (renamed.has(i.docId) ? { ...i, name: "Bill" } : i)),
    });
  }

  /** Step 3: approve the invoices (to QuickBooks as Bills) and the statement bills (JobTread only). */
  async function approveItems(b: ApproveBatch) {
    const label = monthKeyLabel(activeMonth);
    const inv = b.items.filter((i) => !i.statement).length;
    const stm = b.items.length - inv;
    if (
      !window.confirm(
        `Approve ${inv} Sunset invoice${inv === 1 ? "" : "s"} and ${stm} statement bill${stm === 1 ? "" : "s"} for ${label}?\n\n` +
          `The invoices go to QuickBooks as Bills: ${moneyN(b.sendTotal)} in all. The statements print ${moneyN(b.statementTotal)} before the early-pay discount.\n` +
          `The statement bills stay in JobTread only. Then one statement-credits bill (the early-pay discounts and any carried balance) goes to QuickBooks, so the month totals what the statements charge.\n` +
          `Approving locks each bill's lines.`,
      )
    )
      return;
    setApproveMsg(null);
    const failures: string[] = [];
    let previewed = false;
    for (let i = 0; i < b.items.length; i++) {
      setApproving(`${i + 1} of ${b.items.length}`);
      const it = b.items[i];
      try {
        const r = await fetch("/api/bill-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: it.docId, status: approvalStatusFor(it.name) }),
        });
        const j = await r.json();
        if (!r.ok || j.error) failures.push(`${it.label}: ${j.error ?? "Approve failed"}`);
        else if (j.previewed) previewed = true;
      } catch (e) {
        failures.push(`${it.label}: ${e instanceof Error ? e.message : "Request failed"}`);
      }
    }
    const ok = b.items.length - failures.length;
    if (previewed) setApproveMsg({ tone: "error", text: "JobTread writes are off, so nothing was approved." });
    else if (failures.length) {
      // The credits bill waits until every invoice is in: it is sized to the whole month.
      setApproveMsg({ tone: "error", text: `${ok} approved. ${failures.length} failed — ${failures.join("; ")}. The statement-credits bill waits until all are approved.` });
    } else {
      const credits = await creditsStep(b.statementTotal);
      setApproveMsg({
        tone: credits.ok ? "success" : "error",
        text: `✓ ${ok} bill${ok === 1 ? "" : "s"} approved for ${label}. ${moneyN(b.sendTotal)} of Sunset invoices sent to QuickBooks. ${credits.text}`,
      });
    }
    setApproving("");
    reload();
  }

  /**
   * Step 4: make (or find) the month's statement-credits bill and approve it, so
   * QuickBooks' month equals the statements' net. `invoiceTotal` = the
   * statements' printed invoice lines (what a green month sent).
   */
  async function creditsStep(invoiceTotal: number): Promise<{ ok: boolean; text: string }> {
    setApproving("credits");
    try {
      const r = await fetch("/api/sunset-statement-bills/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: activeMonth, invoiceTotal }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) return { ok: false, text: `The statement-credits bill was not made: ${j.error ?? "request failed"}` };
      if (j.previewed) return { ok: false, text: "JobTread writes are off, so no statement-credits bill was made." };
      if (!j.docId) return { ok: true, text: "No statement credits this month." };
      const amount = moneyN(Number(j.amount) || 0);
      if (j.status === "draft") {
        const a = await fetch("/api/bill-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: j.docId, status: approvalStatusFor(String(j.name ?? "")) }),
        });
        const aj = await a.json().catch(() => ({}));
        if (!a.ok || aj.error) return { ok: false, text: `Statement-credits bill (${amount}) made but not approved: ${aj.error ?? "request failed"}` };
      }
      return {
        ok: true,
        text: `Statement-credits bill ${amount} ${j.created ? "made and approved" : "already there"}. In JobTread, apply its credit adjustment so it reaches QuickBooks.`,
      };
    } catch (e) {
      return { ok: false, text: `The statement-credits bill was not made: ${e instanceof Error ? e.message : "request failed"}` };
    } finally {
      setApproving("");
    }
  }

  return { approving, approveMsg, setApproveMsg, fixes, setFixes, approveAll, applyFixes };
}
