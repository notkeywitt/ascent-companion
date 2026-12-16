import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { mergeSeedSops, SOP_SEEDS_BATCH_2 } from "@/lib/sopSeeds";
import { cleanSops, type Sop } from "@/lib/sops";

/**
 * Company SOPs — one JSON row under key "sops" in company_details.
 * Companion DB only; nothing here touches JobTread. Gated by the "sops" view.
 *
 * GET → { sops }   (first adds any starter SOPs not yet added: lib/sopSeeds.ts; the ids added are kept
 *                    under key "sops_seeded", so a starter SOP the office deletes stays deleted)
 * PUT { sops } → { sops }   (replaces the whole list)
 */
export const dynamic = "force-dynamic";

async function read(): Promise<Sop[]> {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, "sops"));
  if (!row) return [];
  try {
    return cleanSops(JSON.parse(row.value)) ?? [];
  } catch {
    return [];
  }
}

async function save(list: Sop[], email: string, key = "sops", value = JSON.stringify(list)) {
  const set = { value, updatedAt: new Date().toISOString(), updatedBy: email };
  await db.insert(companyDetails).values({ key, ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
}

/** Copy in the starter SOPs that have not been added yet. A failure here must not stop the list loading. */
async function withSeeds(list: Sop[]): Promise<Sop[]> {
  try {
    const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, "sops_seeded"));
    const done: string[] = row ? JSON.parse(row.value) : [];
    const { list: merged, added } = mergeSeedSops(list, SOP_SEEDS_BATCH_2, done);
    if (!added.length) return list;
    await save(merged, "starter SOPs");
    await save(merged, "starter SOPs", "sops_seeded", JSON.stringify([...done, ...added]));
    return merged;
  } catch {
    return list;
  }
}

export async function GET() {
  return NextResponse.json({ sops: await withSeeds(await read()) });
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
  await ensureDb();
  await save(list, session?.user?.email ?? "");
  return NextResponse.json({ sops: list });
}
