import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { getInvoiceForDraw, getLineJournalSnapshot, resolveDepositLeaf, writeDepositDraw } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { planDepositDraw } from "@/lib/deposits";
import { addDraw, removeDraw, updateDraw } from "@/lib/depositLinks";
import { readDeposits, writeDepositSheet } from "@/lib/depositRead";
import { openJournal } from "@/lib/financialJournal";
import { qboLock } from "@/lib/qboLock";

// The draw, its verify, then the tracking sheet's Deposits tab (up to 30s).
export const maxDuration = 60;

/**
 * APPLY THE DEPOSIT TO A DRAFT INVOICE — the one JobTread write behind the
 * deposit card.
 *
 * POST { invoiceId, amount } sets the invoice's ONE Deposit line to −amount:
 * adds it, changes it, or (amount 0) removes it. Every limit is checked on a
 * deposit read fresh here, never on figures the browser sent:
 *   - a DRAFT customer invoice that QuickBooks has not seen (`qboLock`);
 *   - no more than the deposit has left;
 *   - no more than the invoice's own total.
 * The write is verified (price moved by the draw, tax did not move) and undone
 * on a mismatch, then journalled. The draw on the deposit's list follows the
 * line: added, changed or removed with it. Answers with the card's fresh
 * payload, plus `depositSheet`: the rewrite of the tracking sheet's Deposits
 * tab for the invoice's month, which never fails the draw.
 *
 * Gated by the `recode` view (its `/api/deposits` path covers this route) and by
 * `writesEnabled()`.
 */
export async function POST(req: NextRequest) {
  // Money-moving: office or admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  if (!writesEnabled()) {
    return NextResponse.json({ error: "JobTread writes are switched off for this app." }, { status: 403 });
  }
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  const invoiceId = String(body?.invoiceId ?? "").trim();
  const amount = Number(body?.amount);
  if (!invoiceId) return NextResponse.json({ error: "Pass invoiceId" }, { status: 400 });

  const cfg = getPaveConfig();
  // Fails CLOSED: if JobTread can't say whether QuickBooks holds it, no write.
  const locked = await qboLock(cfg, { docId: invoiceId });
  if (locked) return locked;

  let inv;
  let plan;
  let before;
  try {
    inv = await getInvoiceForDraw(cfg, invoiceId);
    before = (await readDeposits(inv.jobId)).deposit;
    plan = planDepositDraw(before, inv, amount);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 });
  if (plan.mode === "noop") return NextResponse.json(await readDeposits(inv.jobId));

  const j = await openJournal("/api/deposits/apply");
  const action = plan.mode === "delete" ? "invoice.deposit.remove" : "invoice.deposit.apply";
  // A removed line leaves a record, not a disappearance (CLAUDE.md).
  const snapshot = plan.mode === "delete" && plan.lineId ? await getLineJournalSnapshot(cfg, plan.lineId) : null;
  let lineId: string | null = null;
  try {
    const leafId = plan.mode === "create" ? await resolveDepositLeaf(cfg, inv.jobId) : null;
    const res = await writeDepositDraw(cfg, inv, { ...plan, mode: plan.mode }, leafId);
    lineId = res.lineId ?? plan.lineId;
    await j.record([
      {
        action,
        entity: "line",
        entityId: lineId ?? "",
        docId: inv.id,
        jobId: inv.jobId,
        field: "price",
        before: -plan.from,
        after: -plan.to,
        beforeSource: "read",
        amount: Math.round((plan.to - plan.from) * 100) / 100,
        meta: { invoiceNumber: inv.number, mode: plan.mode, leafId, totalsBefore: res.before, totalsAfter: res.after, snapshot },
      },
    ]);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await j.record([
      { action, entity: "line", entityId: plan.lineId ?? "", docId: inv.id, jobId: inv.jobId, outcome: "error", error, amount: plan.to - plan.from },
    ]);
    return NextResponse.json({ error }, { status: 502 });
  }

  // The line landed: keep the deposit's list in step with it.
  try {
    const listed = before.draws.filter((d) => d.lineId && d.lineId === plan.lineId);
    if (plan.mode === "delete") {
      for (const d of listed) await removeDraw(inv.jobId, d.id);
    } else if (listed.length) {
      await updateDraw(inv.jobId, listed[0].id, { amount: plan.to });
    } else {
      const today = new Date().toISOString().slice(0, 10);
      await addDraw(inv.jobId, { amount: plan.to, date: today, note: "", lineId }, j.actor.email);
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `The invoice is changed, but the deposit's list was not: ${error}` }, { status: 502 });
  }

  // Rewrite the sheet's Deposits tab for the invoice's billing month (its issue
  // month). Never fails the draw.
  let fresh;
  try {
    fresh = await readDeposits(inv.jobId);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `The draw is saved, but the re-read failed: ${error}` }, { status: 502 });
  }
  const date = [...fresh.deposit.draws, ...before.draws].find((d) => d.invoiceId === inv.id)?.date;
  const depositSheet = date
    ? await writeDepositSheet({ jtJobId: inv.jobId, ym: date.slice(0, 7), deposit: fresh.deposit })
    : { ok: false, error: "The invoice has no date, so the sheet's month is unknown." };
  return NextResponse.json({ ...fresh, depositSheet });
}
