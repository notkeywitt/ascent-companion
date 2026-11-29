import { describe, expect, it } from "vitest";

import { cleanSops, sortSops } from "./sops";

describe("cleanSops", () => {
  it("rejects a non-list", () => {
    expect(cleanSops("x")).toBeNull();
    expect(cleanSops({})).toBeNull();
  });
  it("trims, caps and fills blanks", () => {
    const [a] = cleanSops([{ title: "  ", body: " step 1 " }])!;
    expect(a).toEqual({ id: "s-0", title: "Untitled", body: "step 1", sections: [] });
  });
  it("keeps sections in order and fills blanks", () => {
    const [a] = cleanSops([{ title: "Bills", sections: [{ title: "Email bills", body: " a " }, {}] }])!;
    expect(a.sections).toEqual([
      { id: "s-0-0", title: "Email bills", body: "a" },
      { id: "s-0-1", title: "Untitled section", body: "" },
    ]);
  });
  it("sorts by title", () => {
    const l = sortSops([{ id: "1", title: "b", body: "", sections: [] }, { id: "2", title: "a", body: "", sections: [] }]);
    expect(l.map((x) => x.id)).toEqual(["2", "1"]);
  });
});
