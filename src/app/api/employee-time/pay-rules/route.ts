import { NextRequest, NextResponse } from "next/server";

import { resolveTimeIdentity } from "@/lib/actingAs";
import { listClockPayTypeRules, listCostCodeDefaults } from "@/lib/payTypeRules";

/**
 * The pay-type rules for whoever this time page is about — the signed-in
 * person, or (admin, office) the person in `?actingAs`: their own rules, then
 * the Labor Rates Map's (lib/payTypeRules listClockPayTypeRules). Read-only, so
 * every role may ask for their own; the editor is /api/labor-rates/rules.
 *
 *   GET ?actingAs= → { ok, rules, codeDefaults }
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const who = await resolveTimeIdentity((req.nextUrl.searchParams.get("actingAs") ?? "").trim());
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  const [rules, codeDefaults] = await Promise.all([
    listClockPayTypeRules(who.identity.jtUserId),
    listCostCodeDefaults(who.identity.jtUserId),
  ]);
  return NextResponse.json({ ok: true, rules, codeDefaults });
}
