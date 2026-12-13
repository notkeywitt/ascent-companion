import { describe, expect, it } from "vitest";

import {
  OWNER_GROUPS,
  OWNER_TODOS,
  STATUS_ASK,
  isOwnerTodoName,
  linkFromDescription,
  matchKey,
  mergeOwnerTodos,
  ownerStatusText,
  ownerTodoName,
  todoDescription,
  type OwnerTodoItem,
} from "./ownerTodos";

const item = (id: string, title: string, extra: Partial<OwnerTodoItem> = {}): OwnerTodoItem => ({
  id,
  title,
  group: "This week",
  added: "2026-12-13",
  source: "test",
  ...extra,
});

describe("the repo list", () => {
  it("has unique ids and titles, each in a known group", () => {
    expect(new Set(OWNER_TODOS.map((i) => i.id)).size).toBe(OWNER_TODOS.length);
    expect(new Set(OWNER_TODOS.map((i) => matchKey(i.title))).size).toBe(OWNER_TODOS.length);
    for (const i of OWNER_TODOS) {
      expect(OWNER_GROUPS).toContain(i.group);
      expect(i.added).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (i.done) expect(i.done).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("matching to-dos by name", () => {
  it("ignores the prefix, case, spacing and a closing full stop", () => {
    expect(matchKey("Owner:  Unpublish the  Project Database.")).toBe(matchKey("unpublish the project database"));
    expect(isOwnerTodoName("owner: x")).toBe(true);
    expect(isOwnerTodoName("Cleanup: x")).toBe(false);
    expect(ownerTodoName(" Do it ")).toBe("Owner: Do it");
  });

  it("joins a repo item to its to-do and takes the tick from JobTread", () => {
    const rows = mergeOwnerTodos(
      [item("a", "Do A"), item("b", "Do B")],
      [{ id: "t1", name: "Owner: do a", description: "", done: true }],
    );
    expect(rows.map((r) => [r.key, r.todo?.id, r.checked])).toEqual([
      ["item:a", "t1", true],
      ["item:b", undefined, false],
    ]);
  });

  it("prefers an open to-do when two share a name", () => {
    const rows = mergeOwnerTodos(
      [item("a", "Do A")],
      [
        { id: "t1", name: "Owner: Do A", description: "", done: true },
        { id: "t2", name: "Owner: Do A", description: "", done: false },
      ],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].todo?.id).toBe("t2");
    expect(rows[0].checked).toBe(false);
  });

  it("puts a hand-added to-do under Other, with the link from its description", () => {
    const rows = mergeOwnerTodos([], [
      { id: "t9", name: "Owner: Call the bank", description: "see https://example.com/x then call", done: false },
      { id: "t8", name: "Order lumber", description: "", done: false },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Call the bank", group: "Other", links: [{ url: "https://example.com/x" }] });
  });

  it("folds a repo item marked done, unless JobTread has it open again", () => {
    const done = item("a", "Do A", { done: "2026-12-14" });
    expect(mergeOwnerTodos([done], [])[0]).toMatchObject({ checked: true, archived: true });
    const reopened = mergeOwnerTodos([done], [{ id: "t1", name: "Owner: Do A", description: "", done: false }])[0];
    expect(reopened).toMatchObject({ checked: false, archived: false });
  });
});

describe("helpers", () => {
  it("finds the first web address", () => {
    expect(linkFromDescription("Drive: https://drive.google.com/a?b=1 and more")).toBe("https://drive.google.com/a?b=1");
    expect(linkFromDescription("no link")).toBeNull();
  });

  it("writes the note and links into a new to-do's description", () => {
    expect(
      todoDescription(
        { note: "Short note.", links: [{ label: "Vendors", url: "/vendors" }, { label: "Sheet", url: "https://x.test/s" }] },
        "https://app.test",
      ),
    ).toBe("Short note.\nVendors: https://app.test/vendors\nSheet: https://x.test/s");
  });
});

describe("the status for Claude", () => {
  it("lists every item, the done ones with their date, and ends with the ask", () => {
    const rows = mergeOwnerTodos(
      [item("a", "Do A"), item("b", "Do B", { done: "2026-12-14" }), item("c", "Do C"), item("d", "Do D", { group: "Bills and billing" })],
      [
        { id: "t1", name: "Owner: Do A", description: "", done: true },
        { id: "t3", name: "Owner: Do C", description: "", done: false },
      ],
    );
    expect(ownerStatusText(rows, "2026-12-15").split("\n")).toEqual([
      "Owner to-dos — status as of Dec 15, 2026 (2 of 4 done)",
      "[x] Do A (done in JobTread)",
      "[ ] Do C",
      "[ ] Do D (not in JobTread yet)",
      "[x] Do B (done Dec 14, 2026)",
      STATUS_ASK,
    ]);
  });
});
