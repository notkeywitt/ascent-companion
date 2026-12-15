import { describe, expect, it } from "vitest";
import { changeCount, cleanDraft, planMarkdown, type Draft, type PageFacts } from "./pageMapDraft";

const FACTS: Record<string, PageFacts> = {
  "/jobs": { label: "Jobs", views30: 120, roles: ["admin", "office", "lead", "field"], where: "Bottom bar" },
  "/art": { label: "Art", views30: 0, roles: ["admin"], where: "Search only" },
  "/labor": { label: "Labor", views30: 40, roles: ["admin", "office"], where: "Side menu" },
  "/unbilled": { label: "Unbilled", views30: 7, roles: ["admin", "office"], where: "Top tab under Labor" },
};
const facts = (r: string) => FACTS[r];

const draft: Draft = {
  pages: {
    "/jobs": { move: { to: "menu", role: "field", device: "phone" } },
    "/art": { move: { to: "retire", role: "admin", device: "computer" } },
    "/labor": { roles: ["admin", "office", "lead"], note: "Move the month picker\nto the top right" },
    "/unbilled": { move: { to: "tab", parent: "/jobs", role: "office", device: "computer" } },
  },
  planned: [
    { id: "p1", title: "Crew schedule", to: "tab", parent: "/jobs", roles: ["lead", "field"], note: "One card per day", role: "lead", device: "phone" },
  ],
};

describe("Page Map draft", () => {
  it("counts each staged move, role change, note and new page", () => {
    expect(changeCount(draft)).toBe(6);
    expect(changeCount({ pages: {}, planned: [] })).toBe(0);
  });

  it("keeps only well-formed stored entries", () => {
    const d = cleanDraft({
      pages: {
        "/a": { move: { to: "nowhere", role: "admin", device: "phone" }, note: "  " },
        "/b": { move: { to: "tab", parent: "/c", role: "office", device: "phone" }, roles: ["field", "ghost", "admin"] },
        bad: { note: "x" },
      },
      planned: [{ id: "x", title: "", to: "menu", role: "admin", device: "phone" }, { id: "y", title: "New", to: "menu", role: "admin", device: "phone", roles: ["lead"] }],
    });
    expect(Object.keys(d.pages)).toEqual(["/b"]);
    expect(d.pages["/b"].roles).toEqual(["admin", "field"]);
    expect(d.pages["/b"].move?.parent).toBe("/c");
    expect(d.planned.map((p) => p.id)).toEqual(["y"]);
    expect(cleanDraft("junk")).toEqual({ pages: {}, planned: [] });
  });
});

describe("the plan for Claude", () => {
  const md = planMarkdown(draft, facts, "2026-12-15");

  it("lists only the staged changes, in the four groups, in order", () => {
    expect(md).toContain("# Page Map plan: 6 staged changes");
    const order = ["## Navigation & Moves", "## Pages to Retire", "## New Planned Pages", "## Per-Page Layout & UX Notes"].map((h) => md.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("gives each page its route and 30-day views", () => {
    expect(md).toContain("**Jobs** (`/jobs`, 120 views in 30 days). As Field on a phone: move to ☰ Menu. Today: Bottom bar.");
    expect(md).toContain("**Art** (`/art`, 0 views in 30 days). Opens from today: Search only.");
    expect(md).toContain("move to a top tab under Jobs (`/jobs`)");
    expect(md).toContain("Who can open it: Admin, Office, Lead (today: Admin, Office)");
    expect(md).toContain("  > Move the month picker\n  > to the top right");
  });

  it("describes planned pages with their slot, roles and purpose", () => {
    expect(md).toContain("- **Crew schedule**. As Lead on a phone: add as a top tab under Jobs (`/jobs`). For: Lead, Field.");
    expect(md).toContain("Purpose and layout: One card per day");
  });

  it("leaves out empty groups", () => {
    const only = planMarkdown({ pages: { "/labor": { note: "Drop the map" } }, planned: [] }, facts, "2026-12-15");
    expect(only).toContain("# Page Map plan: 1 staged change\n");
    expect(only).not.toContain("## Navigation & Moves");
    expect(only).not.toContain("## New Planned Pages");
    expect(only).toContain("## Per-Page Layout & UX Notes");
  });
});
