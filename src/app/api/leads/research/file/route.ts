import { NextRequest, NextResponse } from "next/server";

import { readFile } from "@/lib/leadResearch";

/**
 * GET ?id=… — one staged research file, inline, so the review page can show a
 * photo or open a PDF before it goes to JobTread. Gated by the "leads" view.
 * The agent chose the content type, so only images and PDFs show inline; the
 * rest download as opaque bytes, and the sandbox CSP stops any script.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const got = await readFile(req.nextUrl.searchParams.get("id") ?? "");
  if (!got) return NextResponse.json({ error: "Not staged, or not all of it arrived." }, { status: 404 });
  const mime = got.file.mime.toLowerCase();
  const inline = /^image\/(png|jpe?g|gif|webp|avif|heic)$/.test(mime) || mime === "application/pdf";
  return new NextResponse(new Uint8Array(got.bytes), {
    status: 200,
    headers: {
      "content-type": inline ? mime : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(got.file.name)}"`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox",
      "cache-control": "private, max-age=300",
    },
  });
}
