import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { cleanSops, type Sop } from "@/lib/sops";

/**
 * Company SOPs — one JSON row under key "sops" in company_details.
 * Companion DB only; nothing here touches JobTread. Gated by the "sops" view.
 *
 * GET → { sops }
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
