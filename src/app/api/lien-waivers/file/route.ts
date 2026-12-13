import { NextRequest, NextResponse } from "next/server";
import { fileDisposition } from "@/lib/companyDetailsRules";
import { readWaiverFile } from "@/lib/lienWaiverStore";

/**
 * A kept lien waiver file, inline. GET ?billId=&kind=conditional|unconditional
 * Gated by the "lien-waivers" view (office + admin). Never cached.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const billId = q.get("billId") ?? "";
  const kind = q.get("kind");
  if (!/^[A-Za-z0-9]{6,32}$/.test(billId) || (kind !== "conditional" && kind !== "unconditional"))
    return NextResponse.json({ error: "Send billId and kind." }, { status: 400 });
  const f = await readWaiverFile(billId, kind);
  if (!f) return NextResponse.json({ error: "No file kept for this waiver." }, { status: 404 });
  return new NextResponse(new Uint8Array(f.bytes), {
    headers: {
      "Content-Type": f.mime || "application/octet-stream",
      "Content-Disposition": fileDisposition(f.fileName || "Lien waiver", false),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
