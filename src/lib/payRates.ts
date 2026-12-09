import type { CostCodeTimeContributor, UserRef } from "@/lib/jobtread";

/**
 * Pay RATES are office information. Every role picks a pay type by name, but
 * only admin and office may see the dollars behind it. The rate is removed on
 * the server, before the roster leaves it, so a field phone never holds it —
 * hiding it in the UI alone would still ship every employee's rate in the
 * page payload.
 */
export function canSeePayRates(role: string | undefined | null): boolean {
  return role === "admin" || role === "office";
}

/** The roster as `role` may see it: pay-type names always, rates only for office/admin.
 *  Returns new objects — the input is a shared cache entry and must not be mutated. */
export function rosterForRole(users: UserRef[], role: string | undefined | null): UserRef[] {
  if (canSeePayRates(role)) return users;
  return users.map((u) => (u.types ? { ...u, types: u.types.map((t) => ({ name: t.name })) } : u));
}

/**
 * One time entry's dollars as `role` may see them. An entry's cost divided by
 * its hours IS the person's rate, so below office the cost reads 0 and the
 * rate is dropped. Returns a new object; the input may be a cache entry.
 */
export function entryForRole<T extends { cost?: number | null }>(t: T, role: string | undefined | null): T {
  if (canSeePayRates(role)) return t;
  const { hourlyRate: _rate, ...rest } = t as T & { hourlyRate?: unknown };
  return { ...rest, cost: 0 } as T;
}

/**
 * A job's labor contributors as `role` may see them. Below office: one row per
 * cost code, hours and cost summed, no employee — the per-code labor the rings
 * and the drill-down total need, without one person's cost (and so rate).
 */
export function laborByCodeForRole(
  time: CostCodeTimeContributor[],
  role: string | undefined | null,
): CostCodeTimeContributor[] {
  if (canSeePayRates(role)) return time;
  const byCode = new Map<string, CostCodeTimeContributor>();
  for (const t of time) {
    const r = byCode.get(t.code);
    if (!r) {
      byCode.set(t.code, { ...t, id: `labor:${t.code}`, employee: "Labor", notes: "" });
      continue;
    }
    r.hours += t.hours;
    r.cost += t.cost;
    r.isApproved &&= t.isApproved;
    if (String(t.startedAt ?? "") > String(r.startedAt ?? "")) r.startedAt = t.startedAt;
  }
  return [...byCode.values()];
}
