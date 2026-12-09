import { describe, expect, it } from "vitest";

import { canSeeKind, kindHref, kindLabel } from "./attentionKinds";

describe("warning kinds", () => {
  const office = (v: string) => ["time-sync", "payments"].includes(v);

  it("shows a kind only to a reader with its page's view; admin sees every kind", () => {
    expect(canSeeKind("time-sync", office, false)).toBe(true);
    expect(canSeeKind("invoice-review", office, false)).toBe(false);
    expect(canSeeKind("invoice-review", () => false, true)).toBe(true);
    expect(canSeeKind("some-new-source", office, false)).toBe(false);
    expect(canSeeKind("some-new-source", () => false, true)).toBe(true);
  });

  it("never makes a row of reminders or announcement dismissals", () => {
    expect(canSeeKind("reminders", () => true, true)).toBe(false);
    expect(canSeeKind("notices", () => true, true)).toBe(false);
  });

  it("opens the page that lists the items, else the warnings page for the kind", () => {
    expect(kindHref("invoice-review", ["2026-10", "2026-11"])).toBe("/invoice-review?ym=2026-11");
    expect(kindHref("time-sync", [""])).toBe("/payroll?section=sync");
    expect(kindHref("flagged-bills", [""])).toBe("/attention?source=flagged-bills");
    expect(kindLabel("supplies")).toBe("Supplies running low");
    expect(kindLabel("mystery")).toBe("mystery");
  });
});
