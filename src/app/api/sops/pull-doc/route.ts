import { NextRequest, NextResponse } from "next/server";

import { callAppsScript } from "@/lib/appsScript";
import { docFreeText, mergePulled, parseSopDoc, type DocBlock } from "@/lib/sopDoc";
import { formatSopWithAi } from "@/lib/sopAiFormat";
import { loadSops, requireDocEditor } from "@/lib/sopStore";
import { parsePastedSop } from "@/lib/sops";

/**
 * Read an SOP's Google Doc back so edits made in Drive can be reviewed in the app.
 * Saves nothing: the page opens the result in the editor and the office taps Save.
 * Office or admin only; gated by the "sops" view (`/api/sops` covers this path).
 *
 * POST { id } → { draft, googleDocSyncedAt, ai: boolean, docUrl }
 *
 * The Doc is read by its standard layout first. If it was rewritten as free text
 * (words but no steps), the same AI reader as Import SOP tidies it instead.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const who = await requireDocEditor();
  if (who instanceof NextResponse) return who;
  let id = "";
  try {
    const body = await req.json();
    id = typeof body?.id === "string" ? body.id : "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const sop = (await loadSops()).find((s) => s.id === id);
  if (!sop?.googleDocId) return NextResponse.json({ error: "This SOP has no Google Doc yet." }, { status: 404 });

  const r = await callAppsScript<{ ok?: boolean; error?: string; title?: string; blocks?: DocBlock[]; driveModifiedTime?: string; docUrl?: string }>({
    action: "readSopDoc",
    googleDocId: sop.googleDocId,
  });
  const d = r.data;
  if (r.error || !d?.ok || !Array.isArray(d.blocks)) {
    return NextResponse.json({ error: `Could not read the Google Doc: ${r.error ?? d?.error ?? "no answer from Drive"}` }, { status: 502 });
  }

  const parsed = parseSopDoc(d.title ?? sop.title, d.blocks);
  let draft = mergePulled(sop, parsed);
  let ai = false;
  const free = docFreeText(d.blocks);
  if (!parsed.structured && free) {
    // Words but no steps: the Doc was rewritten as prose.
    const aiDraft = await formatSopWithAi(free);
    const read = aiDraft ?? parsePastedSop(`${draft.title}\n${free}`);
    ai = !!aiDraft;
    draft = { ...draft, body: read.body || draft.body, before: read.before || draft.before, sections: read.sections, category: draft.category ?? read.category };
  }
  return NextResponse.json({ draft, googleDocSyncedAt: d.driveModifiedTime ?? "", ai, docUrl: d.docUrl ?? sop.googleDocUrl ?? "" });
}
