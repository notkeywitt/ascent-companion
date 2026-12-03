import { NextRequest, NextResponse } from "next/server";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { readSunsetMonthInvoices } from "@/lib/jobtread";

// GET /api/sunset-statements/month-invoices?month=YYYY-MM
// The month's Sunset invoices with their Bill/Expense and QuickBooks settings.
// Read-only: the page fixes settings through /api/bill-fields and approves
// through /api/bill-status.
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ ok: false, error: "month must be YYYY-MM" }, { status: 400 });
  }
  if (!hasGrant()) return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  try {
    const invoices = await readSunsetMonthInvoices(getPaveConfig(), month);
    return NextResponse.json({ ok: true, invoices });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
