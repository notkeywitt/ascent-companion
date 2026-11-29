/** Company SOPs — a title and a body each. Stored as JSON under the "sops" key of company_details. */
export interface Sop {
  id: string;
  title: string;
  body: string;
}

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return input.map((x: Record<string, unknown>, i) => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
  }));
}

/** A to Z by title. */
export const sortSops = (list: Sop[]): Sop[] => [...list].sort((a, b) => a.title.localeCompare(b.title));
