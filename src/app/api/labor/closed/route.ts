import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { listMonthActionsOf, recordMonthAction } from "@/lib/monthActions";

/**
 * The Labor page's closed pay periods (companion DB only, no JobTread).
 * GET lists them; POST { ym, half, draftUrl } records one after Close period
 * approved the half month and drafted its time entries email.
 * Admin and office only, like the email route.
 */
export const dynamic = "force-dynamic";

async function officeEmail(): Promise<string | null> {
  const session = await auth();
  const role = session?.user?.role ?? "field";
  return role === "admin" || role === "office" ? (session?.user?.email ?? "") : null;
}

export async function GET() {
  if ((await officeEmail()) === null) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const rows = await listMonthActionsOf("labor-closed");
  return NextResponse.json({ closed: rows.map((r) => ({ ym: r.ym, half: r.scope, at: r.at, by: r.by, draftUrl: r.note })) });
}

export async function POST(req: NextRequest) {
  const by = await officeEmail();
  if (by === null) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { ym?: unknown; half?: unknown; draftUrl?: unknown };
  const ym = String(b.ym ?? "");
  if (!/^\d{4}-\d{2}$/.test(ym)) return NextResponse.json({ error: "ym must look like 2026-10." }, { status: 400 });
  await recordMonthAction("labor-closed", b.half === "b" ? "b" : "a", ym, by, String(b.draftUrl ?? ""));
  return NextResponse.json({ ok: true });
}
