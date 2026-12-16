import { NextRequest, NextResponse } from "next/server";

import { callAppsScript } from "@/lib/appsScript";
import { interpretSync } from "@/lib/sopDoc";
import { loadSops, patchSop, requireDocEditor } from "@/lib/sopStore";
import { sopDocPayload } from "@/lib/sops";

/**
 * Push one SOP to its Google Doc in Drive ("0) Operations" → "SOPs").
 * Gated by the "sops" view (its `/api/sops` path covers this one too), and
 * office or admin only. Touches Google Drive through Apps Script and the
 * companion DB; nothing here reaches JobTread.
 *
 * POST { id, force? } → { ok: true, googleDocId, googleDocUrl, googleDocSyncedAt, created }
 *                     | { ok: false, conflict: true, docUrl }  (the Doc was edited in Drive since the last sync; nothing was overwritten)
 *                     | { ok: false, notice }                  (the SOP stays saved; only the Doc is behind)
 *
 * Reads the SOP as SAVED, so what lands in Drive is what the office sees in the app.
 * `force: true` overwrites the Doc even after a Drive edit.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const who = await requireDocEditor();
  if (who instanceof NextResponse) return who;
  let id = "";
  let force = false;
  try {
    const body = await req.json();
    id = typeof body?.id === "string" ? body.id : "";
    force = body?.force === true;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const sop = (await loadSops()).find((s) => s.id === id);
  if (!sop) return NextResponse.json({ error: "That SOP was not found." }, { status: 404 });

  const r = await callAppsScript(
    {
      action: "syncSopDoc",
      sop: sopDocPayload(sop),
      googleDocId: sop.googleDocId ?? "",
      expectedModifiedTime: sop.googleDocSyncedAt ?? "",
      forceOverwrite: force,
    },
    // A write: never resent. Creating a Doc and filling it can take a while.
    { timeoutMs: 55_000, retry: false },
  );
  const out = interpretSync(r as Parameters<typeof interpretSync>[0]);
  if (out.kind === "conflict") return NextResponse.json({ ok: false, conflict: true, docUrl: out.docUrl });
  if (out.kind === "failed") {
    console.error("[sops/sync]", sop.id, out.why);
    return NextResponse.json({
      ok: false,
      notice: `Saved, but the Google Doc for "${sop.title}" could not be updated: ${out.why} Your edits are safe in the app. Try Sync all to Drive again later.`,
    });
  }
  await patchSop(id, { googleDocId: out.docId, googleDocUrl: out.docUrl, googleDocSyncedAt: out.driveModifiedTime || undefined }, who.email);
  return NextResponse.json({ ok: true, googleDocId: out.docId, googleDocUrl: out.docUrl, googleDocSyncedAt: out.driveModifiedTime, created: out.created });
}
