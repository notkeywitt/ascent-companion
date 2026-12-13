import { NextRequest, NextResponse } from "next/server";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { prepareInvoiceConnect, sendInvoiceConnect } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { parseBillingYm, ymOf } from "@/lib/billing";
import { openJournal } from "@/lib/financialJournal";

// "Connect bills and labor" (owner, 2026-12-13): link the month's open bills
// and time to the client invoice that already carries their lines — a clone
// made in JobTread has the lines but none of the links. Adds references only.
// See src/lib/jobtread/invoiceConnect.ts.
//
// POST /api/invoice-draft/connect { jobId, ym: "2026-11", invoiceId? }
//   → { plans, writes } — what each of the month's invoices would connect. Writes nothing.
// POST … { jobId, ym, invoiceId, fingerprint, confirm: true }
//   → { wrote: true, result } | { previewed: true, wrote: false } | { error }
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  // Money-moving: office or admin by ROLE, not a per-user view grant (src/lib/officeOnly.ts).
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: { jobId?: string; ym?: string; invoiceId?: string; fingerprint?: string; confirm?: boolean };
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
  const invoiceId = body.invoiceId ? String(body.invoiceId) : undefined;
  const cfg = getPaveConfig();
  try {
    const plans = await prepareInvoiceConnect(cfg, jobId, period.billingYear, period.billingMonthNum, invoiceId);
    if (!body.confirm) return NextResponse.json({ plans, writes: writesEnabled() });

    const plan = plans[0];
    if (!invoiceId || !plan || !body.fingerprint) {
      return NextResponse.json({ error: "invoiceId and fingerprint required to connect" }, { status: 400 });
    }
    if (plan.fingerprint !== body.fingerprint) {
      return NextResponse.json(
        { error: "This invoice changed in JobTread since you opened this. Nothing was changed. Close and try again." },
        { status: 409 },
      );
    }
    if (!writesEnabled()) {
      return NextResponse.json({ previewed: true, wrote: false });
    }
    const journal = await openJournal("/api/invoice-draft/connect");
    const result = await sendInvoiceConnect(cfg, jobId, ymOf(period), plan, { journal });
    return NextResponse.json({ wrote: true, result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
