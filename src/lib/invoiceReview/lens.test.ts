import { describe, expect, it } from "vitest";

import { splitItems } from "@/lib/attentionTriage";

import { LENS_TIER, lensOf } from "./lens";
import type { Finding } from "./types";

const f = (severity: string, extra: Partial<Finding> = {}) => ({ key: Math.random().toString(), severity, ...extra }) as Finding;

describe("Checks page lists and Needs attention tiers agree", () => {
  it("counts each list once, and set-aside not at all", () => {
    const findings = [
      f("error"),
      f("error", { disposition: { verdict: "needs-human" } as Finding["disposition"] }),
      f("info"),
      f("warning", { disposition: { verdict: "probably-fine" } as Finding["disposition"] }),
      f("error", { disposition: { verdict: "probably-fine", stale: true } as Finding["disposition"] }),
      f("error", { suppressedBy: { reason: "x", by: "o", at: "", scope: "finding" } }),
    ];
    const lenses = findings.map(lensOf);
    const count = (l: string) => lenses.filter((x) => x === l).length;
    const items = findings.flatMap((x) => {
      const l = lensOf(x);
      return l === "set-aside" ? [] : [{ source: "invoice-review", severity: x.severity, ageDays: 99, tier: LENS_TIER[l] }];
    });
    expect(splitItems(items)).toEqual({ urgent: count("fix"), review: count("look"), housekeeping: count("fine") });
    expect(count("fix")).toBe(2);
    expect(count("look")).toBe(2);
    expect(count("fine")).toBe(1);
  });
});
