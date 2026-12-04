/**
 * Server-only read of the per-role bottom-bar edits. One JSON row under key
 * "role_bars" in company_details ({ role: [menu keys] }), so no new table.
 * Same failure model as loadRoleMenus: anything unreadable gives the shipped bar.
 */
import { eq } from "drizzle-orm";
import { db, ensureDb } from "@/db";
import { companyDetails } from "@/db/schema";
import { cleanBarKeys } from "@/lib/workspaces";
import { ROLES, type Role } from "@/lib/views";

export const ROLE_BARS_KEY = "role_bars";
export type RoleBars = Partial<Record<Role, string[]>>;

/** Parse the stored JSON: known roles only, known keys only, empty lists dropped. */
export function cleanRoleBars(v: unknown): RoleBars {
  const out: RoleBars = {};
  if (!v || typeof v !== "object") return out;
  for (const r of ROLES) {
    const keys = cleanBarKeys((v as Record<string, unknown>)[r]);
    if (keys.length) out[r] = keys;
  }
  return out;
}

export async function loadRoleBars(): Promise<RoleBars> {
  try {
    await ensureDb();
    const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, ROLE_BARS_KEY));
    return row ? cleanRoleBars(JSON.parse(row.value)) : {};
  } catch {
    return {};
  }
}

/** One role's saved bar, or [] for the shipped one. */
export async function loadRoleBar(role: Role): Promise<string[]> {
  return (await loadRoleBars())[role] ?? [];
}
