import { NextRequest, NextResponse } from "next/server";
import { getInvoicePno } from "@/lib/jobtread";
import { getPaveConfig, hasGrant } from "@/lib/config";

// GET ?ids=a,b — each client invoice checked against its job's P&O (the "P&O"
// job custom field): { results: { [invoiceId]: PnoResult } }. Read only. Backs
// the P&O mark on the Tracking Sheet and Invoicing pages.
export async function GET(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  const ids = [...new Set((req.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) return NextResponse.json({ error: "Pass ids" }, { status: 400 });
  if (ids.length > 60) return NextResponse.json({ error: "At most 60 invoices at a time" }, { status: 400 });
  try {
    return NextResponse.json({ results: await getInvoicePno(getPaveConfig(), ids) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
