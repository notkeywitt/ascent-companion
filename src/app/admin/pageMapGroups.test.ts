import { describe, expect, it } from "vitest";
import { ROLE_VIEWS } from "@/lib/views";
import { NO_MENU_CHANGE, barFor } from "@/lib/workspaces";
import { build, entriesFor, treeFor } from "./pageMapModel";

// The Page Map groups pages the way a person meets them: under the side-menu
// entry whose page leads there (owner, 2026-11-29).
describe("page map groups follow the side menu", () => {
  const { rows, entries } = build("admin", NO_MENU_CHANGE);
  const at = (route: string) => rows.find((r) => r.route === route)!;

  it("makes every side-menu entry a group, Home first", () => {
    expect(entries[0].route).toBe("/");
    expect(entries.some((e) => e.route === "/employee-time")).toBe(true);
  });

  it("lists Time on its own, not with Payroll", () => {
    expect(at("/employee-time").menu).toBe(true);
    expect(at("/employee-time").ws).toBe("time");
    expect(at("/payroll").ws).not.toBe("time");
  });

  it("puts the page a side-menu entry opens in that entry's group", () => {
    for (const e of entries) {
      const r = rows.find((x) => x.route === e.route);
      if (r) expect(r.menu).toBe(true);
    }
  });
});

describe("the phone view", () => {
  it("starts with the bottom bar, and Field gets nothing more", () => {
    const field = entriesFor("field", NO_MENU_CHANGE, "phone");
    const bar = barFor("field", (v) => ROLE_VIEWS.field.includes(v));
    expect(field.map((e) => e.route)).toEqual(bar.map((b) => b.href.split("?")[0]));
  });

  it("adds the ☰ menu's rows after the bar, each page once", () => {
    const routes = entriesFor("office", NO_MENU_CHANGE, "phone").map((e) => e.route);
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes).toContain("/invoicing-summary");
  });
});

describe("the navigation tree", () => {
  it("phone: bottom bar slots in order, then the menu, then search only", () => {
    const { rows, entries } = build("office", NO_MENU_CHANGE, "phone");
    const { groups } = treeFor(rows, entries, "office", "phone");
    const bar = barFor("office", (v) => ROLE_VIEWS.office.includes(v));
    expect(groups[0].id).toBe("bar");
    expect(groups[0].nodes.map((n) => n.row.route)).toEqual(bar.map((b) => b.href.split("?")[0]));
    expect(groups.map((g) => g.id)).toContain("menu");
    expect(groups[groups.length - 1].id).toBe("search");
  });

  it("computer: the side menu, then search only, and only pages the role can open", () => {
    const { rows, entries } = build("field", NO_MENU_CHANGE, "computer");
    const { groups, where } = treeFor(rows, entries, "field", "computer");
    expect(groups[0].id).toBe("rail");
    const listed = groups.flatMap((g) => [...g.nodes.flatMap((n) => [n.row, ...n.tabs, ...n.subs]), ...g.loose]);
    expect(listed.every((r) => r.roles.includes("field"))).toBe(true);
    expect(new Set(listed.map((r) => r.route)).size).toBe(listed.length);
    for (const r of listed) expect(where.has(r.route)).toBe(true);
  });
});
