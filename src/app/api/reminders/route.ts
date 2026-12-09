import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { get, snooze } from "@/lib/findings";
import { loadReminders, nextCompanyMidnight, SOURCE } from "@/lib/reminders";

/**
 * The reader's reminders (lib/reminders): Home's reminder card and the
 * app-wide pop-up read it. On no view's `paths` on purpose: every role may
 * call it, and lib/reminders gates each reminder by its own view.
 *
 * GET  → { reminders }: the ones not on Later.
 * POST { id } → Later: hides that reminder for the reader until the next
 *        company midnight, on every device. Writes the companion database only.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  return NextResponse.json({ reminders: await loadReminders() });
}

export async function POST(req: NextRequest) {
  const email = ((await auth())?.user?.email ?? "").toLowerCase();
  if (!email) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const row = await get(Number(body.id));
  if (!row || row.source !== SOURCE || row.scope !== email) {
    return NextResponse.json({ error: "No such reminder" }, { status: 404 });
  }
  await snooze(row.id, nextCompanyMidnight(), email);
  return NextResponse.json({ ok: true });
}
