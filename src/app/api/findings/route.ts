import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { canSeeKind } from "@/lib/attentionKinds";
import { dismiss, get, isHidden, list, restore, snooze } from "@/lib/findings";
import { refreshSources } from "@/lib/findingSources";
import { nextCompanyMidnight } from "@/lib/reminders";
import { resolveAllowedViews } from "@/lib/views";
import { readDispositions } from "@/lib/invoiceReview/dispositions";
import { liftRuling, recordRuling } from "@/lib/invoiceReview/rulings";
import type { FindingDisposition, FindingKind } from "@/lib/invoiceReview/types";

/**
 * The warnings behind /attention. Gated by the `attention` view (lib/views.ts),
 * and each kind by its own view (lib/attentionKinds): office sees the kinds
 * whose pages it can open, admin sees every kind.
 *
 * GET  → { rows }. Every open finding the reader may see, each with `hidden`
 *        (snoozed by this reader, or dismissed) and, for invoice review, the
 *        Mac check's `verdict`. Pull sources are refreshed first.
 * POST { id, action: "snooze" | "dismiss" | "restore" } → { ok }.
 *        snooze = Later: hidden from this reader only, until the next company
 *        midnight, on every device. dismiss = "Not a problem": hidden from
 *        everyone. Writes the companion database only. Never JobTread.
 *
 * An invoice review finding keeps its dismissal in `invoice_review_rulings`,
 * so the review page and its accuracy figures agree with the inbox: dismiss
 * records a ruling on that one finding, restore lifts it.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DISMISS_REASON = "Marked not a problem in Needs attention";

/** The reader's email and which kinds they may see. */
async function reader() {
  const user = (await auth())?.user;
  const email = (user?.email ?? "").toLowerCase();
  const views = user ? resolveAllowedViews(user.role, user.viewsAllow, user.viewsDeny, user.roleBase) : new Set<string>();
  const admin = user?.role === "admin";
  return { email, sees: (source: string) => canSeeKind(source, (v) => views.has(v), admin) };
}

export async function GET() {
  const { email, sees } = await reader();
  await refreshSources();
  const rows = (await list({ reader: email, hidden: true })).filter((r) => sees(r.source));

  // The Mac check's verdicts join on (month, key): scope + key here.
  const months = [...new Set(rows.filter((r) => r.source === "invoice-review").map((r) => r.scope))];
  const verdicts = new Map<string, Map<string, FindingDisposition>>(
    await Promise.all(months.map(async (ym) => [ym, await readDispositions(ym)] as const)),
  );

  return NextResponse.json({
    rows: rows.map((r) => ({
      ...r,
      hidden: isHidden(r),
      verdict: r.source === "invoice-review" ? (verdicts.get(r.scope)?.get(r.key) ?? null) : null,
    })),
  });
}

export async function POST(req: NextRequest) {
  const { email, sees } = await reader();
  if (!email) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const row = await get(Number(body.id));
  // A per-user row belongs to its reader alone; a kind the reader may not see is not theirs to change.
  if (!row || (row.scope.includes("@") && row.scope !== email) || !sees(row.source)) {
    return NextResponse.json({ error: "No such finding" }, { status: 404 });
  }
  const review = row.source === "invoice-review";

  if (body.action === "snooze") {
    await snooze(row.id, nextCompanyMidnight(), email);
  } else if (body.action === "dismiss") {
    if (review) {
      await recordRuling({
        key: row.key,
        kind: row.kind as FindingKind,
        jobId: row.subject,
        scope: "finding",
        reason: DISMISS_REASON,
        by: email,
      });
    }
    await dismiss(row.id, email, DISMISS_REASON);
  } else if (body.action === "restore") {
    // Lifts a ruling on this one finding. A wider ruling (a whole job or
    // customer) is lifted on the review page; the next run dismisses again.
    if (review && row.dismissedBy) await liftRuling(row.key);
    await restore(row.id);
  } else {
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
