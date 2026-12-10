/** Company SOPs — a title, an intro and named sections, each a list of steps. Stored as JSON under the "sops" key of company_details. */
export interface SopStep {
  text: string;
  /** Shown in a highlighted box above the step. Say what goes wrong if it is skipped. Empty for most steps. */
  warning: string;
}
export interface SopSection {
  id: string;
  title: string;
  /** One action per step. Numbers are not stored: they come from the order, so adding or removing a step renumbers. */
  steps: SopStep[];
}
export interface Sop {
  id: string;
  title: string;
  /** The text above the sections. An SOP saved before sections existed has only this. */
  body: string;
  /** "Before you start": who does it, what starts it, the tools, what to have on hand. */
  before: string;
  /** The person or role who keeps this SOP right. */
  owner: string;
  /** Last day someone checked it against the real process, YYYY-MM-DD. Empty if never. */
  reviewed: string;
  sections: SopSection[];
}

const DAY = 864e5;
/** True when the SOP has a review date older than a year, or none at all. */
export const isStale = (s: Sop, now = Date.now()): boolean => {
  const t = Date.parse(s.reviewed);
  return Number.isNaN(t) || now - t > 365 * DAY;
};

/** An older section kept its steps as one block of text. One step per line; drop a typed "1." / "2)" / "-" lead. */
const fromText = (t: string): string[] => t.split("\n").map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean);

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  // A step saved as plain text (the first numbered-steps version) has no warning.
  const cleanStep = (v: unknown): SopStep =>
    typeof v === "string"
      ? { text: s(v, 2000), warning: "" }
      : { text: s((v as SopStep)?.text, 2000), warning: s((v as SopStep)?.warning, 500) };
  return input.map((x: Record<string, unknown>, i) => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
    before: s(x?.before, 2000),
    owner: s(x?.owner, 120),
    reviewed: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.reviewed, 10)) ? s(x?.reviewed, 10) : "",
    sections: (Array.isArray(x?.sections) ? x.sections.slice(0, 30) : []).map(
      (y: Record<string, unknown>, j: number) => ({
        id: s(y?.id, 40) || `s-${i}-${j}`,
        title: s(y?.title, 120) || "Untitled section",
        steps: (Array.isArray(y?.steps) ? y.steps.map(cleanStep) : fromText(s(y?.body, 20000)).map((text) => ({ text, warning: "" })))
          .filter((st) => st.text || st.warning)
          .slice(0, 100),
      }),
    ),
  }));
}

/** A to Z by title. */
export const sortSops = (list: Sop[]): Sop[] => [...list].sort((a, b) => a.title.localeCompare(b.title));
