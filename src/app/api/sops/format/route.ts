import { NextRequest, NextResponse } from "next/server";

import { formatSopWithAi } from "@/lib/sopAiFormat";
import { htmlToText, parsePastedSop } from "@/lib/sops";

/**
 * "Format with AI" for the SOP import helper. Takes pasted text or HTML and
 * returns a structured SOP draft for the editor — it saves nothing and never
 * touches JobTread. Without an API key (or if Claude fails) it falls back to
 * the plain read in parsePastedSop. Gated by the "sops" view like /api/sops.
 *
 * POST { text, plain? } →  (plain: true skips Claude)
 * → { draft, ai: boolean }
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  let body: { text?: unknown; plain?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const text = typeof body?.text === "string" ? htmlToText(body.text).trim().slice(0, 60_000) : "";
  if (!text) return NextResponse.json({ error: "Paste the SOP text first." }, { status: 400 });

  const plain = () => NextResponse.json({ draft: parsePastedSop(text), ai: false });
  if (body.plain === true) return plain();
  const draft = await formatSopWithAi(text);
  return draft ? NextResponse.json({ draft, ai: true }) : plain();
}
