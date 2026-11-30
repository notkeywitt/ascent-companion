import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { cleanChoices, type Choices } from "@/lib/pageTemplates";

/**
 * Admin → Page Map → Templates: which layout each page should use. One JSON
 * row under key "page_templates" in company_details. Companion DB only.
 * Gated by the "admin" view (/api/admin prefix).
 *
 * GET → { choices }
 * PUT { choices } → { choices }   (replaces the whole map)
 */
export const dynamic = "force-dynamic";
const KEY = "page_templates";

export async function GET() {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, KEY));
  let choices: Choices = {};
  try {
    choices = (row && cleanChoices(JSON.parse(row.value))) || {};
  } catch {}
  return NextResponse.json({ choices });
}

export async function PUT(req: NextRequest) {
  let body: { choices?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const choices = cleanChoices(body?.choices);
  if (!choices) return NextResponse.json({ error: "choices must be an object" }, { status: 400 });
  const session = await auth();
  const set = { value: JSON.stringify(choices), updatedAt: new Date().toISOString(), updatedBy: session?.user?.email ?? "" };
  await ensureDb();
  await db.insert(companyDetails).values({ key: KEY, ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
  return NextResponse.json({ choices });
}
