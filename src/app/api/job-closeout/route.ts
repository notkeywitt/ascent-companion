import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { jobCloseouts, jobCloseoutSettings } from "@/db/schema";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { applyCloseoutOp, asCloseoutOp, asCloseoutState, emptyCloseout } from "@/lib/jobCloseout";
import { cleanFormUrl, finalWaivers } from "@/lib/lienWaivers";
import { readWaiverRows } from "@/lib/lienWaiverStore";

/**
 * Closeout — a job's closeout checklist (src/lib/jobCloseout.ts), the Jobs
 * page's Closeout tab.
 *
 *   GET ?jobId=                   → { state, waivers, letterUrl }
 *       waivers: { vendors, missing: vendor names } from the job's lien
 *       waivers (read-only JobTread bills), or null when the read failed.
 *   POST { jobId, jobName, op }   → { state }  one item changed
 *   POST { letterUrl }            → { ok }     the warranty letter's link ("" clears)
 *
 * Writes the companion DB only. Gated by the "closeout" view (office, admin, lead).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ID = /^[A-Za-z0-9]{6,32}$/;
const LETTER = "warranty-letter";
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function readState(jobId: string) {
  const [row] = await db.select().from(jobCloseouts).where(eq(jobCloseouts.jobId, jobId)).limit(1);
  return { row, state: row ? asCloseoutState(JSON.parse(row.value)) : emptyCloseout() };
}

export async function GET(req: NextRequest) {
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim() ?? "";
  if (!ID.test(jobId)) return fail("Pick a job.");
  await ensureDb();
  const [{ state }, letter, waivers] = await Promise.all([
    readState(jobId),
    db.select().from(jobCloseoutSettings).where(eq(jobCloseoutSettings.key, LETTER)).limit(1),
    hasGrant()
      ? readWaiverRows(getPaveConfig(), { jobId }).then(finalWaivers, () => null)
      : Promise.resolve(null),
  ]);
  return NextResponse.json({ state, waivers, letterUrl: letter[0]?.value ?? "" });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Body must be JSON.");
  }
  const by = (await auth())?.user?.email ?? "";
  const at = new Date().toISOString();
  await ensureDb();

  if ("letterUrl" in body) {
    const url = cleanFormUrl(body.letterUrl);
    if (url === null) return fail("Paste a link that starts with https://");
    await db
      .insert(jobCloseoutSettings)
      .values({ key: LETTER, value: url, updatedBy: by, updatedAt: at })
      .onConflictDoUpdate({ target: jobCloseoutSettings.key, set: { value: url, updatedBy: by, updatedAt: at } });
    return NextResponse.json({ ok: true });
  }

  const jobId = String(body.jobId ?? "").trim();
  const op = asCloseoutOp(body.op);
  if (!ID.test(jobId) || !op) return fail("Send jobId and op.");
  const jobName = String(body.jobName ?? "").trim().slice(0, 200);
  // Read, apply the one op, write guarded on `updated_at` (as /api/punch-list does).
  for (let attempt = 0; attempt < 5; attempt++) {
    const { row: cur, state: before } = await readState(jobId);
    const state = { ...applyCloseoutOp(before, op, by, at), jobName: jobName || before.jobName };
    const row = { jobId, value: JSON.stringify(state), updatedAt: at, updatedBy: by };
    const saved = cur
      ? await db
          .update(jobCloseouts)
          .set(row)
          .where(and(eq(jobCloseouts.jobId, jobId), eq(jobCloseouts.updatedAt, cur.updatedAt)))
          .returning()
      : await db.insert(jobCloseouts).values(row).onConflictDoNothing().returning();
    if (saved.length) return NextResponse.json({ state });
  }
  return fail("Someone else is saving this checklist. Try again.", 409);
}
