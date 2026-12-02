import { NextRequest, NextResponse } from "next/server";

import { cleanReason } from "@/lib/billDeletionRules";
import { getPaveConfig, writesEnabled } from "@/lib/config";
import { deleteBillKeepingHistory } from "@/lib/deleteBill";
import { requireAdmin } from "@/lib/officeOnly";
import { qboLock } from "@/lib/qboLock";

// DELETE A BILL — admin only (owner, 2026-12-01). Office and lead mark a bill
// for deletion (/api/bill-deletions); an admin deletes it here. The bill is
// saved to the app's history first (src/lib/deleteBill.ts has the steps). A
// bill already in QuickBooks is refused: the bookkeeper deletes it there.
//
// POST /api/delete-bill { docId, reason? } → { ok, id, pdfUrl } | { error }
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: { docId?: unknown; reason?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const docId = String(body.docId ?? "").trim();
  if (!docId) return NextResponse.json({ error: "docId is required." }, { status: 400 });
  if (!writesEnabled()) {
    return NextResponse.json({ previewed: true, wrote: false, error: "Writes are OFF. The bill was not deleted." });
  }

  const cfg = getPaveConfig();
  const locked = await qboLock(cfg, { docId });
  if (locked) return locked;

  const out = await deleteBillKeepingHistory({ cfg, docId, reason: cleanReason(body.reason), route: "/api/delete-bill" });
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out);
}
