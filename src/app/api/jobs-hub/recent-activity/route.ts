import { NextResponse } from "next/server";
import { unstable_cache } from "next/cache";
import { getRecentActivityByJob } from "@/lib/jobtread";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { holdsView } from "@/lib/apiAuth";
import { RECENT_DAYS, type RecentActivity } from "@/lib/recentActivity";

// Two org-wide walks (the last 30 days of time and bill lines).
export const maxDuration = 60;

const cached = unstable_cache(
  () => getRecentActivityByJob(getPaveConfig(), RECENT_DAYS),
  ["jobs-hub-recent-activity-v1"],
  { revalidate: 300, tags: ["jt-bills"] },
);

/**
 * Read-only: each job's hours and bill dollars over the last 30 days, for the
 * island heat map. Under the Jobs page's own gate, which every role holds, so
 * the dollars are cut here: a caller without Tracking Sheets (`recode`) gets
 * hours only, with `money: false`.
 */
export async function GET() {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  try {
    const money = await holdsView("recode");
    const r = await cached();
    const body: RecentActivity = {
      ...r,
      days: RECENT_DAYS,
      money,
      jobs: r.jobs.map((j) => (money ? j : { ...j, spend: 0 })),
    };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
