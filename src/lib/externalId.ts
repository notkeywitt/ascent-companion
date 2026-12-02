/**
 * A JobTread externalId (a vendor bill's number) holds at most 32 characters.
 *
 * An externalId with a suffix ("-CR", "-B", "-BB", "-2") keeps the whole
 * suffix and cuts the base to make room. Appscript `_jtExternalIdWithSuffix`
 * (JobTread.js) is the same rule, so both repos build the same number
 * (QBO_MONEY_AUDIT 2.8). Pure.
 */
export const EXTERNAL_ID_MAX = 32;

export function externalIdWithSuffix(base: string, suffix: string): string {
  return `${String(base ?? "").trim().slice(0, Math.max(0, EXTERNAL_ID_MAX - suffix.length))}${suffix}`;
}
