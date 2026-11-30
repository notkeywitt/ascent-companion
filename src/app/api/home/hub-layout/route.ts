import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { writeHubLayout } from "@/lib/homeLayoutStore";
import { cleanHubLayout } from "@/lib/hubLayout";

/**
 * POST /api/home/hub-layout { hub, layout } → { ok } — save the reader's own
 * card arrangement on one hub page (HubTemplate's Arrange cards). Companion DB
 * only. Each hub page reads it on the server, so there is no GET.
 *
 * Gated by the `home` view (src/lib/views.ts), like Home's own layout.
 */
export async function POST(req: NextRequest) {
  const email = (await auth())?.user?.email ?? "";
  if (!email) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { hub?: unknown; layout?: unknown } | null;
  const hub = typeof body?.hub === "string" && /^[a-z][a-z-]{0,30}$/.test(body.hub) ? body.hub : "";
  const layout = cleanHubLayout(body?.layout);
  if (!hub || !layout) return NextResponse.json({ error: "Bad layout." }, { status: 400 });
  try {
    await writeHubLayout(hub, email, layout);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not save." }, { status: 500 });
  }
}
