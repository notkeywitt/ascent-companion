/**
 * The Page Map's model (Admin → Page Map): every page, grouped the way a
 * person meets it — under the side-menu entry (railFor, with the role's saved
 * Side Menu edits) whose page leads to it, following links, tab rows and pages
 * drawn inside (owner, 2026-11-29: the map must match what the user sees, not
 * the code's workspace groups). Links come from scripts/gen-page-map.mjs.
 */

import raw from "@/lib/pageMap.generated.json";
import { ROLE_VIEWS, ROLES, VIEWS, viewIdForPath, type Role } from "@/lib/views";
import {
  BARS,
  BILLS_TABS,
  EXTRA_LINKS,
  JOB_PAGES,
  MENU_SINGLE_WORKSPACES,
  OUTSIDE_WORKSPACES,
  WORKSPACES,
  barFor,
  menuRows,
  railFor,
  reachableTabs,
  type RoleMenu,
  type WorkspaceTab,
} from "@/lib/workspaces";

export interface Link {
  from: string;
  to: string;
  kind: "link" | "push" | "redirect" | "strip";
  q?: string[];
}
export const MAP = raw as {
  pages: { route: string; file: string }[];
  redirects: { from: string; to: string }[];
  links: Link[];
  embeds: { from: string; to: string }[];
};

/** Plain names for pages that have no menu row and share a gate with other pages. */
const PAGE_NAMES: Record<string, string> = {
  "/add-bill": "Add Document",
  "/admin/activity": "Activity Log",
  "/art/cloud": "Art: Cloud",
  "/art/fingerprints": "Art: Fingerprints",
  "/art/flock": "Art: Flock",
  "/art/river": "Art: River",
  "/art/rose": "Art: Rose",
  "/art/weave": "Art: Weave",
  "/art/words": "Art: Words",
  "/bill/[docId]": "Bill Detail",
  "/job-board/[id]": "Job Board Detail",
  "/jobs-hub/[...path]": "Jobs Hub Subpage",
  "/leads/research/[id]": "Property Research",
  "/login": "Sign In",
  "/privacy": "Privacy Policy",
  "/widget": "Widget",
};

export const OUTSIDE = "outside";

export interface Row {
  route: string;
  label: string;
  ws: string; // side-menu entry key or OUTSIDE
  wsTitle: string;
  view: string | null;
  roles: Role[];
  menu: boolean; // a side-menu entry opens it
  bars: Role[];
  searchOnly: string; // why it is on no menu
  out: Link[];
  inn: Link[];
  embedsOut: string[];
  embedsIn: string[];
  redirectsIn: string[];
  views30: number | null;
}

export interface Entry {
  id: string;
  title: string;
  route: string;
}

export type Device = "computer" | "phone";

/**
 * The ways in this role sees, Home first. Computer or iPad: the side menu
 * (railFor). Phone: the bottom bar (barFor), then the ☰ menu that slides up
 * (AppMenu): Office gets one row per section; Admin and Lead get each
 * section's rows (one row for a single-row section) and the More links; Field
 * gets no page list. The drawer's five icons are picked per phone, so they are
 * left out.
 */
export function entriesFor(role: Role, menu: RoleMenu, device: Device = "computer"): Entry[] {
  const can = (v: string) => ROLE_VIEWS[role].includes(v);
  const route = (href: string) => href.split("?")[0];
  if (device === "computer") return railFor(role, can, "", menu).map((i) => ({ id: i.key, title: i.label, route: route(i.href) }));
  const out: Entry[] = barFor(role, can).map((i) => ({ id: i.key, title: i.label, route: route(i.href) }));
  const add = (id: string, title: string, href: string) => {
    if (!out.some((e) => e.route === route(href))) out.push({ id, title, route: route(href) });
  };
  if (role === "field") return out;
  for (const w of WORKSPACES) {
    const tabs = reachableTabs(w, can);
    if (!tabs.length) continue;
    if (role === "office" || MENU_SINGLE_WORKSPACES.has(w.id)) add("ws:" + w.id, w.title, tabs[0].href);
    else for (const t of menuRows(w.id, tabs)) add(t.view, t.label, t.href);
  }
  if (role !== "office") for (const t of EXTRA_LINKS) if (can(t.view)) add(t.view, t.label, t.href);
  return out;
}

export function build(
  role: Role,
  menu: RoleMenu,
  device: Device = "computer",
): { rows: Row[]; wsIndex: Map<string, number>; entries: Entry[] } {
  const entries = entriesFor(role, menu, device);
  const wsIndex = new Map<string, number>(entries.map((e, i) => [e.id, i]));
  const tabByHref = new Map<string, { tab: WorkspaceTab; ws: string; wsTitle: string }>();
  for (const w of WORKSPACES) for (const t of w.tabs) tabByHref.set(t.href, { tab: t, ws: w.id, wsTitle: w.title });
  const otherTab = new Map<string, WorkspaceTab>();
  for (const t of [...JOB_PAGES, ...BILLS_TABS, ...EXTRA_LINKS]) otherTab.set(t.href, t);
  const viewTab = new Map<string, { tab: WorkspaceTab; ws: string; wsTitle: string }>();
  for (const w of WORKSPACES) for (const t of w.tabs) if (!viewTab.has(t.view)) viewTab.set(t.view, { tab: t, ws: w.id, wsTitle: w.title });

  const rows: Row[] = MAP.pages.map((p) => {
    const view = viewIdForPath(p.route.replace(/\[[^\]]+\]/g, "x"));
    const own = tabByHref.get(p.route);
    const viaView = view ? viewTab.get(view) : undefined;
    const placed = own ?? viaView;
    const label =
      PAGE_NAMES[p.route] ??
      own?.tab.label ??
      otherTab.get(p.route)?.label ??
      VIEWS.find((v) => v.id === view)?.label ??
      (p.route === "/" ? "Home" : p.route);
    const roles = view ? ROLES.filter((r) => ROLE_VIEWS[r].includes(view)) : ROLES;
    const bars = ROLES.filter((r) =>
      BARS[r].some((s) => (s.kind === "today" ? p.route === "/" : s.kind === "tab" && s.view === view)),
    );
    return {
      route: p.route,
      label,
      ws: placed ? placed.ws : OUTSIDE,
      wsTitle: placed ? placed.wsTitle : p.route === "/" ? "Home" : "Not in a menu",
      view,
      roles,
      menu: false,
      bars,
      searchOnly: view ? OUTSIDE_WORKSPACES[view] ?? "" : "",
      out: MAP.links.filter((l) => l.from === p.route),
      inn: MAP.links.filter((l) => l.to === p.route),
      embedsOut: MAP.embeds.filter((e) => e.from === p.route).map((e) => e.to),
      embedsIn: MAP.embeds.filter((e) => e.to === p.route).map((e) => e.from),
      redirectsIn: MAP.redirects.filter((r) => r.to.split("?")[0] === p.route).map((r) => r.from),
      views30: null,
    };
  });
  // Place each page under the first side-menu entry whose page reaches it,
  // breadth first through links, tab rows and pages drawn inside — the same
  // walk the flow chart draws.
  const byRoute = new Map(rows.map((r) => [r.route, r]));
  const out = new Map<string, string[]>();
  for (const e of [...MAP.embeds, ...MAP.links]) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const owner = new Map<string, Entry>();
  const queue: string[] = [];
  for (const e of entries) {
    const r = byRoute.get(e.route);
    if (r && !owner.has(e.route)) {
      owner.set(e.route, e);
      queue.push(e.route);
      r.menu = true;
      r.label = e.title;
    }
  }
  // Home walks last: its cards link into most sections, and a page belongs to
  // the section that leads to it, not to the dashboard that also points there.
  if (queue[0] === "/") queue.push(queue.shift()!);
  for (let i = 0; i < queue.length; i++) {
    for (const v of out.get(queue[i]) ?? []) {
      if (owner.has(v) || !byRoute.has(v)) continue;
      owner.set(v, owner.get(queue[i])!);
      queue.push(v);
    }
  }
  for (const r of rows) {
    const e = owner.get(r.route);
    r.ws = e ? e.id : OUTSIDE;
    r.wsTitle = e ? e.title : "Search only";
  }
  // Pages that share a gate share its label. A page with no menu row of its
  // own that repeats a label shows its route instead, so every node reads apart.
  const used = new Map<string, number>();
  for (const r of rows) used.set(r.label, (used.get(r.label) ?? 0) + 1);
  for (const r of rows) {
    if ((used.get(r.label) ?? 0) > 1 && !r.menu && !tabByHref.has(r.route)) r.label = r.route;
  }
  return { rows, wsIndex, entries };
}

/** One side-menu or bottom-bar entry in the Page Map tree, with the pages under it. */
export interface TreeNode {
  row: Row;
  /** Pages in the entry page's own top tab row. */
  tabs: Row[];
  /** Every other page reached from it by links or pages drawn inside. */
  subs: Row[];
}

export interface TreeGroup {
  id: "bar" | "menu" | "rail" | "search";
  title: string;
  nodes: TreeNode[];
  /** Pages with no entry of their own (the Search only group). */
  loose: Row[];
}

/**
 * The navigation a role meets on a device, as a tree. Phone: the bottom bar's
 * slots in order, then the ☰ menu's rows, then Search only. Computer: the side
 * menu in order, then Search only. Only pages the role can open are listed.
 * `where` says, per page, where it opens from today.
 */
export function treeFor(
  rows: Row[],
  entries: Entry[],
  role: Role,
  device: Device,
): { groups: TreeGroup[]; where: Map<string, string> } {
  const can = (v: string) => ROLE_VIEWS[role].includes(v);
  const seen = rows.filter((r) => r.roles.includes(role));
  const byRoute = new Map(seen.map((r) => [r.route, r]));
  const strip = new Set(MAP.links.filter((l) => l.kind === "strip").map((l) => l.from + " " + l.to));
  const bars = device === "phone" ? barFor(role, can).length : 0;
  const where = new Map<string, string>();
  const node = (e: Entry, slot: string): TreeNode | null => {
    const row = byRoute.get(e.route);
    if (!row || where.has(row.route)) return null;
    where.set(row.route, slot);
    const under = seen
      .filter((r) => r.ws === e.id && r.route !== e.route && !r.menu)
      .sort((a, b) => a.label.localeCompare(b.label));
    const tabs = under.filter((r) => strip.has(e.route + " " + r.route));
    const subs = under.filter((r) => !tabs.includes(r));
    for (const r of tabs) where.set(r.route, `Top tab under ${e.title}`);
    for (const r of subs) where.set(r.route, `Linked from ${e.title}`);
    return { row, tabs, subs };
  };
  const pick = (list: Entry[], slot: string) =>
    list.map((e) => node(e, slot)).filter((n): n is TreeNode => n !== null);
  const groups: TreeGroup[] =
    device === "phone"
      ? [
          { id: "bar", title: "Bottom bar", nodes: pick(entries.slice(0, bars), "Bottom bar"), loose: [] },
          { id: "menu", title: "☰ Menu", nodes: pick(entries.slice(bars), "☰ Menu"), loose: [] },
        ]
      : [{ id: "rail", title: "Side menu", nodes: pick(entries, "Side menu"), loose: [] }];
  const loose = seen.filter((r) => !where.has(r.route)).sort((a, b) => a.label.localeCompare(b.label));
  for (const r of loose) where.set(r.route, "Search only");
  groups.push({ id: "search", title: "Search only / not linked", nodes: [], loose });
  return { groups: groups.filter((g) => g.nodes.length || g.loose.length), where };
}
