import { NextRequest, NextResponse } from "next/server";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { readSunsetMonthInvoices } from "@/lib/jobtread";

// POST /api/sunset-statements/month-invoices  { docIds: string[] }
// The Sunset invoices a month's statements print (ids from the reconcile), with
// their Bill/Expense and QuickBooks settings. Read-only: the page fixes settings
// through /api/bill-fields and approves through /api/bill-status.
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let body: { docIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const docIds = Array.isArray(body.docIds) ? body.docIds.map(String).filter(Boolean).slice(0, 1000) : [];
  try {
    const invoices = await readSunsetMonthInvoices(getPaveConfig(), docIds);
    return NextResponse.json({ ok: true, invoices });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
