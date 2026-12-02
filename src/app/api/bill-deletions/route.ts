import { NextRequest, NextResponse } from "next/server";

import { cancelMark, listDeletions, markForDeletion, openMarkFor } from "@/lib/billDeletions";
import { cleanReason, snapshotFromDetail, summaryOf } from "@/lib/billDeletionRules";
import { getPaveConfig } from "@/lib/config";
import { resolveActor } from "@/lib/financialJournal";
import { getBillDetail } from "@/lib/jobtread";
import { requireOfficeLeadOrAdmin } from "@/lib/officeOnly";
import { readQboState } from "@/lib/qboLock";

// BILLS MARKED FOR DELETION (owner, 2026-12-01). Office and lead mark a bill;
// admin deletes it through /api/delete-bill. Marking writes only the companion
// DB — nothing in JobTread changes until an admin deletes.
//
// GET   /api/bill-deletions               → { marked, history }  (the Deletions tab)
// GET   /api/bill-deletions?docId=…       → { mark }             (the bill card's tag)
// POST  /api/bill-deletions { docId, reason }      → { mark }
// PATCH /api/bill-deletions { id, action: "cancel" } → { mark }
//
// Office, lead or admin by ROLE, on top of the view gate.

export async function GET(req: NextRequest) {
  const denied = await requireOfficeLeadOrAdmin();
  if (denied) return denied;
  const docId = (req.nextUrl.searchParams.get("docId") ?? "").trim();
  try {
    if (docId) return NextResponse.json({ mark: await openMarkFor(docId) });
    return NextResponse.json(await listDeletions());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not read the list." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireOfficeLeadOrAdmin();
  if (denied) return denied;
  let body: { docId?: unknown; reason?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const docId = String(body.docId ?? "").trim();
  const reason = cleanReason(body.reason);
  if (!docId) return NextResponse.json({ error: "docId is required." }, { status: 400 });
  if (!reason) return NextResponse.json({ error: "Say why this bill should be deleted." }, { status: 400 });

  const cfg = getPaveConfig();
  // A bill already in QuickBooks cannot be deleted here, so there is nothing
  // for an admin to do with the mark. Say so now, not after the admin tries.
  const qbo = await readQboState(cfg, { docId });
  if (qbo.unknown) {
    return NextResponse.json({ error: "Could not read this bill from JobTread. Try again." }, { status: 502 });
  }
  if (qbo.qboId) {
    return NextResponse.json(
      {
        error:
          "This bill is already in QuickBooks, so it can't be deleted in the app. Ask the bookkeeper to delete it in QuickBooks; JobTread then voids it on its own.",
        qboLocked: true,
      },
      { status: 409 },
    );
  }

  try {
    const detail = await getBillDetail(cfg, docId);
    const actor = await resolveActor();
    const mark = await markForDeletion({
      docId,
      reason,
      by: actor.email,
      summary: summaryOf(snapshotFromDetail(detail, docId)),
    });
    return NextResponse.json({ mark });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not mark the bill." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const denied = await requireOfficeLeadOrAdmin();
  if (denied) return denied;
  let body: { id?: unknown; action?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0 || body.action !== "cancel") {
    return NextResponse.json({ error: "id and action \"cancel\" are required." }, { status: 400 });
  }
  const actor = await resolveActor();
  const mark = await cancelMark(id, actor.email);
  if (!mark) return NextResponse.json({ error: "That mark is no longer open." }, { status: 409 });
  return NextResponse.json({ mark });
}
