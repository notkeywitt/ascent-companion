import { NextRequest, NextResponse } from "next/server";
import { applyCreditAdjustment } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";

// POST /api/sunset-statement-bills/credit-adjustment { docId }
// Apply a Sunset vendor credit (the "credit adjustment" JobTread needs before it
// pushes a vendor credit to QuickBooks). One credit per call, so the office can
// try one first and check it in JobTread and QuickBooks (owner, 2026-12-04).
// Safe to repeat: see applyCreditAdjustment.
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let body: { docId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const docId = String(body.docId ?? "").trim();
  if (!docId) return NextResponse.json({ error: "docId required" }, { status: 400 });
  if (!writesEnabled()) return NextResponse.json({ previewed: true, wrote: false });
  try {
    const r = await applyCreditAdjustment(getPaveConfig(), docId);
    if (r.applied) {
      const j = await openJournal("/api/sunset-statement-bills/credit-adjustment");
      await j.record([
        {
          action: "bill.payment",
          entity: "bill",
          entityId: docId,
          docId,
          jobId: "",
          after: { creditAdjustment: r.amount, balanceAfter: r.balanceAfter },
          beforeSource: "none",
          amount: r.amount,
          meta: { source: "sunset-credit-adjustment" },
        },
      ]);
    }
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
