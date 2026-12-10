/**
 * What /api/tools forwards to Apps Script. The Tools page sends exactly these
 * keys, so only these go on (a field account cannot reach any other cell).
 */
export const TOOL_FIELD_KEYS = ["name", "type", "condition", "toolGroup", "serial", "accessories", "location"] as const;

/** Known keys of a `fields` object, as length-capped strings. Anything else is dropped. */
export function pickToolFields(raw: unknown): Record<string, string> {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of TOOL_FIELD_KEYS) {
    if (src[k] === undefined || src[k] === null) continue;
    out[k] = String(src[k]).slice(0, 500);
  }
  return out;
}

/** Re-keying a tool (a new QR sticker) changes its id everywhere: office and admin only. */
export function mayRenameTool(role: string | undefined | null): boolean {
  return role === "admin" || role === "office";
}
