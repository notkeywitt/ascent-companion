import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { holdsView } from "@/lib/apiAuth";
import { docProblem } from "@/lib/companyDetailsRules";
import { addIncidentPhoto, getIncident } from "@/lib/incidents";

/**
 * Add a photo to an incident report. Rides the "incident-report" view.
 * The person who filed the report may add photos for a day after; the injury
 * log's readers (office + admin) any time.
 *
 * POST multipart (incidentId, file) → { ok, id }   photo or PDF, 4 MB at most
 */
export const dynamic = "force-dynamic";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const DAY_MS = 86_400_000;

export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Send the photo as a form upload.");
  }
  const incident = await getIncident(Number(form.get("incidentId")));
  if (!incident) return fail("No such report.", 404);
  const email = (await auth())?.user?.email ?? "";
  const ownRecent = !!email && incident.reportedBy === email && Date.now() - Date.parse(incident.reportedAt) < DAY_MS;
  if (!ownRecent && !(await holdsView("injury-log"))) return fail("Forbidden", 403);
  const file = form.get("file");
  if (!(file instanceof File)) return fail("Choose a photo.");
  const problem = docProblem(file);
  if (problem) return fail(problem);
  const id = await addIncidentPhoto(
    incident.id,
    { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, name: file.name.slice(0, 200) },
    email,
  );
  return NextResponse.json({ ok: true, id });
}
