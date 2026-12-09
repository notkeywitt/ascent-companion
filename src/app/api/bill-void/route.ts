import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/officeOnly";
import { clearJobCostCaches, getBillJournalSnapshot } from "@/lib/jobtread";
import { callAppsScript } from "@/lib/appsScript";
import { getPaveConfig, writesEnabled } from "@/lib/config";
import { journalBillWrite } from "@/lib/billJournal";
import { qboLock } from "@/lib/qboLock";

// VOID a bill — admin only (owner, 2026-12-01). Apps Script action "voidBill"
// does the three steps in a safe order: void in JobTread (payments off, status
// denied, verified), then retire the bill's sheet row, then quarantine its PDF.
//
// A DRAFT is refused here: voiding a draft walks it through "pending", and
// JobTread pushes it to QuickBooks in that instant. A draft is deleted instead
// (/api/delete-bill), which pushes nothing. The app's Delete buttons all go
// there; this route is left for a submitted bill that is not in QuickBooks.
//
// POST /api/bill-void { docId } →
//   { ok, expId, paymentsRemoved, removedRow, removedLines, trashed } | { error }
export const maxDuration = 120;

type VoidResult = { ok?: boolean; error?: string };

export async function POST(req: NextRequest) {
  // Admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: { docId?: string } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const docId = String(body.docId ?? "").trim();
  if (!docId) return NextResponse.json({ error: "docId is required." }, { status: 400 });
  if (!writesEnabled()) {
    return NextResponse.json({ previewed: true, wrote: false, error: "Writes are OFF. The bill was not voided." });
  }

  const cfg = getPaveConfig();
  // A bill already in QuickBooks is voided there, by hand — see src/lib/qboLock.ts.
  // billOnly: a client invoice, or a bill already void, is refused.
  const locked = await qboLock(cfg, { docId, billOnly: true });
  if (locked) return locked;
  const current = await getBillJournalSnapshot(cfg, docId);
  if (!current) return NextResponse.json({ error: "Could not read this bill from JobTread. Try again." }, { status: 502 });
  if (current.status === "draft") {
    return NextResponse.json(
      { error: "This bill is a draft. Delete it instead: voiding a draft sends it to QuickBooks." },
      { status: 409 },
    );
  }

  try {
    // Journalled as a status change: denied is the void. A void is a write, so
    // the call is never retried.
    const data = await journalBillWrite({
      route: "/api/bill-void",
      action: "bill.void",
      cfg,
      docId,
      field: "status",
      priorField: "status",
      attempted: "denied",
      run: async () => {
        const res = await callAppsScript<VoidResult>(
          { action: "voidBill", docId, confirm: true },
          { timeoutMs: 110_000 },
        );
        if (res.error) throw new Error(res.error);
        if (!res.data?.ok) throw new Error(res.data?.error ?? "The void did not complete.");
        return res.data;
      },
      after: () => "denied",
      qboEffect: true,
    });
    clearJobCostCaches();
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
