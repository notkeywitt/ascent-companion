import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { docProblem, downloadName, fileDisposition } from "@/lib/companyDetailsRules";
import { cardTypeLabel } from "@/lib/safetyCardRules";
import { getCard, getCardScan, setCardScan } from "@/lib/safetyCards";

/**
 * A first aid / CPR card's photo or scan, kept in the companion database.
 * Gated by the "safety-cards" view (it rides /api/safety-cards). Never cached.
 *
 * GET ?id=                  → the scan, inline (&download=1 saves it)
 * POST multipart (id, file) → { ok }   PDF or photo, 4 MB at most
 * DELETE ?id=               → { ok }
 */
export const dynamic = "force-dynamic";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const id = Number(q.get("id"));
  const [card, scan] = await Promise.all([getCard(id), getCardScan(id)]);
  if (!card || !scan) return fail("No scan.", 404);
  const name = downloadName(`${card.employeeName} ${cardTypeLabel(card.cardType)} card`, scan.name, scan.mime);
  return new NextResponse(new Uint8Array(scan.bytes), {
    headers: {
      "Content-Type": scan.mime,
      "Content-Disposition": fileDisposition(name, q.get("download") === "1"),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail("Send the file as a form upload.");
  }
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || !(await getCard(id))) return fail("No such card.", 404);
  const file = form.get("file");
  if (!(file instanceof File)) return fail("Choose a file.");
  const problem = docProblem(file);
  if (problem) return fail(problem);
  const bytes = new Uint8Array(await file.arrayBuffer());
  await setCardScan(id, { bytes, mime: file.type, name: file.name.slice(0, 200) }, (await auth())?.user?.email ?? "");
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || !(await getCard(id))) return fail("No such card.", 404);
  await setCardScan(id, null, (await auth())?.user?.email ?? "");
  return NextResponse.json({ ok: true });
}
