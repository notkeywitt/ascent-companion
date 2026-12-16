import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { cleanSops, mergeSops, SEED_SOPS, type Sop } from "@/lib/sops";

/**
 * Company SOPs — one JSON row under key "sops" in company_details.
 * Companion DB only; nothing here touches JobTread. Gated by the "sops" view.
 *
 * The first load adds the starter SOPs (matched by id or title, so saved ones are never overwritten),
 * then records that in "sops_seeded" so a starter SOP you delete stays deleted.
 *
 * GET → { sops }
 * PUT { sops } → { sops }   (replaces the whole list)
 */
export const dynamic = "force-dynamic";

const SEEDED_KEY = "sops_seeded_2026_12";

async function read(): Promise<Sop[]> {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, "sops"));
  let saved: Sop[] = [];
  try {
    saved = row ? (cleanSops(JSON.parse(row.value)) ?? []) : [];
  } catch {
    return [];
  }
  const [done] = await db.select().from(companyDetails).where(eq(companyDetails.key, SEEDED_KEY));
  if (done) return saved;
  const merged = mergeSops(saved, SEED_SOPS);
  const stamp = { updatedAt: new Date().toISOString(), updatedBy: "starter SOPs" };
  await db.insert(companyDetails).values({ key: "sops", value: JSON.stringify(merged), ...stamp }).onConflictDoUpdate({ target: companyDetails.key, set: { value: JSON.stringify(merged), ...stamp } });
  await db.insert(companyDetails).values({ key: SEEDED_KEY, value: "1", ...stamp }).onConflictDoNothing();
  return merged;
}

export async function GET() {
  return NextResponse.json({ sops: await read() });
}

export async function PUT(req: NextRequest) {
  let body: { sops?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const list = cleanSops(body?.sops);
  if (!list) return NextResponse.json({ error: "sops must be a list" }, { status: 400 });
  const session = await auth();
  const set = { value: JSON.stringify(list), updatedAt: new Date().toISOString(), updatedBy: session?.user?.email ?? "" };
  await ensureDb();
  await db.insert(companyDetails).values({ key: "sops", ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
  return NextResponse.json({ sops: list });
}
