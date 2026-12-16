import { describe, expect, it } from "vitest";

import { docFreeText, editedInDrive, interpretSync, mergePulled, parseSopDoc, type DocBlock } from "./sopDoc";
import { cleanSops, SOP_ROLE_LABEL, type Sop } from "./sops";

const p = (text: string, heading = "NORMAL"): DocBlock => ({ type: "paragraph", heading, level: 0, text });
const li = (text: string, level = 0): DocBlock => ({ type: "list", heading: "NORMAL", level, text });

/** What SopDocs.js writes for an SOP, as readSopDoc reads it back. Kept in step with the Apps Script layout. */
function docFor(s: Sop): DocBlock[] {
  const out: DocBlock[] = [p(s.title, "TITLE")];
  out.push(p(`Category: ${s.category ?? "Operations"}`));
  out.push(p(`Owner: ${s.owner || "Not set yet"}`));
  out.push(p(`Applies to: ${s.roles?.length ? s.roles.map((r) => SOP_ROLE_LABEL[r]).join(", ") : "All roles"}`));
  out.push(p(`Last reviewed: ${s.reviewed || "Never reviewed"}`));
  out.push(p(s.relatedPage ? `Related page: Vendors (${s.relatedPage})` : "Related page: None"));
  out.push(p("Synced with Ascent Assistant (/sops). You can edit here and click 'Pull from Google Doc' in the app, or edit directly in /sops."));
  s.body.split("\n").filter(Boolean).forEach((l) => out.push(p(l)));
  if (s.before) {
    out.push(p("Before you start", "HEADING2"));
    s.before.split("\n").filter(Boolean).forEach((l) => out.push(p(l)));
  }
  for (const sec of s.sections) {
    out.push(p(sec.title, "HEADING2"));
    for (const st of sec.steps) {
      if (st.warning) out.push(p(`Watch out: ${st.warning}`));
      out.push(li(st.text));
    }
  }
  return out;
}

/** Section ids are only keys for the editor; a read-back Doc numbers them fresh. */
const noIds = <T extends { sections: { id: string }[] }>(x: T) => ({ ...x, sections: x.sections.map(({ id: _id, ...rest }) => rest) });

const SOP = cleanSops([
  {
    id: "a",
    title: "SOP-4301 — Monthly Billing & Admin Close Checklist",
    body: "Run this on the first business day.\nIt takes about an hour.",
    before: "Office manager. Have JobTread and QuickBooks open.",
    owner: "Casey",
    reviewed: "2026-11-02",
    category: "Bookkeeping & Close",
    roles: ["office", "lead"],
    relatedPage: "/vendors",
    sections: [
      { title: "Bills", steps: [{ text: "Open the Bills page", warning: "" }, { text: "Code every bill", warning: "An uncoded bill never reaches the invoice" }] },
      { title: "Invoices", steps: [{ text: "Send the invoice", warning: "" }] },
    ],
  },
])![0];

describe("parseSopDoc", () => {
  it("reads a Doc in the standard layout back into the same SOP", () => {
    const r = parseSopDoc(SOP.title, docFor(SOP));
    expect(r.structured).toBe(true);
    const { id: _id, ...want } = SOP;
    expect(noIds(r.draft)).toEqual(noIds(want));
  });
  it("round-trips an SOP with no tags, intro or before-you-start", () => {
    const [bare] = cleanSops([{ id: "b", title: "Bare", sections: [{ title: "Do", steps: ["One", "Two"] }] }])!;
    const r = parseSopDoc("Bare", docFor(bare));
    const { id: _id, ...want } = bare;
    expect(noIds(r.draft)).toEqual(noIds(want));
  });
  it("keeps a Watch out: line with the step under it, and joins two in a row", () => {
    const r = parseSopDoc("t", [p("t", "TITLE"), p("Do", "HEADING2"), p("Watch out: Hot."), p("Watch out: Really hot."), li("Touch it")]);
    expect(r.draft.sections[0].steps).toEqual([{ text: "Touch it", warning: "Hot. Really hot." }]);
  });
  it("gives a warning left at the end of a section to the step above", () => {
    const r = parseSopDoc("t", [p("t", "TITLE"), p("Do", "HEADING2"), li("Touch it"), p("Watch out: Hot.")]);
    expect(r.draft.sections[0].steps).toEqual([{ text: "Touch it", warning: "Hot." }]);
  });
  it("picks up steps typed as plain paragraphs, drops typed numbers, and folds sub-points into their step", () => {
    const r = parseSopDoc("t", [p("t", "TITLE"), p("Do", "HEADING2"), p("1. Open it"), li("2) Pick one"), li("a sub point", 1), li("Save it")]);
    expect(r.draft.sections[0].steps.map((s) => s.text)).toEqual(["Open it", "Pick one\n- a sub point", "Save it"]);
  });
  it("keeps the app's value for a label line that was deleted from the Doc", () => {
    const blocks = docFor(SOP).filter((b) => !/^(Owner|Applies to|Category|Related page):/.test(b.text));
    const parsed = parseSopDoc(SOP.title, blocks);
    const merged = mergePulled(SOP, parsed);
    expect([merged.owner, merged.roles, merged.category, merged.relatedPage]).toEqual(["Casey", ["office", "lead"], "Bookkeeping & Close", "/vendors"]);
    expect(merged.reviewed).toBe("2026-11-02");
  });
  it("takes an edited label line from the Doc", () => {
    const blocks = docFor(SOP).map((b) => (b.text.startsWith("Owner:") ? p("Owner: Ty") : b.text.startsWith("Applies to:") ? p("Applies to: All roles") : b));
    const merged = mergePulled(SOP, parseSopDoc(SOP.title, blocks));
    expect(merged.owner).toBe("Ty");
    expect(merged.roles).toBeUndefined();
  });
  it("reports free-form text as not structured, and hands the words to the AI reader without the layout lines", () => {
    const blocks = [p("Closing", "TITLE"), p("Category: Operations"), p("Synced with Ascent Assistant (/sops). x"), p("First we do this. Then we do that."), p("Finally send it.")];
    const r = parseSopDoc("Closing", blocks);
    expect(r.structured).toBe(false);
    expect(r.draft.sections).toEqual([]);
    expect(docFreeText(blocks)).toBe("First we do this. Then we do that.\nFinally send it.");
  });
});

describe("Drive edits and conflicts", () => {
  it("flags a Doc changed after the last sync, but not Drive's own save right after ours", () => {
    expect(editedInDrive("2026-12-16T10:00:00.000Z", "2026-12-16T10:00:02.000Z")).toBe(false);
    expect(editedInDrive("2026-12-16T10:00:00.000Z", "2026-12-16T10:05:00.000Z")).toBe(true);
    expect(editedInDrive("2026-12-16T10:00:00.000Z", "2026-12-16T09:00:00.000Z")).toBe(false);
  });
  it("shows nothing when there is no sync time yet", () => {
    expect(editedInDrive(undefined, "2026-12-16T10:05:00.000Z")).toBe(false);
    expect(editedInDrive("2026-12-16T10:00:00.000Z", "")).toBe(false);
  });
  it("tells a held-back push (conflict) from a saved one and a failed one", () => {
    expect(interpretSync({ data: { ok: true, conflict: true, docUrl: "u", driveModifiedTime: "t" } })).toEqual({ kind: "conflict", docUrl: "u", driveModifiedTime: "t" });
    expect(interpretSync({ data: { ok: true, docId: "d", docUrl: "u", driveModifiedTime: "t", created: true } })).toEqual({ kind: "ok", docId: "d", docUrl: "u", driveModifiedTime: "t", created: true });
    expect(interpretSync({ error: "timed out" })).toEqual({ kind: "failed", why: "timed out" });
    expect(interpretSync({ data: { ok: false, error: "nope" } })).toEqual({ kind: "failed", why: "nope" });
    expect(interpretSync({ data: {} }).kind).toBe("failed");
  });
  it("keeps the sync time only when it is a real date", () => {
    const [a, b] = cleanSops([{ googleDocSyncedAt: "2026-12-16T10:00:00.000Z" }, { googleDocSyncedAt: "yesterday" }])!;
    expect(a.googleDocSyncedAt).toBe("2026-12-16T10:00:00.000Z");
    expect(b).not.toHaveProperty("googleDocSyncedAt");
  });
});
