import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { auth } from "@/auth";
import { db, ensureDb } from "@/db";
import { featureRequests } from "@/db/schema";

const TITLE_MAX = 200;
const DETAIL_MAX = 5000;

// GET /api/feature-requests — all requests, newest first.
export async function GET() {
  await ensureDb();
  const rows = await db.select().from(featureRequests).orderBy(desc(featureRequests.id));
  return NextResponse.json({ requests: rows });
}

// POST /api/feature-requests — { title, detail? }. The requester is the session.
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (typeof body?.title !== "string" || (body.detail != null && typeof body.detail !== "string")) {
    return NextResponse.json({ error: "title and detail must be text" }, { status: 400 });
  }
  const title = body.title.trim();
  const detail = ((body.detail as string | undefined) ?? "").trim();
  if (!title) return NextResponse.json({ error: "title is required" }, { status: 400 });
  if (title.length > TITLE_MAX || detail.length > DETAIL_MAX) {
    return NextResponse.json({ error: `title max ${TITLE_MAX} characters, detail max ${DETAIL_MAX}` }, { status: 400 });
  }
  // Never from the body: an agent reads these requests, so the name is the signed-in person's.
  const user = (await auth())?.user;
  const requester = user?.name || user?.email || "";
  await ensureDb();
  const now = new Date().toISOString();
  const [row] = await db
    .insert(featureRequests)
    .values({
      title,
      detail,
      requester,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return NextResponse.json({ request: row }, { status: 201 });
}
