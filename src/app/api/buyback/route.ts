import { NextRequest, NextResponse } from "next/server";
import { buybackLine, clearJobCostCaches, getBillJournalSnapshot } from "@/lib/jobtread";
import { openJournal } from "@/lib/financialJournal";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { qboLock } from "@/lib/qboLock";

interface Body {
  sourceDocId?: string;
  costItemId?: string;
  name?: string;
  unitCost?: number;
  description?: string;
}

/**
 * Buyback: move one bill line off a client job's bill onto a draft bill on the
 * Ascent - Shop job (created on first use, reused on repeat clicks against the
 * same source bill — see buybackLine's externalId idempotency).
 * DISABLED BY DEFAULT: unless COMPANION_WRITES_ENABLED=true this writes nothing
 * and returns a preview, matching /api/code, /api/add-line, /api/combine-lines.
 *
 * The write chain is several sequential JobTread round trips (read the source
 * bill, find-or-create the Shop bill, add the line, delete the source line) —
 * same shape as /api/reassign-job, so it gets the same longer timeout allowance.
 */
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const sourceDocId = (body.sourceDocId ?? "").trim();
  const costItemId = (body.costItemId ?? "").trim();
  const name = (body.name ?? "").trim() || "Line item";
  if (!sourceDocId || !costItemId) {
    return NextResponse.json(
      { error: "sourceDocId and costItemId are required." },
      { status: 400 },
    );
  }
  if (typeof body.unitCost !== "number" || !Number.isFinite(body.unitCost)) {
    return NextResponse.json({ error: "unitCost (number) is required." }, { status: 400 });
  }

  if (!writesEnabled()) {
    return NextResponse.json({
      previewed: true,
      wrote: false,
      message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). Nothing was moved in JobTread.",
    });
  }

  const cfg = getPaveConfig();
  // The SOURCE bill is the one being changed (a line comes off it), so the
  // line must sit on it, and it must not be in QuickBooks — src/lib/qboLock.ts.
  const locked = await qboLock(cfg, { docId: sourceDocId, costItemIds: [costItemId], billOnly: true });
  if (locked) return locked;
  // Journalled (QBO_MONEY_AUDIT 2.9): which line moved, to which Shop bill.
  const journal = await openJournal("/api/buyback");
  const prior = await getBillJournalSnapshot(cfg, sourceDocId);
  const base = {
    action: "line.buyback",
    entity: "line",
    entityId: costItemId,
    docId: sourceDocId,
    jobId: prior?.jobId ?? "",
    field: "",
    before: { docId: sourceDocId, name, unitCost: body.unitCost },
    beforeSource: "client" as const,
    amount: body.unitCost,
  };
  try {
    const { shopDocId, created } = await buybackLine(cfg, {
      sourceDocId,
      costItemId,
      name,
      unitCost: body.unitCost,
      description: body.description,
    });
    await journal.record([{ ...base, after: { shopDocId, createdShopBill: created } }]);
    clearJobCostCaches(); // moves a line's cost off one job's actuals and onto Shop's
    return NextResponse.json({ previewed: false, wrote: true, shopDocId, created });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    await journal.record([{ ...base, after: "Shop bill", outcome: "error", error: message }]);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
