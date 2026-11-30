import { describe, expect, it } from "vitest";
import { cleanChoices, planBatches, planMarkdown, type PlanPage } from "./pageTemplates";

const page = (route: string, writes = false, current?: PlanPage["current"]): PlanPage => ({
  route,
  label: route.slice(1),
  file: `src/app${route}/page.tsx`,
  workspace: "Office",
  writes,
  current,
});

describe("page template batches", () => {
  const pages = [
    page("/a"), page("/b"), page("/c"), page("/d"), page("/e"),
    page("/w1", true), page("/w2", true), page("/w3", true),
    page("/q"), page("/done", false, "queue"), page("/skip"),
  ];
  const choices = cleanChoices({
    "/a": "list-detail", "/b": "list-detail", "/c": "list-detail", "/d": "list-detail", "/e": "list-detail",
    "/w1": "list-detail", "/w2": "list-detail", "/w3": "list-detail",
    "/q": "queue", "/done": "queue", "/skip": "keep", bad: "queue", "/x": "nope",
  })!;

  it("cleans unknown routes and choices", () => {
    expect(choices.bad).toBeUndefined();
    expect(choices["/x"]).toBeUndefined();
  });

  it("splits by template, read-only first, 4 read or 2 saving a batch", () => {
    const { batches, done } = planBatches(pages, choices);
    expect(batches.map((b) => b.pages.map((p) => p.route))).toEqual([
      ["/a", "/b", "/c", "/d"],
      ["/e"],
      ["/w1", "/w2"],
      ["/w3"],
      ["/q"],
    ]);
    expect(done.map((p) => p.route)).toEqual(["/done"]);
  });

  it("writes a plan with every batch", () => {
    const md = planMarkdown(pages, choices, "2026-11-29");
    expect(md).toContain("9 pages in 5 batches");
    expect(md).toContain("## Batch 3: List and detail (saves data)");
    expect(md).toContain("## Already on their template");
  });
});
