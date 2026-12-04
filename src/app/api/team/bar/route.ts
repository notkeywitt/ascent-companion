import { NextRequest, NextResponse } from "next/server";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { auth, envAllowed } from "@/auth";
import { ROLES, type Role } from "@/lib/views";
import { cleanBarKeys } from "@/lib/workspaces";
import { ROLE_BARS_KEY, loadRoleBars } from "@/lib/roleBarService";

async function requireAdmin(): Promise<boolean> {
  const session = await auth();
  const email = (session?.user?.email ?? "").toLowerCase();
  return session?.user?.role === "admin" || envAllowed().includes(email);
}

const FORBIDDEN = NextResponse.json({ error: "Forbidden" }, { status: 403 });

// GET — every role's saved bottom bar. A role with no edit is absent.
export async function GET() {
  if (!(await requireAdmin())) return FORBIDDEN;
  return NextResponse.json({ roleBars: await loadRoleBars() });
}

// PATCH { role, bar } — replace one role's bottom bar (up to five menu keys).
// An empty list puts the role back on the shipped bar.
export async function PATCH(req: NextRequest) {
  if (!(await requireAdmin())) return FORBIDDEN;
  const body = await req.json().catch(() => ({}));
  const role = ROLES.includes(body.role) ? (body.role as Role) : null;
  if (!role) {
    return NextResponse.json({ error: `role must be one of ${ROLES.join(", ")}` }, { status: 400 });
  }
  const all = await loadRoleBars();
  const keys = cleanBarKeys(body.bar);
  if (keys.length) all[role] = keys;
  else delete all[role];

  const session = await auth();
  const set = { value: JSON.stringify(all), updatedAt: new Date().toISOString(), updatedBy: session?.user?.email ?? "" };
  await ensureDb();
  await db.insert(companyDetails).values({ key: ROLE_BARS_KEY, ...set }).onConflictDoUpdate({ target: companyDetails.key, set });
  return NextResponse.json({ roleBars: all });
}
