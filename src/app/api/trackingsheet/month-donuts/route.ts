import { NextRequest, NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { getMonthCostByJob } from "@/lib/monthCostByJob";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { monthParams } from "@/lib/billing";

// Two org-wide walks (the month's bill lines and time entries).
export const maxDuration = 60;

const cached = unstable_cache(
  (year: number, month: number) => getMonthCostByJob(getPaveConfig(), year, month),
  ["trackingsheet-month-donuts-v2"], // v2: rows carry `drafts`
  { revalidate: 300, tags: ["jt-bills"] },
);

/**
 * Read-only: every job's cost by cost code for one billing month — the ring
 * cards on Tracking Sheets with no job selected. Gated by the `recode` view's
 * `/api/trackingsheet` prefix.
 */
export async function GET(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  const p = req.nextUrl.searchParams;
  const ym = monthParams(p);
  if (!ym) return NextResponse.json({ error: "year and month must be a real month." }, { status: 400 });
  const { year, month } = ym;
  try {
    return NextResponse.json({ jobs: await cached(year, month) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}
