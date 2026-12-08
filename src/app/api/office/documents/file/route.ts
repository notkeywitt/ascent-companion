import { NextRequest, NextResponse } from "next/server";

import { getDocument } from "@/lib/companyDetails";
import { downloadName, fileDisposition } from "@/lib/companyDetailsRules";

/** GET ?id= → one company document, inline; add &download=1 to save it under its card name. Gated by the "office" view. Never cached. */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id)) return NextResponse.json({ error: "Bad document id." }, { status: 400 });
  const found = await getDocument(id);
  if (!found) return NextResponse.json({ error: "No such document." }, { status: 404 });
  const name = downloadName(found.doc.name, found.doc.fileName, found.doc.mime);
  return new NextResponse(new Uint8Array(found.bytes), {
    headers: {
      "Content-Type": found.doc.mime,
      "Content-Disposition": fileDisposition(name, req.nextUrl.searchParams.get("download") === "1"),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
