import { NextRequest, NextResponse } from "next/server";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { readSunsetInvoicesPushing } from "@/lib/jobtread";

// GET /api/sunset-statements/invoice-push?month=YYYY-MM
// The month's Sunset invoices still set to push to QuickBooks. Read-only: the
// page turns each one off through /api/bill-fields before Approve all runs.
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ ok: false, error: "month must be YYYY-MM" }, { status: 400 });
  }
  if (!hasGrant()) return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  try {
    const invoices = await readSunsetInvoicesPushing(getPaveConfig(), month);
    return NextResponse.json({ ok: true, invoices });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
