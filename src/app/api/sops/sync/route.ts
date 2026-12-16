import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { callAppsScript } from "@/lib/appsScript";
import { cleanSops, sopDocPayload, type Sop } from "@/lib/sops";

/**
 * Keep one SOP's Google Doc in Drive ("0) Operations" → "SOPs") up to date.
 * Gated by the "sops" view (its `/api/sops` path covers this one too), and
 * office or admin only. Touches Google Drive through Apps Script and the
 * companion DB; nothing here reaches JobTread.
 *
 * POST { id } → { ok: true, googleDocId, googleDocUrl, created }
 *             | { ok: false, notice }   (the SOP stays saved; only the Doc is behind)
 *
 * Reads the SOP as SAVED, so what lands in Drive is what the office sees in the app.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function load(): Promise<Sop[]> {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, "sops"));
  try {
    return row ? (cleanSops(JSON.parse(row.value)) ?? []) : [];
  } catch {
    return [];
  }
}

export async function POST(req: NextRequest) {
  const session = await auth();
  const role = session?.user?.role;
  if (role !== "admin" && role !== "office") {
    return NextResponse.json({ error: "Only the office and admins can update Google Docs." }, { status: 403 });
  }
  let id = "";
  try {
    const body = await req.json();
    id = typeof body?.id === "string" ? body.id : "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const sop = (await load()).find((s) => s.id === id);
  if (!sop) return NextResponse.json({ error: "That SOP was not found." }, { status: 404 });

  const r = await callAppsScript<{ ok?: boolean; error?: string; docId?: string; docUrl?: string; created?: boolean }>(
    { action: "syncSopDoc", sop: sopDocPayload(sop), googleDocId: sop.googleDocId ?? "" },
    // A write: never resent. Creating a Doc and filling it can take a while.
    { timeoutMs: 55_000, retry: false },
  );
  const d = r.data;
  if (r.error || !d?.ok || !d.docId || !d.docUrl) {
    const why = r.error ?? d?.error ?? "Google Drive did not answer.";
    console.error("[sops/sync]", sop.id, why);
    return NextResponse.json({
      ok: false,
      notice: `Saved, but the Google Doc for "${sop.title}" could not be updated: ${why} Your edits are safe in the app. Try Sync all to Drive again later.`,
    });
  }

  // Put the Doc's id and link on that one SOP. Read the list again first, so an edit saved while Drive was busy is not undone.
  const fresh = await load();
  if (fresh.some((s) => s.id === id)) {
    const next = fresh.map((s) => (s.id === id ? { ...s, googleDocId: d.docId, googleDocUrl: d.docUrl } : s));
    const set = { value: JSON.stringify(next), updatedAt: new Date().toISOString(), updatedBy: session?.user?.email ?? "" };
    await db.insert(companyDetails).values({ key: "sops", ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
  }
  return NextResponse.json({ ok: true, googleDocId: d.docId, googleDocUrl: d.docUrl, created: !!d.created });
}
