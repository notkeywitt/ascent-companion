import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { cleanReport } from "@/lib/incidentRules";
import { addIncident } from "@/lib/incidents";

/**
 * File an incident report from the phone. Companion DB only; nothing here
 * touches JobTread. Gated by the "incident-report" view (every role).
 *
 * POST { report } → { ok, id }   "reported by" is the signed-in person.
 * Photos follow, one per request: /api/incidents/photos.
 * Reading reports is the injury log's (/api/injury-log, office + admin).
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { report, error } = cleanReport(await req.json().catch(() => null));
  if (!report) return NextResponse.json({ error: error ?? "Bad report." }, { status: 400 });
  const user = (await auth())?.user;
  const email = user?.email ?? "";
  const id = await addIncident(report, { email, name: user?.name?.trim() || email });
  return NextResponse.json({ ok: true, id });
}
