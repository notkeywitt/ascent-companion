import { describe, expect, it } from "vitest";

import { isBlankSop, splitSopTitle, sopStepCount, appliesTo, cleanSops, groupSops, isStale, mergeSops, modernizeTerms, parsePastedSop, sopCategory, sopDocPayload, sopText, SEED_SOPS, sortSops, type Sop } from "./sops";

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

describe("library fields", () => {
  it("leaves an older SOP's tags out and reads it as Operations for everyone", () => {
    const [a] = cleanSops([{ title: "x" }])!;
    expect(a.category).toBeUndefined();
    expect(sopCategory(a)).toBe("Operations");
    expect(appliesTo(a, "field")).toBe(true);
  });
  it("keeps good tags and drops bad ones", () => {
    const [a, b] = cleanSops([
      { title: "x", category: " HR & Safety ", roles: ["field", "boss", "lead"], relatedPage: "/vendors" },
      { title: "y", roles: ["nobody"], relatedPage: "https://evil.example" },
    ])!;
    expect([a.category, a.roles, a.relatedPage]).toEqual(["HR & Safety", ["lead", "field"], "/vendors"]);
    expect([b.roles, b.relatedPage]).toEqual([undefined, undefined]);
    expect(appliesTo(a, "office")).toBe(false);
    expect(appliesTo(a, "field")).toBe(true);
  });
  it("groups by shelf in the usual order with Operations for untagged", () => {
    const l = cleanSops([{ title: "b" }, { title: "a", category: "Client Care" }, { title: "c", category: "Sales & Leads" }])!;
    expect(groupSops(l).map((g) => [g.category, g.sops.length])).toEqual([["Sales & Leads", 1], ["Client Care", 1], ["Operations", 1]]);
  });
  it("searches steps and warnings", () => {
    const [a] = cleanSops([{ title: "x", sections: [{ title: "s", steps: [{ text: "Call the lien office", warning: "Never skip" }] }] }])!;
    expect(sopText(a)).toContain("lien office");
  });
});

describe("importing", () => {
  it("updates old names", () => {
    expect(modernizeTerms("Log it in Smart Contractor and TSheets, then file with CCB.")).toBe(
      "Log it in JobTread and Time Clock / Labor, then file with WA Contractor Registration.",
    );
  });
  it("reads pasted HTML into sections, steps and warnings", () => {
    const d = parsePastedSop("<h1>Close a job</h1><p>Steps:</p><ol><li>1. Open Smart Contractor</li><li>Warning: bills must be approved</li><li>Send the final invoice</li></ol>");
    expect(d.title).toBe("Close a job");
    expect(d.sections).toEqual([
      { id: "x-0", title: "Steps", steps: [{ text: "Open JobTread", warning: "" }, { text: "Send the final invoice", warning: "bills must be approved" }] },
    ]);
  });
});

describe("starter SOPs", () => {
  it("keeps saved SOPs and skips a starter that matches by id or title", () => {
    const saved = [
      { id: "mine", title: "My own", body: "", before: "", owner: "", reviewed: "", sections: [] },
      { id: "x", title: "sop-4501 — how we write & maintain sops", body: "edited", before: "", owner: "", reviewed: "", sections: [] },
    ] as Sop[];
    const out = mergeSops(saved, SEED_SOPS);
    expect(out.length).toBe(2 + SEED_SOPS.length - 1);
    expect(out.find((s) => s.id === "x")!.body).toBe("edited");
    expect(mergeSops(out, SEED_SOPS)).toEqual(out);
  });
  it("has 8 clean, freshly reviewed SOPs with real library fields", () => {
    expect(SEED_SOPS.length).toBe(8);
    expect(new Set(SEED_SOPS.map((s) => s.id)).size).toBe(8);
    expect(cleanSops(SEED_SOPS)).toEqual(SEED_SOPS);
    expect(SEED_SOPS.every((s) => !isStale(s, Date.parse("2026-12-16")) && s.body === "" && s.category && s.roles?.length && s.relatedPage)).toBe(true);
  });
});

describe("Google Doc copy", () => {
  it("keeps a real Doc id and link, and drops bad ones", () => {
    const [a, b, c] = cleanSops([
      { title: "a", googleDocId: "1AbCdEfGhIjKlMnOp", googleDocUrl: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit" },
      { title: "b", googleDocId: "x y", googleDocUrl: "https://evil.example.com/doc" },
      { title: "c" },
    ])!;
    expect(a.googleDocId).toBe("1AbCdEfGhIjKlMnOp");
    expect(a.googleDocUrl).toBe("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit");
    expect(b).not.toHaveProperty("googleDocId");
    expect(b).not.toHaveProperty("googleDocUrl");
    expect(c).not.toHaveProperty("googleDocId");
  });
  it("sends the Drive sync plain text with names spelled out", () => {
    const [s] = cleanSops([{ title: "T", category: "HR & Safety", roles: ["office"], relatedPage: "/vendors", sections: [{ title: "S", steps: [{ text: "Do it", warning: "Careful" }] }] }])!;
    expect(sopDocPayload(s)).toMatchObject({
      title: "T",
      category: "HR & Safety",
      roles: ["Office"],
      relatedPage: "/vendors",
      relatedPageLabel: "Vendors",
      sections: [{ title: "S", steps: [{ text: "Do it", warning: "Careful" }] }],
    });
    expect(sopDocPayload(cleanSops([{ title: "U" }])![0])).toMatchObject({ category: "Operations", roles: [] });
  });
});

describe("list display helpers", () => {
  it("splits the SOP number off a title", () => {
    expect(splitSopTitle("SOP-4301 — Monthly Billing & Admin Close Checklist")).toEqual({ code: "SOP-4301", name: "Monthly Billing & Admin Close Checklist" });
    expect(splitSopTitle("SOP-4301 & 4302 — Close")).toEqual({ code: "SOP-4301 & 4302", name: "Close" });
    expect(splitSopTitle("Plain title")).toEqual({ code: "", name: "Plain title" });
  });
  it("counts steps and spots an untouched placeholder", () => {
    const blank = { id: "a", title: "New SOP", body: "", before: "", owner: "", reviewed: "", sections: [] } as Sop;
    expect(isBlankSop(blank)).toBe(true);
    expect(isBlankSop({ ...blank, title: "Real" })).toBe(false);
    expect(isBlankSop({ ...blank, body: "text" })).toBe(false);
    expect(sopStepCount({ sections: [{ id: "x", title: "t", steps: [{ text: "a", warning: "" }, { text: "b", warning: "" }] }] })).toBe(2);
  });
});
