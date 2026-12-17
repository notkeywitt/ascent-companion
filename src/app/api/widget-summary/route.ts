import { NextRequest, NextResponse } from "next/server";

import { authorizeBearer } from "@/lib/agentToken";
import { callAppsScript } from "@/lib/appsScript";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { DIGEST_GLOBAL } from "@/lib/digest/settings";
import { DEFAULT_SETTINGS as REVIEW_SETTINGS } from "@/lib/invoiceReview/settings";
import { getAllDraftBills } from "@/lib/jobtread";
import { editedInDrive } from "@/lib/sopDoc";
import { isStale } from "@/lib/sops";
import { loadSops } from "@/lib/sopStore";
import { settledValue, shapeWidgetSummary } from "@/lib/widgetSummary";

/**
 * GET /api/widget-summary → the iPhone Home Screen widget's counts.
 *
 * READ-ONLY, counts only (see lib/widgetSummary): no bill, vendor, job or
 * amount leaves the app. Nothing here writes to JobTread, so COMPANION_WRITES_ENABLED
 * does not apply and no delete call is made.
 *
 * AUTH. A bearer token, WIDGET_TOKEN, and nothing else: Scriptable on the phone
 * cannot hold a Google sign-in. The path is public in src/lib/views.ts for that
 * reason, so this check is its only gate; unset = 503, wrong = 401. No role or
 * view is widened for anyone. A source that fails or runs out of time gives
 * null for its count, never a wrong 0.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const TIMEOUT_MS = 8_000;

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS))]);
}

type Items = { ok?: boolean; items?: { expId?: string }[]; error?: string };

async function missingFromJobTread(): Promise<number> {
  const [held, never] = await Promise.all([
    callAppsScript<Items>({ action: "listNeedsProject" }),
    callAppsScript<Items>({ action: "listUncaptured" }),
  ]);
  for (const r of [held, never]) if (r.error || !r.data?.ok) throw new Error("not available");
  return new Set([...(held.data?.items ?? []), ...(never.data?.items ?? [])].map((b) => b.expId ?? "")).size;
}

async function sopCounts(): Promise<{ review: number; edited: number | null }> {
  const sops = await loadSops();
  const review = sops.filter((s) => isStale(s)).length;
  const withDoc = sops.filter((s) => s.googleDocId);
  if (!withDoc.length) return { review, edited: 0 };
  const r = await callAppsScript<{ ok?: boolean; docs?: Record<string, { driveModifiedTime: string; trashed: boolean; missing: boolean }> }>(
    { action: "checkSopDocsStatus", ids: withDoc.map((s) => s.googleDocId) },
    { timeoutMs: 6_000 },
  );
  const docs = r.data?.docs;
  if (r.error || !r.data?.ok || !docs) return { review, edited: null };
  const edited = withDoc.filter((s) => {
    const d = docs[s.googleDocId!];
    return d && !d.trashed && !d.missing && editedInDrive(s.googleDocSyncedAt, d.driveModifiedTime);
  }).length;
  return { review, edited };
}

export async function GET(req: NextRequest) {
  const denied = authorizeBearer(req, "WIDGET_TOKEN");
  if (denied) return denied;

  const jt = hasGrant();
  const [drafts, pending, missing, sops] = await Promise.allSettled([
    withTimeout(jt ? getAllDraftBills(getPaveConfig(), "draft").then((b) => b.length) : Promise.reject(new Error("no grant"))),
    withTimeout(jt ? getAllDraftBills(getPaveConfig(), "pending").then((b) => b.length) : Promise.reject(new Error("no grant"))),
    withTimeout(missingFromJobTread()),
    withTimeout(sopCounts()),
  ]);
  const s = settledValue(sops);
  const summary = shapeWidgetSummary(
    {
      billsToReview: settledValue(drafts),
      billsToApprove: settledValue(pending),
      billsMissingFromJobTread: settledValue(missing),
      sopsToReview: s?.review,
      sopsEditedInDrive: s?.edited,
    },
    new Date(),
    DIGEST_GLOBAL.billingCutoffDay,
    REVIEW_SETTINGS.schedule.sendDay,
  );
  return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
}
