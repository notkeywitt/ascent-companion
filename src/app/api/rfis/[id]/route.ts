import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { rfis } from "@/db/schema";

const RFI_STATUSES = ["open", "answered", "closed"];

// PATCH /api/rfis/:id — update status / answer / assignee / dueDate / question.
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rfiId = Number(id);
  if (!Number.isInteger(rfiId)) {
    return NextResponse.json({ error: "Bad id" }, { status: 400 });
  }
  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const patch: Record<string, string> = { updatedAt: new Date().toISOString() };
  for (const field of [
    "status",
    "answer",
    "assignee",
    "dueDate",
    "dateSent",
    "dateAnswered",
    "question",
    "subject",
  ]) {
    if (typeof body[field] === "string") patch[field] = body[field];
  }
  if (patch.status !== undefined && !RFI_STATUSES.includes(patch.status)) {
    return NextResponse.json({ error: `status must be one of ${RFI_STATUSES.join(", ")}` }, { status: 400 });
  }
  for (const f of ["dueDate", "dateSent", "dateAnswered"]) {
    if (patch[f] !== undefined && patch[f] !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(patch[f])) {
      return NextResponse.json({ error: `${f} must be YYYY-MM-DD (or empty)` }, { status: 400 });
    }
  }
  await ensureDb();
  const [row] = await db.update(rfis).set(patch).where(eq(rfis.id, rfiId)).returning();
  if (!row) return NextResponse.json({ error: "RFI not found" }, { status: 404 });
  return NextResponse.json({ rfi: row });
}
