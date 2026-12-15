import { NextRequest } from "next/server";
import { GET as monthBills } from "@/app/api/trackingsheet/all-bills/route";

/**
 * GET ?year=&month=[&includeDrafts=1&includeInvoiced=1] — every vendor bill in
 * the month, all jobs: the same read-only list Tracking Sheets shows, for the
 * Bookkeeper page. Its own route so the bookkeeper role needs no Tracking
 * Sheets access, whose routes also save coding. GET only. Gated by the
 * "bookkeeper" view.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return monthBills(req);
}
