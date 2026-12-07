/**
 * The Type picker on the Tools page: the types already in use, narrowed to the
 * chosen Tool group (the Saws group offers Circular Saw, Chop Saw, …). With no
 * group, or a group no tool uses yet, every type is offered. Client-safe, tested.
 */

const key = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

export function typesForGroup(tools: { type: string; toolGroup: string }[], group: string): string[] {
  const g = key(group);
  const inGroup = g ? tools.filter((t) => key(t.toolGroup) === g) : [];
  const pool = inGroup.some((t) => key(t.type)) ? inGroup : tools;
  const seen = new Map<string, string>(); // first spelling wins
  for (const t of pool) {
    const k = key(t.type);
    if (k && !seen.has(k)) seen.set(k, t.type.replace(/\s+/g, " ").trim());
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** Changing the group keeps the type only if the new group offers it. */
export function typeAfterGroupChange(tools: { type: string; toolGroup: string }[], group: string, type: string): string {
  if (!key(type)) return type;
  return typesForGroup(tools, group).some((t) => key(t) === key(type)) ? type : "";
}
