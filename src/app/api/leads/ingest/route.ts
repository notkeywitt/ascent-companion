import { NextRequest, NextResponse } from "next/server";

import { vercelOidcToken } from "@/lib/googleChatPost";
import { ingestWebLeads } from "@/lib/leadIngest";

/**
 * POST /api/leads/ingest — file every website form submission as a lead.
 *
 * The Leads page calls this on every visit and on Refresh. The capture itself,
 * and why it is safe to run that often, is in src/lib/leadIngest.ts; the
 * scheduled run (/api/digest/run) calls the same capture twice a day.
 */

/** Two Apps Script calls (scan, then tag) plus the Chat posts, so the route
 *  needs a budget that holds them all. */
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let body: { days?: number; limit?: number } = {};
  try {
    body = await req.json();
  } catch {
    /* no body is fine — the defaults are the normal case */
  }

  const result = await ingestWebLeads({
    days: body.days,
    limit: body.limit,
    oidcToken: vercelOidcToken(req.headers),
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
