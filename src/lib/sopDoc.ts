import { DEFAULT_CATEGORY, SOP_PAGES, SOP_ROLE_LABEL, SOP_ROLES, type Sop, type SopDraft, type SopRole, type SopSection } from "@/lib/sops";

/**
 * The Google Doc copy of an SOP, read back. The Doc has one fixed layout (Apps Script SopDocs.js):
 * a title, "Label: value" lines, an intro, "Before you start", then one heading per section with
 * numbered steps and "Watch out:" lines above the step they belong to.
 */

/** One paragraph or list item of the Doc, as Apps Script's readSopDoc returns it. */
export interface DocBlock {
  type: "paragraph" | "list";
  /** TITLE, HEADING1…HEADING6 or NORMAL. */
  heading: string;
  /** A list item's nesting: 0 is the top level. */
  level: number;
  text: string;
}

const LABELS = ["category", "owner", "applies to", "last reviewed", "related page"] as const;
const LABEL_RE = /^(category|owner|applies to|last reviewed|related page)\s*:\s*(.*)$/i;
const NOTE_RE = /^(synced|managed) (with|in) ascent assistant/i;
const WARN_RE = /^watch out\s*:\s*/i;
const BEFORE_RE = /^before you start\s*:?$/i;
const NUMBER_RE = /^\s*(?:(?:\d+[.)]|[-*•])\s*)+/;

export interface ParsedSopDoc {
  draft: SopDraft;
  /** Which "Label:" lines the Doc still had. A line that was deleted keeps the app's value. */
  found: string[];
  /** True when at least one step was read. False means the Doc was rewritten as free text. */
  structured: boolean;
}

/** Read a Doc in the standard layout back into an SOP. Pure and deterministic; no AI. */
export function parseSopDoc(docTitle: string, blocks: DocBlock[]): ParsedSopDoc {
  const found: string[] = [];
  const meta: Record<string, string> = {};
  const intro: string[] = [];
  const before: string[] = [];
  const sections: SopSection[] = [];
  let mode: "top" | "before" | "section" = "top";
  let title = "";
  let warning = "";

  const closeSection = () => {
    const cur = sections[sections.length - 1];
    // A warning with no step after it belongs to the step above.
    if (warning && cur?.steps.length && !cur.steps[cur.steps.length - 1].warning) cur.steps[cur.steps.length - 1].warning = warning;
    warning = "";
  };

  for (const b of blocks) {
    const text = b.text.trim();
    if (!text) continue;
    if (b.heading === "TITLE") {
      title ||= text;
      continue;
    }
    if (b.heading !== "NORMAL") {
      closeSection();
      if (BEFORE_RE.test(text)) mode = "before";
      else {
        mode = "section";
        sections.push({ id: `x-${sections.length}`, title: text.slice(0, 120), steps: [] });
      }
      continue;
    }
    if (mode === "top") {
      const m = b.type === "paragraph" ? LABEL_RE.exec(text) : null;
      if (m) {
        const key = m[1].toLowerCase();
        meta[key] = m[2].trim();
        found.push(key);
      } else if (!NOTE_RE.test(text)) intro.push(text);
      continue;
    }
    if (mode === "before") {
      before.push(text.replace(NUMBER_RE, ""));
      continue;
    }
    const cur = sections[sections.length - 1];
    if (WARN_RE.test(text)) {
      const w = text.replace(WARN_RE, "").trim();
      warning = warning ? `${warning} ${w}` : w;
      continue;
    }
    if (b.type === "list" && b.level > 0 && cur.steps.length) {
      // A sub-point stays with the step it sits under.
      cur.steps[cur.steps.length - 1].text += `\n- ${text.replace(NUMBER_RE, "")}`;
      continue;
    }
    cur.steps.push({ text: text.replace(NUMBER_RE, ""), warning });
    warning = "";
  }
  closeSection();

  const roles: SopRole[] = [];
  for (const part of (meta["applies to"] ?? "").split(/[,/&]|\band\b/i)) {
    const p = part.trim().toLowerCase();
    const r = SOP_ROLES.find((x) => x === p || SOP_ROLE_LABEL[x].toLowerCase() === p);
    if (r && !roles.includes(r)) roles.push(r);
  }
  const pageText = meta["related page"] ?? "";
  const pagePath = /\((\/[^)\s]*)\)\s*$/.exec(pageText)?.[1] ?? (/^\/\S*$/.test(pageText) ? pageText : SOP_PAGES.find((x) => x.label.toLowerCase() === pageText.toLowerCase())?.path);
  const owner = meta.owner ?? "";
  const category = meta.category ?? "";

  const draft: SopDraft = {
    title: (title || docTitle || "Untitled").slice(0, 120),
    body: intro.join("\n"),
    before: before.join("\n"),
    owner: /^not set( yet)?$/i.test(owner) ? "" : owner,
    reviewed: /^\d{4}-\d{2}-\d{2}$/.test(meta["last reviewed"] ?? "") ? meta["last reviewed"] : "",
    sections: sections.filter((s) => s.steps.length),
    ...(category && category !== DEFAULT_CATEGORY ? { category } : {}),
    ...(roles.length ? { roles } : {}),
    ...(pagePath ? { relatedPage: pagePath } : {}),
  };
  return { draft, found, structured: draft.sections.length > 0 };
}

/** The Doc's text with the layout lines taken out, for the AI reader when the Doc was rewritten as free text. */
export function docFreeText(blocks: DocBlock[]): string {
  return blocks
    .filter((b) => b.heading !== "TITLE" && !NOTE_RE.test(b.text.trim()) && !LABEL_RE.test(b.text.trim()))
    .map((b) => (b.heading !== "NORMAL" ? `\n${b.text.trim()}:` : b.text.trim()))
    .join("\n")
    .trim();
}

/** Put a read-back draft over the SOP it came from. Anything the Doc no longer says keeps the app's value. */
export function mergePulled(existing: Sop, p: ParsedSopDoc): SopDraft {
  const has = (k: string) => p.found.includes(k);
  return {
    ...p.draft,
    owner: has("owner") ? p.draft.owner : existing.owner,
    reviewed: has("last reviewed") ? p.draft.reviewed : existing.reviewed,
    category: has("category") ? p.draft.category : existing.category,
    roles: has("applies to") ? p.draft.roles : existing.roles,
    relatedPage: has("related page") ? p.draft.relatedPage : existing.relatedPage,
  };
}

/** Drive stamps its own save a moment after ours, so a change this close to the last sync is not a real edit. */
const TOLERANCE_MS = 5000;

/** True when Drive's copy changed after the time we last pushed or pulled it. */
export function editedInDrive(syncedAt: string | undefined, driveModifiedTime: string | undefined): boolean {
  if (!syncedAt || !driveModifiedTime) return false;
  const a = Date.parse(syncedAt);
  const b = Date.parse(driveModifiedTime);
  return !Number.isNaN(a) && !Number.isNaN(b) && b > a + TOLERANCE_MS;
}

export type SyncOutcome =
  | { kind: "ok"; docId: string; docUrl: string; driveModifiedTime: string; created: boolean }
  | { kind: "conflict"; docUrl: string; driveModifiedTime: string }
  | { kind: "failed"; why: string };

/** Read what Apps Script answered to syncSopDoc: saved, held back by a Drive edit, or failed. */
export function interpretSync(r: {
  error?: string;
  data?: { ok?: boolean; error?: string; conflict?: boolean; docId?: string; docUrl?: string; driveModifiedTime?: string; created?: boolean };
}): SyncOutcome {
  const d = r.data;
  if (r.error) return { kind: "failed", why: r.error };
  if (d?.ok && d.conflict) return { kind: "conflict", docUrl: d.docUrl ?? "", driveModifiedTime: d.driveModifiedTime ?? "" };
  if (d?.ok && d.docId && d.docUrl) return { kind: "ok", docId: d.docId, docUrl: d.docUrl, driveModifiedTime: d.driveModifiedTime ?? "", created: !!d.created };
  return { kind: "failed", why: d?.error ?? "Google Drive did not answer." };
}
