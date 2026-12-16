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
  /** Library shelf. Left out on an SOP saved before categories existed: it reads as "Operations". */
  category?: string;
  /** Who it applies to. Left out (or empty) means every role. */
  roles?: SopRole[];
  /** An app page this SOP is about, like "/vendors". Shown as a button that opens it. */
  relatedPage?: string;
}

export type SopRole = "admin" | "office" | "lead" | "field";
export const SOP_ROLES: SopRole[] = ["admin", "office", "lead", "field"];
export const SOP_ROLE_LABEL: Record<SopRole, string> = { admin: "Admin", office: "Office", lead: "Lead", field: "Field" };

export const SOP_CATEGORIES = [
  "Sales & Leads",
  "Pre-Construction",
  "Production — Admin",
  "Production — Crew",
  "Post-Production & Warranty",
  "Client Care",
  "HR & Safety",
  "Bookkeeping & Close",
  "Operations",
] as const;
export const DEFAULT_CATEGORY = "Operations";

/** App pages an SOP can point at, for the "Opens in the app" picker. */
export const SOP_PAGES: { path: string; label: string }[] = [
  { path: "/invoicing-summary", label: "Invoicing" },
  { path: "/jobs-hub", label: "Jobs" },
  { path: "/vendors", label: "Vendors" },
  { path: "/employees", label: "Employees" },
  { path: "/labor", label: "Labor" },
  { path: "/tools", label: "Tools" },
  { path: "/leads", label: "Leads" },
  { path: "/email", label: "Email" },
  { path: "/onboarding", label: "Onboarding" },
];

const DAY = 864e5;
/** True when the SOP has a review date older than a year, or none at all. */
export const isStale = (s: Sop, now = Date.now()): boolean => {
  const t = Date.parse(s.reviewed);
  return Number.isNaN(t) || now - t > 365 * DAY;
};

/** An older section kept its steps as one block of text. One step per line; drop a typed "1." / "2)" / "-" lead. */
const fromText = (t: string): string[] => t.split("\n").map((l) => l.replace(/^\s*(?:(?:\d+[.)]|[-*•])\s*)+/, "").trim()).filter(Boolean);

/** The optional library fields. Only the ones that are set are kept, so an older SOP saves exactly as before. */
function cleanTags(x: Record<string, unknown>, s: (v: unknown, max: number) => string): Pick<Sop, "category" | "roles" | "relatedPage"> {
  const category = s(x?.category, 60);
  const roles = Array.isArray(x?.roles) ? SOP_ROLES.filter((r) => (x.roles as unknown[]).includes(r)) : [];
  const page = s(x?.relatedPage, 120);
  return {
    ...(category ? { category } : {}),
    ...(roles.length ? { roles } : {}),
    ...(/^\/(?!\/)[\w\-/?=&#.]*$/.test(page) ? { relatedPage: page } : {}),
  };
}

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  // A step saved as plain text (the first numbered-steps version) has no warning.
  const cleanStep = (v: unknown): SopStep =>
    typeof v === "string"
      ? { text: s(v, 2000), warning: "" }
      : { text: s((v as SopStep)?.text, 2000), warning: s((v as SopStep)?.warning, 500) };
  return input.map((x: Record<string, unknown>, i): Sop => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
    before: s(x?.before, 2000),
    owner: s(x?.owner, 120),
    reviewed: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.reviewed, 10)) ? s(x?.reviewed, 10) : "",
    ...cleanTags(x, s),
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

/** The shelf an SOP sits on. */
export const sopCategory = (s: Pick<Sop, "category">): string => s.category || DEFAULT_CATEGORY;
/** Roles an SOP is tagged for; empty means everyone. */
export const sopRoles = (s: Pick<Sop, "roles">): SopRole[] => s.roles ?? [];
/** True when the SOP applies to this role (an SOP with no tags applies to all). */
export const appliesTo = (s: Pick<Sop, "roles">, role: SopRole | "all"): boolean =>
  role === "all" || sopRoles(s).length === 0 || sopRoles(s).includes(role);

/** Everything searchable in an SOP, lower-cased: title, intro, before-you-start, section titles, steps and warnings. */
export const sopText = (s: Sop): string =>
  [s.title, s.body, s.before, s.owner, ...s.sections.flatMap((x) => [x.title, ...x.steps.flatMap((st) => [st.text, st.warning])])]
    .join("\n")
    .toLowerCase();

/** The list grouped by category: the standard shelves first in their usual order, then any other. Empty shelves are left out. */
export function groupSops(list: Sop[]): { category: string; sops: Sop[] }[] {
  const by = new Map<string, Sop[]>();
  for (const s of sortSops(list)) by.set(sopCategory(s), [...(by.get(sopCategory(s)) ?? []), s]);
  const known: string[] = [...SOP_CATEGORIES];
  const order = [...known.filter((c) => by.has(c)), ...[...by.keys()].filter((c) => !known.includes(c)).sort()];
  return order.map((category) => ({ category, sops: by.get(category)! }));
}

/** Old names that still show up in pasted SOPs, and what we call them now. */
const LEGACY_TERMS: [RegExp, string][] = [
  [/\bSmart\s*Contractor\b/gi, "JobTread"],
  [/\bTSheets\b/gi, "Time Clock / Labor"],
  [/\bCCB\b/g, "WA Contractor Registration"],
];
export const modernizeTerms = (t: string): string => LEGACY_TERMS.reduce((acc, [re, to]) => acc.replace(re, to), t);

/** Paste from a web page or Basecamp may be HTML: turn it into plain lines. */
export function htmlToText(raw: string): string {
  if (!/<\/?[a-z][\s\S]*>/i.test(raw)) return raw;
  return raw
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|li|tr|ul|ol)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n");
}

export type SopDraft = Omit<Sop, "id">;

/**
 * A plain read of pasted text, no AI: the first line is the title; a short line
 * ending in ":" (or in capitals) starts a section; every other line is a step,
 * and a line starting "Warning" / "Note" / "Careful" becomes the warning on the next step.
 */
export function parsePastedSop(raw: string): SopDraft {
  const lines = modernizeTerms(htmlToText(raw))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const title = (lines.shift() ?? "").replace(/^#+\s*/, "").slice(0, 120) || "Imported SOP";
  const sections: SopSection[] = [];
  let warning = "";
  for (const line of lines) {
    const head = line.replace(/^#+\s*/, "");
    const isHead = (/^#+\s/.test(line) || /:$/.test(line) || (head === head.toUpperCase() && /[A-Z]{3}/.test(head))) && head.length <= 80;
    if (isHead) {
      sections.push({ id: `x-${sections.length}`, title: head.replace(/:$/, ""), steps: [] });
      continue;
    }
    const warn = /^(warning|watch out|careful|note|important)\s*[:\-–]\s*(.+)$/i.exec(fromText(line)[0] ?? "");
    if (warn) {
      warning = warn[2];
      continue;
    }
    if (!sections.length) sections.push({ id: "x-0", title: "Steps", steps: [] });
    const [text] = fromText(line);
    if (text) sections[sections.length - 1].steps.push({ text, warning });
    warning = "";
  }
  return { title, body: "", before: "", owner: "", reviewed: "", sections: sections.filter((x) => x.steps.length) };
}

/** Turn what Claude sent back into a draft the editor can show: cleaned, with old names updated. */
export function draftFromAi(raw: unknown): SopDraft | null {
  const [clean] = cleanSops([raw]) ?? [];
  if (!clean) return null;
  const fix = (t: string) => modernizeTerms(t);
  const { id: _id, ...rest } = clean;
  return {
    ...rest,
    title: fix(rest.title),
    body: fix(rest.body),
    before: fix(rest.before),
    reviewed: "",
    sections: rest.sections.map((x) => ({ ...x, title: fix(x.title), steps: x.steps.map((st) => ({ text: fix(st.text), warning: fix(st.warning) })) })),
  };
}
