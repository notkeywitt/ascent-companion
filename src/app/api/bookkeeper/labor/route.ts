import { NextRequest, NextResponse } from "next/server";
import { getOrgTimeEntriesForMonth } from "@/lib/jobtread";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { monthParams } from "@/lib/billing";
import { sessionRole } from "@/lib/officeOnly";
import { canSeePayRates, entryForRole } from "@/lib/payRates";

/**
 * GET ?year=&month= — every job's time entries in the month, for the Bookkeeper
 * page. The same org-wide read as Tracking Sheets' labor list
 * (/api/trackingsheet/all-time), read-only, without the office's review flags.
 * Its own route so the bookkeeper role needs no Tracking Sheets access, whose
 * routes also save coding. Gated by the "bookkeeper" view.
 *
 * Dollars: admin and office, as everywhere, and the bookkeeper, who keeps the
 * books and payroll (owner, 2026-12-15). Granted HERE and not in
 * canSeePayRates, which also decides who may create time entries.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  const ym = monthParams(req.nextUrl.searchParams);
  if (!ym) return NextResponse.json({ error: "year and month must be a real month." }, { status: 400 });

  try {
    const [entries, role] = await Promise.all([
      getOrgTimeEntriesForMonth(getPaveConfig(), ym.year, ym.month),
      sessionRole(),
    ]);
    const dollars = canSeePayRates(role) || role === "bookkeeper";
    const timeEntries = entries
      .map((t) => (dollars ? t : entryForRole(t, role)))
      .map((t) => ({
        id: t.id,
        employee: t.employee,
        userId: t.userId,
        startedAt: t.startedAt,
        endedAt: t.endedAt,
        hours: t.hours,
        cost: t.cost,
        code: t.code,
        codeName: t.codeName,
        notes: t.notes,
        isApproved: t.isApproved,
        costItemId: t.costItemId,
        type: t.type,
        flagged: false,
        jobId: t.jobId,
        jobName: [t.customer, t.jobName].filter(Boolean).join(" — ") || "No job",
      }))
      .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));
    return NextResponse.json({ timeEntries });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
