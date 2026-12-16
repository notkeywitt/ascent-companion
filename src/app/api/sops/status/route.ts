import { NextResponse } from "next/server";

import { callAppsScript } from "@/lib/appsScript";
import { editedInDrive } from "@/lib/sopDoc";
import { loadSops, requireDocEditor } from "@/lib/sopStore";

/**
 * Which SOP Google Docs were edited in Drive since the app last pushed or pulled them.
 * Read-only; office or admin only; gated by the "sops" view (`/api/sops` covers this path).
 *
 * GET → { edited: sopId[], missing: sopId[] }   (missing = the Doc was trashed or deleted)
 * A failed check answers { edited: [], missing: [], unavailable: true } so the page just shows no marks.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  const who = await requireDocEditor();
  if (who instanceof NextResponse) return who;
  const withDoc = (await loadSops()).filter((s) => s.googleDocId);
  if (!withDoc.length) return NextResponse.json({ edited: [], missing: [] });

  const r = await callAppsScript<{ ok?: boolean; docs?: Record<string, { driveModifiedTime: string; trashed: boolean; missing: boolean }> }>(
    { action: "checkSopDocsStatus", ids: withDoc.map((s) => s.googleDocId) },
    { timeoutMs: 25_000 },
  );
  const docs = r.data?.docs;
  if (r.error || !r.data?.ok || !docs) return NextResponse.json({ edited: [], missing: [], unavailable: true });
  const edited: string[] = [];
  const missing: string[] = [];
  for (const s of withDoc) {
    const d = docs[s.googleDocId!];
    if (!d) continue;
    if (d.trashed || d.missing) missing.push(s.id);
    else if (editedInDrive(s.googleDocSyncedAt, d.driveModifiedTime)) edited.push(s.id);
  }
  return NextResponse.json({ edited, missing });
}
