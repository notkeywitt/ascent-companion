/** Company SOPs — a title, an intro and named sections each. Stored as JSON under the "sops" key of company_details. */
export interface SopSection {
  id: string;
  title: string;
  body: string;
}
export interface Sop {
  id: string;
  title: string;
  /** The text above the sections. An SOP saved before sections existed has only this. */
  body: string;
  sections: SopSection[];
}

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return input.map((x: Record<string, unknown>, i) => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
    sections: (Array.isArray(x?.sections) ? x.sections.slice(0, 30) : []).map(
      (y: Record<string, unknown>, j: number) => ({
        id: s(y?.id, 40) || `s-${i}-${j}`,
        title: s(y?.title, 120) || "Untitled section",
        body: s(y?.body, 20000),
      }),
    ),
  }));
}

/** A to Z by title. */
export const sortSops = (list: Sop[]): Sop[] => [...list].sort((a, b) => a.title.localeCompare(b.title));
