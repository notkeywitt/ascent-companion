import { NextRequest, NextResponse } from "next/server";

import { fileDisposition } from "@/lib/companyDetailsRules";
import { getIncidentPhoto } from "@/lib/incidents";

/** One incident photo, inline. Rides the "injury-log" view. Never cached. GET ?id= */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const photo = await getIncidentPhoto(Number(req.nextUrl.searchParams.get("id")));
  if (!photo) return NextResponse.json({ error: "No photo." }, { status: 404 });
  return new NextResponse(new Uint8Array(photo.bytes), {
    headers: {
      "Content-Type": photo.mime,
      "Content-Disposition": fileDisposition(photo.name || "photo", false),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
