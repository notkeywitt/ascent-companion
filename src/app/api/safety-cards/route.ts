import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { cleanCard } from "@/lib/safetyCardRules";
import { addCard, deleteCard, getCard, listCards, updateCard } from "@/lib/safetyCards";

/**
 * First aid / CPR cards. Companion DB only; nothing here touches JobTread.
 * Gated by the "safety-cards" view: office + admin.
 *
 * GET              → { cards } (no scan bytes)
 * POST { card }    → { ok, id }
 * PUT { id, … }    → { ok }
 * DELETE ?id=      → { ok }
 *
 * The card's photo or scan: /api/safety-cards/scan.
 */
export const dynamic = "force-dynamic";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const who = async () => (await auth())?.user?.email ?? "";

export async function GET() {
  return NextResponse.json({ cards: await listCards() });
}

export async function POST(req: NextRequest) {
  const { card, error } = cleanCard(await req.json().catch(() => null));
  if (!card) return fail(error ?? "Bad card.");
  return NextResponse.json({ ok: true, id: await addCard(card, await who()) });
}

export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || !(await getCard(id))) return fail("No such card.", 404);
  const { card, error } = cleanCard(body);
  if (!card) return fail(error ?? "Bad card.");
  await updateCard(id, card, await who());
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || !(await getCard(id))) return fail("No such card.", 404);
  await deleteCard(id);
  return NextResponse.json({ ok: true });
}
