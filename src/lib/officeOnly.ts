/**
 * OFFICE OR ADMIN, BY ROLE — the second lock on the money-moving bill routes.
 *
 * Middleware already gates these routes by VIEW ("recode", src/lib/views.ts).
 * A view can be granted to one person by a per-user override, which is right
 * for coding a bill but not for voiding one, moving it to another job or
 * vendor, drafting an invoice or applying a deposit. Those also require the
 * ROLE, read from the session, so an override alone never reaches them.
 *
 *   const denied = await requireOfficeOrAdmin();
 *   if (denied) return denied;
 */
import { NextResponse } from "next/server";

import { auth } from "@/auth";

/** The signed-in person's role ("admin", "office", "lead", "field"), or "". */
export async function sessionRole(): Promise<string> {
  const session = await auth();
  return ((session?.user as { role?: string } | undefined)?.role ?? "").trim();
}

export async function requireOfficeOrAdmin(): Promise<NextResponse | null> {
  const session = await auth();
  const role = ((session?.user as { role?: string } | undefined)?.role ?? "").trim();
  if (role === "admin" || role === "office") return null;
  return NextResponse.json({ ok: false, error: "Only office or admin can do this." }, { status: 403 });
}

/**
 * ADMIN, BY ROLE. Deleting or voiding a bill (owner, 2026-12-01): office and
 * lead mark a bill for deletion instead (src/lib/billDeletionRules.ts).
 */
export async function requireAdmin(): Promise<NextResponse | null> {
  const session = await auth();
  const role = ((session?.user as { role?: string } | undefined)?.role ?? "").trim();
  if (role === "admin") return null;
  return NextResponse.json(
    { ok: false, error: "Only an admin can delete a bill. Mark it for deletion instead." },
    { status: 403 },
  );
}

/** Admin, office or lead, by role — who may mark a bill for deletion. */
export async function requireOfficeLeadOrAdmin(): Promise<NextResponse | null> {
  const session = await auth();
  const role = ((session?.user as { role?: string } | undefined)?.role ?? "").trim();
  if (role === "admin" || role === "office" || role === "lead") return null;
  return NextResponse.json({ ok: false, error: "Only office, lead or admin can do this." }, { status: 403 });
}
