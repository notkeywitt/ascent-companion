import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { hasGrant } from "@/lib/config";
import { parseDollars } from "@/lib/deposits";
import { readDeposits } from "@/lib/depositRead";
import { addDraw, readStoredDeposit, removeDraw, saveDeposit, updateDraw } from "@/lib/depositLinks";
import { openJournal } from "@/lib/financialJournal";

/**
 * JOB DEPOSITS — one job's deposit, its draws and its client payments.
 *
 * GET  ?jobId=  → { deposit, payments, invoicedTotal, … }. Read-only against JobTread.
 * POST { jobId, action, … } edits the companion database only, then answers
 *      with the fresh GET body. Nothing here writes to JobTread:
 *        save-deposit  { amount, paymentIds }   amount null clears it
 *        add-draw      { amount, date, note, lineId? }
 *        attach-draw   { id, lineId }           lineId null detaches
 *        remove-draw   { id }
 *
 * Gated by the `recode` (Tracking Sheets) view's paths. Rules: src/lib/deposits.ts.
 */

const fail = (e: unknown, status = 502) =>
  NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function GET(req: NextRequest) {
  if (!hasGrant()) return bad("JT_GRANT_KEY is not set.");
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim();
  if (!jobId) return bad("Pass jobId");
  try {
    return NextResponse.json(await readDeposits(jobId));
  } catch (e) {
    return fail(e);
  }
}

const MAX = 50_000_000;
const dollars = (v: unknown) => {
  const n = parseDollars(v);
  return Number.isFinite(n) && n > 0 && n <= MAX ? n : null;
};

export async function POST(req: NextRequest) {
  // Money-moving: office or admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  if (!hasGrant()) return bad("JT_GRANT_KEY is not set.");
  let body: any;
  try {
    body = await req.json();
  } catch {
    return bad("Send JSON.");
  }
  const jobId = String(body?.jobId ?? "").trim();
  const action = String(body?.action ?? "");
  if (!jobId) return bad("Pass jobId");
  const id = Number(body?.id);
  const lineId = body?.lineId ? String(body.lineId) : null;

  const j = await openJournal("/api/deposits");
  const before = await readStoredDeposit(jobId);
  const entry = { entity: "deposit", entityId: jobId, jobId, beforeSource: "read" as const };
  try {
    if (action === "save-deposit") {
      const amount = body?.amount == null || body.amount === "" ? null : dollars(body.amount);
      if (body?.amount != null && body.amount !== "" && amount == null) return bad("Enter the deposit as a dollar amount.");
      const paymentIds: string[] = Array.isArray(body?.paymentIds) ? body.paymentIds.map(String) : [];
      await saveDeposit(jobId, amount, paymentIds, j.actor.email);
      await j.record([
        {
          ...entry,
          action: "deposit.save",
          field: "deposit",
          before: { amount: before.amount, paymentIds: before.paymentIds },
          after: { amount, paymentIds },
          amount,
        },
      ]);
    } else if (action === "add-draw") {
      const amount = dollars(body?.amount);
      if (amount == null) return bad("Enter the draw as a dollar amount.");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date ?? "")) ? String(body.date) : "";
      const newId = await addDraw(jobId, { amount, date, note: String(body?.note ?? ""), lineId }, j.actor.email);
      await j.record([{ ...entry, action: "deposit.draw.add", field: "draw", before: null, after: { id: newId, amount, date, lineId }, amount }]);
    } else if (action === "attach-draw" || action === "remove-draw") {
      const draw = before.draws.find((d) => d.id === id);
      if (!draw) return bad("That draw is not on this job's list.");
      if (action === "attach-draw") await updateDraw(jobId, id, { lineId });
      else await removeDraw(jobId, id);
      await j.record([
        {
          ...entry,
          action: `deposit.draw.${action === "attach-draw" ? "attach" : "remove"}`,
          field: "draw",
          before: draw,
          after: action === "attach-draw" ? { ...draw, lineId } : null,
          amount: draw.amount,
        },
      ]);
    } else {
      return bad(`Unknown action "${action}".`);
    }
    return NextResponse.json(await readDeposits(jobId));
  } catch (e) {
    await j.record([{ ...entry, action: `deposit.${action}`, outcome: "error", error: String(e) }]);
    return fail(e);
  }
}
