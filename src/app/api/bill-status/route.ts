import { NextRequest, NextResponse, after } from "next/server";
import {
  clearJobCostCaches,
  getBillJournalSnapshot,
  grantSoleContactAccess,
  isExpenseDoc,
  expenseAccountFor,
  setBillFields,
  setBillStatus,
  sunsetApprovalFields,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { journalBillWrite } from "@/lib/billJournal";
import { qboLock } from "@/lib/qboLock";

const ALLOWED = ["draft", "pending", "approved"] as const;
type Status = (typeof ALLOWED)[number];

// Set a bill's status. "approved" = Approve for payment / Record payment (pushes
// to QuickBooks). Gated by the writes flag.
// The detached Document Access grant (after()) needs the function alive a
// few seconds past the answer.
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: { docId?: string; status?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const docId = (body.docId ?? "").trim();
  let status = body.status as Status;
  if (!docId || !ALLOWED.includes(status)) {
    return NextResponse.json(
      { error: `docId and status (${ALLOWED.join("|")}) required` },
      { status: 400 },
    );
  }
  if (!writesEnabled()) {
    return NextResponse.json({ previewed: true, wrote: false, status });
  }
  const cfg = getPaveConfig();
  // Frozen once it is in QuickBooks — see src/lib/qboLock.ts.
  const locked = await qboLock(cfg, { docId });
  if (locked) return locked;
  try {
    // "Push as" decides what QuickBooks records, and leaving draft is what sends
    // the bill there. A bill can arrive here named Expense with "Push as" still
    // Bill — made that way elsewhere, or before the toggle wrote both — and the
    // bill page reads it as an Expense, so its toggle never re-saves it. Every
    // approval passes through here, so the two fields are made to agree here.
    if (status !== "draft") {
      const snap = await getBillJournalSnapshot(cfg, docId);
      // Sunset never goes to QuickBooks as an Expense (owner, 2026-11-18): a
      // draft still set up as one goes as a Bill, or a Credit when negative,
      // and is approved for payment (pending), not marked paid.
      const sunset = snap && snap.status === "draft" ? sunsetApprovalFields(snap) : null;
      if (snap && sunset) {
        await journalBillWrite({
          route: "/api/bill-status",
          action: "bill.fields.set",
          cfg,
          docId,
          field: "qboDocumentType",
          priorField: "qboDocumentType",
          attempted: sunset.qboDocumentType,
          // setBillFields throws if JobTread keeps Push as Expense, which
          // refuses the approval rather than send it as an Expense.
          run: async () => (await setBillFields(cfg, docId, sunset)).saved,
          after: (saved) => saved.qboDocumentType,
        });
        status = "pending";
      } else if (snap && isExpenseDoc(snap) && (snap.qboDocumentType !== "purchase" || snap.name !== "Expense")) {
        await journalBillWrite({
          route: "/api/bill-status",
          action: "bill.fields.set",
          cfg,
          docId,
          field: "qboDocumentType",
          priorField: "qboDocumentType",
          attempted: "purchase",
          // setBillFields throws if JobTread keeps Push as Bill, which refuses
          // the approval rather than push an already-paid Expense as a payable.
          run: async () =>
            (
              await setBillFields(
                cfg,
                docId,
                snap.qboDocumentType === "purchase"
                  ? { name: "Expense" }
                  : { name: "Expense", qboDocumentType: "purchase" },
                { expenseAccountId: expenseAccountFor({ id: snap.accountId, name: snap.accountName }) },
              )
            ).saved,
          after: (saved) => saved.qboDocumentType,
        });
      }
    }
    // "approved" is the moment a bill leaves this app for QuickBooks, so this
    // row is the journal's record of when a cost entered the books, and who
    // sent it.
    const saved = await journalBillWrite({
      route: "/api/bill-status",
      action: "bill.status.set",
      cfg,
      docId,
      field: "status",
      priorField: "status",
      attempted: status,
      run: () => setBillStatus(cfg, docId, status),
      after: (saved) => saved,
      // Leaving draft is what sends a bill to QuickBooks: journal whether it did.
      qboEffect: true,
    });
    // approved/pending bills count toward cost-to-complete; drafts don't — so any
    // status change moves the job's actuals.
    clearJobCostCaches();
    // Leaving draft is the moment the bill becomes the client's business, so
    // the job's one customer contact gets Document Access to it now, after
    // the answer is sent (OVERHAUL_PLAN Phase 6). A job with no contact or
    // several keeps the dialog. Aces are not mirrored, so nothing races.
    if (status !== "draft") after(() => grantSoleContactAccess(cfg, docId).then(() => undefined));
    return NextResponse.json({ wrote: true, status: saved });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}
