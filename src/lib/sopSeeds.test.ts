import { describe, expect, it } from "vitest";

import { mergeSeedSops, SOP_SEEDS_BATCH_2 } from "./sopSeeds";
import { cleanSops, groupSops, SOP_CATEGORIES, type Sop } from "./sops";

const custom: Sop = { id: "mine", title: "Our own SOP", body: "", before: "", owner: "", reviewed: "", sections: [] };

describe("Batch 2 starter SOPs", () => {
  it("survive cleaning unchanged, with real categories and a review date", () => {
    expect(cleanSops(SOP_SEEDS_BATCH_2)).toEqual(SOP_SEEDS_BATCH_2);
    expect(SOP_SEEDS_BATCH_2).toHaveLength(7);
    for (const s of SOP_SEEDS_BATCH_2) {
      expect(SOP_CATEGORIES as readonly string[]).toContain(s.category);
      expect(s.reviewed).toBe("2026-12-16");
      expect(s.roles?.length).toBeGreaterThan(0);
      expect(s.relatedPage).toMatch(/^\//);
    }
  });
  it("add beside existing SOPs without touching them", () => {
    const { list, added } = mergeSeedSops([custom], SOP_SEEDS_BATCH_2);
    expect(list[0]).toBe(custom);
    expect(list).toHaveLength(8);
    expect(added).toHaveLength(7);
    expect(groupSops(list).length).toBeGreaterThan(3);
  });
  it("replace a match by id or by title, and skip ones already added", () => {
    const sameTitle = { ...custom, id: "old", title: SOP_SEEDS_BATCH_2[0].title.toUpperCase() };
    const { list } = mergeSeedSops([sameTitle, custom], SOP_SEEDS_BATCH_2);
    expect(list.filter((s) => s.id === "old")).toHaveLength(0);
    expect(list).toHaveLength(8);
    const again = mergeSeedSops(list, SOP_SEEDS_BATCH_2, SOP_SEEDS_BATCH_2.map((s) => s.id));
    expect(again.added).toEqual([]);
    expect(again.list).toEqual(list);
  });
});
