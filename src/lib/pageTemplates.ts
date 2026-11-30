/**
 * Page templates: which standard layout each page should use (Admin → Page
 * Map → Templates), and the batched rollout plan handed to Claude.
 * The layouts live in src/components/templates/index.tsx. The choices are one
 * JSON row under key "page_templates" in company_details.
 */

export const TEMPLATES = [
  { id: "list-detail", label: "List and detail", example: "/tools", component: "ListDetailTemplate" },
  { id: "queue", label: "Queue", example: "/invoicing-summary", component: "QueuePageTemplate" },
  { id: "summary", label: "Summary", example: "", component: "SummaryPageTemplate" },
  { id: "form", label: "Form", example: "", component: "FormPageTemplate" },
  { id: "hub", label: "Hub", example: "/invoicing", component: "HubTemplate" },
] as const;

export type TemplateId = (typeof TEMPLATES)[number]["id"];
/** "keep" = leave this page's layout alone. */
export type Choice = TemplateId | "keep";
export type Choices = Record<string, Choice>;

const IDS = new Set<string>([...TEMPLATES.map((t) => t.id), "keep"]);

export const templateLabel = (id: string | undefined) =>
  id === "keep" ? "Keep as is" : (TEMPLATES.find((t) => t.id === id)?.label ?? "None");

/** The component name the page-map scan found → its template id. */
export const templateOfComponent = (name: string | undefined): TemplateId | undefined =>
  TEMPLATES.find((t) => t.component === name)?.id;

/** Drops anything that is not a route → known choice. */
export function cleanChoices(v: unknown): Choices | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Choices = {};
  for (const [route, c] of Object.entries(v)) {
    if (route.startsWith("/") && typeof c === "string" && IDS.has(c)) out[route] = c as Choice;
  }
  return out;
}

export interface PlanPage {
  route: string;
  label: string;
  file: string;
  workspace: string;
  /** What the page uses today, from the scan. */
  current?: TemplateId;
  /** The page's own code sends a POST, PUT, PATCH or DELETE. */
  writes: boolean;
}

export interface Batch {
  template: TemplateId;
  writes: boolean;
  pages: PlanPage[];
}

const READ_BATCH = 4;
const WRITE_BATCH = 2;

/**
 * Pages to move, in batches: one template per batch, read-only pages before
 * pages that save, at most 4 read-only or 2 saving pages a batch, workspace
 * order kept inside a batch so related pages land together.
 */
export function planBatches(pages: PlanPage[], choices: Choices): { batches: Batch[]; done: PlanPage[] } {
  const done: PlanPage[] = [];
  const todo: (PlanPage & { to: TemplateId })[] = [];
  for (const p of pages) {
    const c = choices[p.route];
    if (!c || c === "keep") continue;
    if (p.current === c) done.push(p);
    else todo.push({ ...p, to: c });
  }
  const batches: Batch[] = [];
  for (const t of TEMPLATES) {
    for (const writes of [false, true]) {
      const list = todo.filter((p) => p.to === t.id && p.writes === writes);
      const size = writes ? WRITE_BATCH : READ_BATCH;
      for (let i = 0; i < list.length; i += size) {
        batches.push({ template: t.id, writes, pages: list.slice(i, i + size).map(({ to: _to, ...p }) => p) });
      }
    }
  }
  return { batches, done };
}

/** The prompt the owner pastes into Claude Code. */
export function planMarkdown(pages: PlanPage[], choices: Choices, today: string): string {
  const { batches, done } = planBatches(pages, choices);
  const total = batches.reduce((n, b) => n + b.pages.length, 0);
  const examples = TEMPLATES.filter((t) => t.example)
    .map((t) => `${t.label} → ${t.example}`)
    .join(", ");
  const unused = TEMPLATES.filter((t) => !t.example && batches.some((b) => b.template === t.id)).map((t) => t.label);
  const lines = [
    `# Page template rollout: ${total} page${total === 1 ? "" : "s"} in ${batches.length} batch${batches.length === 1 ? "" : "es"}`,
    "",
    `From Admin → Page Map → Templates, ${today}.`,
    "",
    "## How to work",
    "",
    "- Read CLAUDE.md, THEME.md \"Rules for writing UI\", and the CODEBASE_MAP.md task table first.",
    `- The layouts are in src/components/templates/index.tsx. Pages already on one: ${examples}.`,
    "- Do ONE batch per session, in a worktree. Start with the first batch not yet on main.",
    "- Change the layout only: header, buttons, toolbar, width, spacing, loading/error/empty states. Do not change what a page loads or saves.",
    "- A pop-up edit box on a list-and-detail page becomes the detail panel (see /tools).",
    "- Pages marked \"saves data\": if the page writes to JobTread, show the owner before shipping (CLAUDE.md \"Stop and ask\").",
    ...(unused.length
      ? [`- No page uses ${unused.join(" or ")} yet. The first page on it tests the layout: fix the layout, not the page.`]
      : []),
    "- After each batch: typecheck, tests, `npm run gen:pagemap`, then commit and `npm run ship`. Tell the owner which batch is queued.",
    "",
  ];
  batches.forEach((b, i) => {
    lines.push(
      `## Batch ${i + 1}: ${templateLabel(b.template)}${b.writes ? " (saves data)" : ""}`,
      "",
      ...b.pages.map(
        (p) =>
          `- ${p.label} \`${p.route}\`: ${p.file} (${p.workspace}; now: ${templateLabel(p.current)})`,
      ),
      "",
    );
  });
  if (done.length) {
    lines.push("## Already on their template", "", ...done.map((p) => `- ${p.label} \`${p.route}\`: ${templateLabel(p.current)}`), "");
  }
  return lines.join("\n");
}
