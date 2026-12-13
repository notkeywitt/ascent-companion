import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { cleanOfficeEdit } from "@/lib/incidentRules";
import { getIncident, incidentYears, listIncidents, updateIncident } from "@/lib/incidents";

/**
 * The injury log: every incident report for a year. Companion DB only.
 * Gated by the "injury-log" view: office + admin.
 *
 * GET ?year=          → { incidents, years }
 * PATCH { id, … }     → { ok }   the office's fields: job title, treatment,
 *                                days away, light duty, passed out, death, recordable
 * Photos: /api/injury-log/photo?id=
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const asked = Number(req.nextUrl.searchParams.get("year"));
  const year = Number.isInteger(asked) && asked > 2000 ? asked : new Date().getFullYear();
  const [incidents, years] = await Promise.all([listIncidents(year), incidentYears()]);
  return NextResponse.json({ incidents, years });
}

export async function PATCH(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const id = Number(body?.id);
  const edit = cleanOfficeEdit(body);
  if (!edit || !Number.isInteger(id) || !(await getIncident(id)))
    return NextResponse.json({ error: "No such report." }, { status: 404 });
  await updateIncident(id, edit, (await auth())?.user?.email ?? "");
  return NextResponse.json({ ok: true });
}
