import { NextRequest } from "next/server";
import { GET as invoicingMonth } from "@/app/api/invoicing-summary/route";

/**
 * GET ?ym=YYYY-MM[&refresh=1] — the Bookkeeper page's month: the same read as
 * the Invoicing page (each job's links, invoices and their status), with no
 * month meaning the month Invoicing opens on.
 *
 * Its own route so the bookkeeper role reaches the read and nothing else:
 * /api/invoicing-summary also takes the office's edits (POST), and this route
 * has no POST. Gated by the "bookkeeper" view.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 240;

export async function GET(req: NextRequest) {
  return invoicingMonth(req);
}
