import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { hasGrant } from "@/lib/config";
import { parseBillingYm } from "@/lib/billing";
import { checkAndReport, checkJob, driftMarks, sweepDraftInvoices } from "@/lib/invoiceDrift";

// Draft invoices that no longer match their bills and labor
// (src/lib/invoiceDrift.ts). Reads JobTread, never writes it; files what it
// finds in the warnings inbox. Rides the "bill-manage" view with the rest of
// /api/invoice-draft (src/lib/views.ts).
//
// GET                              → { marks }: the open rows, by job, bill and time entry.
// POST { jobId, ym, invoiceId? }   → { drift, marks }: check that job's draft for that month now.
// POST { jobId }                   → { marks }: check every month that job has a draft or open rows.
// POST { sweep: true }             → { marks, note }: check every draft (at most every 10 minutes).
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const reader = async () => ((await auth())?.user?.email ?? "").toLowerCase() || undefined;

export async function GET() {
  try {
    return NextResponse.json({ marks: await driftMarks(await reader()) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let body: { jobId?: string; ym?: string; invoiceId?: string; sweep?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    if (body.sweep) {
      const note = await sweepDraftInvoices();
      return NextResponse.json({ note, marks: await driftMarks(await reader()) });
    }
    const jobId = String(body.jobId ?? "").trim();
    if (!jobId) return NextResponse.json({ error: "jobId required" }, { status: 400 });
    if (body.ym === undefined) {
      await checkJob(jobId);
      return NextResponse.json({ marks: await driftMarks(await reader()) });
    }
    const period = parseBillingYm(body.ym);
    if (!period) return NextResponse.json({ error: 'ym must be "YYYY-MM"' }, { status: 400 });
    const drift = await checkAndReport(jobId, body.ym, body.invoiceId ? String(body.invoiceId) : undefined);
    return NextResponse.json({ drift, marks: await driftMarks(await reader()) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
