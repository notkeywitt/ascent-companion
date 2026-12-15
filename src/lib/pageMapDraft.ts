/**
 * Admin → Page Map's draft plan: page moves, role changes, retirements, new
 * planned pages and layout notes the admin stages while looking at the map.
 *
 * Nothing here changes the app. The draft lives in the browser
 * (localStorage, so it survives a refresh) until the admin copies it as a
 * Markdown brief for Claude Code (`planMarkdown`), which lists only what was
 * staged, never the unchanged pages.
 */

import { ROLES, type Role } from "@/lib/views";

export type Device = "computer" | "phone";

/** Where a page should open from. `primary` is the bottom bar on a phone and the side menu on a computer. */
export type Placement = "primary" | "tab" | "menu" | "search" | "retire";
/** A new page cannot be planned straight into search or retirement. */
export type NewPlacement = Exclude<Placement, "search" | "retire">;

export interface PageMove {
  to: Placement;
  /** The page it becomes a top tab under, when `to` is `tab`. */
  parent?: string;
  /** Who the admin was looking as when staging it: a bottom-bar move is a phone move. */
  role: Role;
  device: Device;
}

export interface PageDraft {
  move?: PageMove;
  /** Who should be able to open it, when that differs from today. */
  roles?: Role[];
  note?: string;
}

export interface PlannedPage {
  id: string;
  title: string;
  to: NewPlacement;
  parent?: string;
  roles: Role[];
  note: string;
  role: Role;
  device: Device;
}

export interface Draft {
  pages: Record<string, PageDraft>;
  planned: PlannedPage[];
}

export const EMPTY_DRAFT: Draft = { pages: {}, planned: [] };
export const DRAFT_KEY = "ascent:page-map-draft:v1";

export const ROLE_NAME: Record<Role, string> = { admin: "Admin", office: "Office", lead: "Lead", field: "Field", bookkeeper: "Bookkeeper" };

export function placementName(to: Placement, device: Device): string {
  switch (to) {
    case "primary":
      return device === "phone" ? "Bottom bar" : "Side menu";
    case "tab":
      return "Tab under another page";
    case "menu":
      return device === "phone" ? "☰ Menu" : "Menu (More links)";
    case "search":
      return "Search only";
    case "retire":
      return "Retire / delete";
  }
}

const PLACEMENTS: Placement[] = ["primary", "tab", "menu", "search", "retire"];
const isRole = (x: unknown): x is Role => typeof x === "string" && (ROLES as readonly string[]).includes(x);
const isDevice = (x: unknown): x is Device => x === "computer" || x === "phone";
const str = (x: unknown) => (typeof x === "string" ? x : "");
const roleList = (x: unknown): Role[] | undefined =>
  Array.isArray(x) ? ROLES.filter((r) => x.includes(r)) : undefined;

/** Drops empty entries, so a page with nothing staged does not count. */
export function tidyPage(d: PageDraft): PageDraft | null {
  const out: PageDraft = {};
  if (d.move) out.move = d.move;
  if (d.roles) out.roles = d.roles;
  if (d.note && d.note.trim()) out.note = d.note;
  return out.move || out.roles || out.note ? out : null;
}

/** Reads a stored draft, keeping only well-formed entries. Anything else is an empty draft. */
export function cleanDraft(raw: unknown): Draft {
  if (!raw || typeof raw !== "object") return { pages: {}, planned: [] };
  const r = raw as { pages?: unknown; planned?: unknown };
  const pages: Record<string, PageDraft> = {};
  if (r.pages && typeof r.pages === "object") {
    for (const [route, v] of Object.entries(r.pages as Record<string, unknown>)) {
      if (!route.startsWith("/") || !v || typeof v !== "object") continue;
      const p = v as { move?: Record<string, unknown>; roles?: unknown; note?: unknown };
      const d: PageDraft = {};
      const m = p.move;
      if (m && PLACEMENTS.includes(m.to as Placement) && isRole(m.role) && isDevice(m.device)) {
        d.move = { to: m.to as Placement, role: m.role, device: m.device };
        if (m.to === "tab" && str(m.parent)) d.move.parent = str(m.parent);
      }
      const roles = roleList(p.roles);
      if (roles) d.roles = roles;
      if (str(p.note)) d.note = str(p.note);
      const t = tidyPage(d);
      if (t) pages[route] = t;
    }
  }
  const planned: PlannedPage[] = [];
  if (Array.isArray(r.planned)) {
    for (const v of r.planned) {
      if (!v || typeof v !== "object") continue;
      const p = v as Record<string, unknown>;
      const to = p.to as NewPlacement;
      if (!str(p.id) || !str(p.title).trim() || !["primary", "tab", "menu"].includes(to)) continue;
      if (!isRole(p.role) || !isDevice(p.device)) continue;
      planned.push({
        id: str(p.id),
        title: str(p.title),
        to,
        ...(to === "tab" && str(p.parent) ? { parent: str(p.parent) } : {}),
        roles: roleList(p.roles) ?? [],
        note: str(p.note),
        role: p.role,
        device: p.device,
      });
    }
  }
  return { pages, planned };
}

/** One change per staged move, role change, note and new page. */
export function changeCount(d: Draft): number {
  let n = d.planned.length;
  for (const p of Object.values(d.pages)) n += (p.move ? 1 : 0) + (p.roles ? 1 : 0) + (p.note?.trim() ? 1 : 0);
  return n;
}

/** What the brief needs to know about a page as it is today. */
export interface PageFacts {
  label: string;
  views30: number | null;
  roles: Role[];
  /** Where it opens from today, in words ("Bottom bar", "Top tab under Jobs", "Search only"). */
  where: string;
}

const roleWords = (rs: Role[]) => (rs.length ? rs.map((r) => ROLE_NAME[r]).join(", ") : "nobody");
const seenAs = (role: Role, device: Device) => `As ${ROLE_NAME[role]} on a ${device}`;

/** Builds the Markdown brief: only the staged changes, grouped, each with the page's route and 30-day views. */
export function planMarkdown(d: Draft, facts: (route: string) => PageFacts | undefined, date: string): string {
  const name = (route: string) => facts(route)?.label ?? route;
  const head = (route: string) => {
    const f = facts(route);
    const views = f?.views30 == null ? "views not counted" : `${f.views30} views in 30 days`;
    return `**${name(route)}** (\`${route}\`, ${views})`;
  };
  const target = (to: Placement, device: Device, parent?: string) =>
    to === "tab" ? `a top tab under ${parent ? `${name(parent)} (\`${parent}\`)` : "another page (pick one)"}` : placementName(to, device);

  const routes = Object.keys(d.pages).sort();
  const moves: string[] = [];
  const retire: string[] = [];
  const notes: string[] = [];
  for (const route of routes) {
    const p = d.pages[route];
    const f = facts(route);
    if (p.move && p.move.to === "retire") {
      retire.push(`- ${head(route)}. Opens from today: ${f?.where ?? "unknown"}. Remove the page, its menu entries and the links to it.`);
    } else if (p.move) {
      moves.push(
        `- ${head(route)}. ${seenAs(p.move.role, p.move.device)}: move to ${target(p.move.to, p.move.device, p.move.parent)}. Today: ${f?.where ?? "unknown"}.`,
      );
    }
    if (p.roles) moves.push(`- ${head(route)}. Who can open it: ${roleWords(p.roles)} (today: ${roleWords(f?.roles ?? [])}).`);
    if (p.note?.trim()) notes.push(`- ${head(route)}:\n${p.note.trim().split("\n").map((l) => `  > ${l}`).join("\n")}`);
  }
  const planned = d.planned.map((p) => {
    const lines = [`- **${p.title.trim()}**. ${seenAs(p.role, p.device)}: add as ${target(p.to, p.device, p.parent)}. For: ${roleWords(p.roles)}.`];
    if (p.note.trim()) lines.push(`  Purpose and layout: ${p.note.trim().replace(/\n+/g, " ")}`);
    return lines.join("\n");
  });

  const n = changeCount(d);
  const out = [
    `# Page Map plan: ${n} staged change${n === 1 ? "" : "s"}`,
    "",
    `Staged in Admin → Page Map on ${date}. Only the changes are listed; every other page stays as it is. Nothing has been changed in the app yet.`,
  ];
  const section = (title: string, items: string[]) => {
    if (items.length) out.push("", `## ${title}`, "", ...items);
  };
  section("Navigation & Moves", moves);
  section("Pages to Retire", retire);
  section("New Planned Pages", planned);
  section("Per-Page Layout & UX Notes", notes);
  out.push(
    "",
    "Follow CLAUDE.md: new pages are read-first, every page sits in WORKSPACES, and a page's roles are set in its VIEW. Check `docs/plans/DESIGN.md` before changing a layout.",
  );
  return out.join("\n") + "\n";
}
