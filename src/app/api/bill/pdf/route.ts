import { NextRequest, NextResponse } from "next/server";
import { billPdfName, isBillPdfUrl } from "@/lib/billPdfUrl";
import { contentDisposition } from "@/lib/pdfFileName";

/**
 * A bill's PDF under its stored file name — read-only.
 *
 * JobTread's file link carries no name, so saving it to a phone's Files app
 * kept the long token. This fetches the same file (from JobTread's own file
 * host only) and returns it with the real name. `download=1` saves it;
 * otherwise it opens in the browser. Gated with the rest of /api/bill.
 *
 * GET /api/bill/pdf?url=<JobTread file link>&name=<stored file name>[&download=1]
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BYTES = 30 * 1024 * 1024;

export async function GET(req: NextRequest) {
  const url = String(req.nextUrl.searchParams.get("url") ?? "").trim();
  if (!isBillPdfUrl(url)) {
    return NextResponse.json({ error: "Pass a JobTread file link." }, { status: 400 });
  }
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    return NextResponse.json({ error: "Could not reach the file." }, { status: 502 });
  }
  if (!res.ok || !isBillPdfUrl(res.url || url)) {
    return NextResponse.json({ error: "Could not open the file." }, { status: 502 });
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) {
    return NextResponse.json({ error: "This file is too large to open here." }, { status: 413 });
  }
  const name = billPdfName(req.nextUrl.searchParams.get("name"), url);
  return new NextResponse(bytes, {
    headers: {
      "content-type": res.headers.get("content-type") || "application/pdf",
      "content-disposition": contentDisposition(name, req.nextUrl.searchParams.get("download") === "1"),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
