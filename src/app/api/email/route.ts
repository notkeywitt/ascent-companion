import { NextRequest, NextResponse } from "next/server";
import { callAppsScript, callAppsScriptResponse } from "@/lib/appsScript";
import { appsScriptWriteEvent } from "@/lib/billJournal";
import { openJournal } from "@/lib/financialJournal";
import { writesEnabled } from "@/lib/config";
import { writesOffResponse } from "@/lib/writesOff";

// Proxy to the Apps Script web app's Assistant email actions — the back-end for
// the Gmail add-on's "Log Invoice" card, now driven from the assistant. Reuses
// the same web-app deployment + shared secret as /api/jt-sync (the doPost
// action router); the secret stays server-side in env vars.
//
// Env (shared with /api/jt-sync):
//   APPS_SCRIPT_SYNC_URL    — the Apps Script web-app /exec URL
//   APPS_SCRIPT_SYNC_SECRET — must equal Script Property SYNC_TRIGGER_SECRET
//
// POST /api/email { action, ... } forwards the body (secret injected) to Apps
// Script. Supported actions:
//   listProjects            → { ok, projects: [{label,id}] }
//   listEmails { query?, limit? } → { ok, emails: [...] }  (emails carry an
//                             attachments:[{index,name}] list of the PDFs)
//   logInvoice { messageId, projectId, paid? } → { ok, kind, message, ... }
//     OR (multi-invoice email) { messageId, assignments:[{index,projectId,paid?}] }
//       → { ok, kind, finalized, results:[{index,ok,message,...}], message }
//   markProcessed { messageId, projectId, undo?, wasTagged? } → { ok, kind, ... }
//     (bill entered in JT by hand: tag Processed + the job, drop from the list)
//   markNotRelevant { messageId, undo?, wasTagged? } → { ok, kind, ... }
//     (not an invoice: tag "Not an Invoice", drop from the list)
//
// logInvoice runs Claude inline in Apps Script (~15–45s), so allow a longer
// function timeout than the default (the effective ceiling still depends on the
// Vercel plan — 60s Hobby / up to 300s Pro).
export const maxDuration = 120;

const ALLOWED = new Set([
  "listProjects",
  "listEmails",
  "logInvoice",
  "markProcessed",
  "markNotRelevant",
]);

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  const action = String(body.action ?? "");
  if (!ALLOWED.has(action)) {
    return NextResponse.json({ error: `Unsupported action: ${action || "(none)"}` }, { status: 400 });
  }

  // logInvoice creates a JobTread bill: the preview's switch stops it here.
  // The others read mail or change only Gmail labels.
  if (action === "logInvoice" && !writesEnabled()) return writesOffResponse();

  // logInvoice runs Claude inline in Apps Script (~15-45s); stay just under this
  // route's maxDuration (120s). listProjects/listEmails retry automatically.
  if (action !== "logInvoice") return callAppsScriptResponse(body, { timeoutMs: 110_000 });

  // Journalled (QBO_MONEY_AUDIT 2.9): logging an invoice creates a JobTread bill.
  const journal = await openJournal("/api/email");
  const res = await callAppsScript<{
    ok?: boolean;
    kind?: string;
    expId?: string;
    results?: { index?: number; ok?: boolean; expId?: string; kind?: string; message?: string }[];
  }>(body, { timeoutMs: 110_000 });
  const messageId = String(body.messageId ?? "");
  const rows = Array.isArray(res.data?.results) ? res.data!.results! : [res.data ?? {}];
  await journal.record(
    rows
      .filter((r) => r.kind !== "already_processed" && r.kind !== "already_logged")
      .map((r) =>
        appsScriptWriteEvent({
          action: "bill.create",
          after: { expId: r.expId ?? "", kind: r.kind ?? "", source: "Log invoice from email" },
          result: { error: res.error, data: r },
          meta: { messageId, expId: r.expId ?? "", attachment: (r as { index?: number }).index },
        }),
      ),
  );
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res.data, { status: 200 });
}
