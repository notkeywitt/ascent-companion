import { describe, expect, it } from "vitest";

import { cleanSops, isStale, sortSops, type Sop } from "./sops";

describe("cleanSops", () => {
  it("rejects a non-list", () => {
    expect(cleanSops("x")).toBeNull();
    expect(cleanSops({})).toBeNull();
  });
  it("trims, caps and fills blanks", () => {
    const [a] = cleanSops([{ title: "  ", body: " step 1 " }])!;
    expect(a).toEqual({ id: "s-0", title: "Untitled", body: "step 1", before: "", owner: "", reviewed: "", sections: [] });
  });
  it("keeps sections in order and fills blanks", () => {
    const [a] = cleanSops([{ title: "Bills", sections: [{ title: "Email bills", steps: [" a ", "", { text: "b", warning: " careful " }] }, {}] }])!;
    expect(a.sections).toEqual([
      { id: "s-0-0", title: "Email bills", steps: [{ text: "a", warning: "" }, { text: "b", warning: "careful" }] },
      { id: "s-0-1", title: "Untitled section", steps: [] },
    ]);
  });
  it("turns an older text block into steps", () => {
    const [a] = cleanSops([{ title: "x", sections: [{ title: "t", body: "1. Open it\n2) Save it\n\n- Done" }] }])!;
    expect(a.sections[0].steps.map((x) => x.text)).toEqual(["Open it", "Save it", "Done"]);
  });
  it("keeps a good review date and drops a bad one", () => {
    const [a, b] = cleanSops([{ reviewed: "2026-01-05" }, { reviewed: "soon" }])!;
    expect([a.reviewed, b.reviewed]).toEqual(["2026-01-05", ""]);
  });
  it("flags a review older than a year, or none", () => {
    const now = Date.parse("2026-12-08");
    const [a, b, c] = cleanSops([{ reviewed: "2026-06-01" }, { reviewed: "2025-06-01" }, {}])!;
    expect([isStale(a, now), isStale(b, now), isStale(c, now)]).toEqual([false, true, true]);
  });
  it("sorts by title", () => {
    const l = sortSops([{ id: "1", title: "b" }, { id: "2", title: "a" }] as Sop[]);
    expect(l.map((x) => x.id)).toEqual(["2", "1"]);
  });
});
