import { NextResponse } from "next/server";

import { requireBotAdmin } from "@/lib/botAdmin";
import { recentQuestions } from "@/lib/chatMemory";

/**
 * The AscentBot page's question log: the newest questions asked in Google Chat
 * with the answer given. Read-only, companion DB only. Gated by the
 * `ascentbot` view (the /api/ascentbot prefix).
 */
export async function GET() {
  if (!(await requireBotAdmin()).ok) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return NextResponse.json({ questions: await recentQuestions(100) });
}
