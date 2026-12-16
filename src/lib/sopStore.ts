import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { cleanSops, type Sop } from "@/lib/sops";

/** The saved SOP list, read straight from company_details (the page's own load has already added the starter SOPs). */
export async function loadSops(): Promise<Sop[]> {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, "sops"));
  try {
    return row ? (cleanSops(JSON.parse(row.value)) ?? []) : [];
  } catch {
    return [];
  }
}

/** Change fields on one saved SOP. Reads the list again first, so an edit saved a moment ago is not undone. False if the SOP is gone. */
export async function patchSop(id: string, patch: Partial<Sop>, email: string): Promise<boolean> {
  const fresh = await loadSops();
  if (!fresh.some((s) => s.id === id)) return false;
  const set = { value: JSON.stringify(fresh.map((s) => (s.id === id ? { ...s, ...patch } : s))), updatedAt: new Date().toISOString(), updatedBy: email };
  await db.insert(companyDetails).values({ key: "sops", ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
  return true;
}

/** Drive Docs are the office's and admins' to sync. Null when allowed; otherwise the answer to send back. */
export async function requireDocEditor(): Promise<{ email: string } | NextResponse> {
  const session = await auth();
  const role = session?.user?.role;
  if (role !== "admin" && role !== "office") {
    return NextResponse.json({ error: "Only the office and admins can sync Google Docs." }, { status: 403 });
  }
  return { email: session?.user?.email ?? "" };
}
