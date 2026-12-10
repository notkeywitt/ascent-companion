import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { prepareDraftUpdate, sendDraftUpdate } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { parseBillingYm } from "@/lib/billing";
import { openJournal } from "@/lib/financialJournal";

// "Update draft invoice" on Tracking Sheets: rebuild the month's DRAFT client
// invoice in place, so it keeps its number. See
// src/lib/jobtread/invoiceDraftUpdate.ts.
//
// POST /api/invoice-draft/update { jobId, ym: "2026-11" }
//   → { preview } — what the update would change. Writes nothing.
// POST … { jobId, ym, invoiceId, fingerprint, keep: [lineId…], confirm: true }
//   → { wrote: true, result } | { previewed: true, wrote: false, preview } | { error }
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  // Money-moving: office or admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: { jobId?: string; ym?: string; invoiceId?: string; fingerprint?: string; keep?: unknown; confirm?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const jobId = String(body.jobId ?? "").trim();
  const period = parseBillingYm(body.ym);
  if (!jobId || !period) {
    return NextResponse.json({ error: 'jobId and ym ("YYYY-MM") required' }, { status: 400 });
  }
  const keep = Array.isArray(body.keep) ? body.keep.map(String) : undefined;
  const invoiceId = body.invoiceId ? String(body.invoiceId) : undefined;
  const cfg = getPaveConfig();
  try {
    const { plan } = await prepareDraftUpdate(cfg, jobId, period.billingYear, period.billingMonthNum, { invoiceId, keep });
    // The lines themselves stay on the server; the page shows the summary.
    const { lineItems: _lines, ...preview } = plan;
    if (!body.confirm) return NextResponse.json({ preview, writes: writesEnabled() });

    if (!invoiceId || !body.fingerprint) {
      return NextResponse.json({ error: "invoiceId and fingerprint required to update" }, { status: 400 });
    }
    if (plan.fingerprint !== body.fingerprint) {
      return NextResponse.json(
        { error: "This invoice changed in JobTread since you opened this. Nothing was changed. Close and try again." },
        { status: 409 },
      );
    }
    if (!writesEnabled()) {
      return NextResponse.json({ previewed: true, wrote: false, preview });
    }
    // The line replace, each reference change and any put-back are journalled.
    const journal = await openJournal("/api/invoice-draft/update");
    const result = await sendDraftUpdate(cfg, jobId, plan, { journal });
    return NextResponse.json({ wrote: true, result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
