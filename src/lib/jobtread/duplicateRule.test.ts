/**
 * THE DUPLICATE RULE, one rule in both repos (QBO_MONEY_AUDIT 2.8). Appscript
 * `_jtDuplicateBlocks` is checked against the same cases in
 * scripts/check-jt-writes.mjs.
 *
 * The cases are the audit's own: Rendon INV-11d575d0 and Preferred Plumbing
 * INV-acee8612 were walked to void (so they are in QuickBooks) and then
 * captured again — which put them in QuickBooks twice.
 */
import { describe, expect, it } from "vitest";

import { externalIdWithSuffix } from "../externalId";
import { duplicateBlocks, isVoidedInQuickBooks, pickDuplicateMatch } from "./billIngestion";
import { cloneExternalId } from "../billClone";
import { buybackExternalIdFor } from "./sunsetStatements";
import { sunsetCreditExternalId } from "./billIngestion";

describe("duplicateBlocks", () => {
  it("a live bill blocks, whatever its status", () => {
    for (const status of ["draft", "pending", "approved"]) expect(duplicateBlocks({ status })).toBe(true);
  });
  it("a voided bill still in QuickBooks blocks (the Rendon / Preferred Plumbing case)", () => {
    expect(duplicateBlocks({ status: "denied", qboId: "46922" })).toBe(true);
    expect(duplicateBlocks({ status: "denied", qboId: "purchase:48733" })).toBe(true);
  });
  it("a voided bill that never reached QuickBooks does not block", () => {
    expect(duplicateBlocks({ status: "denied", qboId: null })).toBe(false);
    expect(duplicateBlocks({ status: "denied", qboId: "" })).toBe(false);
  });
});

describe("pickDuplicateMatch", () => {
  const live = { id: "L", status: "draft", qboId: "" };
  const voidedQbo = { id: "V", status: "denied", qboId: "46922" };
  const voidedClean = { id: "C", status: "denied", qboId: "" };
  it("prefers the live copy, which may be adopted", () => {
    expect(pickDuplicateMatch([voidedQbo, live])?.id).toBe("L");
  });
  it("returns the voided QuickBooks copy when there is nothing live — the review case", () => {
    const m = pickDuplicateMatch([voidedClean, voidedQbo]);
    expect(m?.id).toBe("V");
    expect(isVoidedInQuickBooks(m)).toBe(true);
  });
  it("finds nothing when only clean voided copies exist", () => {
    expect(pickDuplicateMatch([voidedClean])).toBeNull();
    expect(pickDuplicateMatch([])).toBeNull();
    expect(isVoidedInQuickBooks(null)).toBe(false);
  });
});

describe("externalId suffixes stay inside 32 characters (both repos)", () => {
  const long = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"; // 36
  it("keeps the whole suffix and cuts the base", () => {
    expect(externalIdWithSuffix(long, "-CR")).toHaveLength(32);
    expect(externalIdWithSuffix(long, "-CR").endsWith("-CR")).toBe(true);
    expect(externalIdWithSuffix(" 724560 ", "-B")).toBe("724560-B");
  });
  it("every suffix helper uses it", () => {
    expect(sunsetCreditExternalId(long)).toBe(externalIdWithSuffix(long, "-CR"));
    expect(cloneExternalId({ id: "x", externalId: long })).toBe(externalIdWithSuffix(long, "-B"));
    expect(buybackExternalIdFor(long, "22Pdoc")).toBe(externalIdWithSuffix(long, "-BB"));
    expect(sunsetCreditExternalId("713471")).toBe("713471-CR");
  });
});
