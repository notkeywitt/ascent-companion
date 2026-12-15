import { describe, expect, it } from "vitest";
import { _isInvoicedToClient, _isOnLiveInvoice } from "./unbilled";

const on = (...statuses: string[]) => ({
  referencedDocuments: { nodes: statuses.map((status) => ({ type: "customerInvoice", status })) },
});

describe("_isOnLiveInvoice", () => {
  it("frees a bill whose only invoice is void, so the builder can bill it again", () => {
    expect(_isInvoicedToClient(on("denied"))).toBe(true);
    expect(_isOnLiveInvoice(on("denied"))).toBe(false);
  });

  it("still counts the re-issue next to the void", () => {
    expect(_isOnLiveInvoice(on("denied", "pending"))).toBe(true);
    expect(_isOnLiveInvoice(on("approved"))).toBe(true);
  });

  it("a draft is not billed", () => {
    expect(_isOnLiveInvoice(on("draft"))).toBe(false);
    expect(_isOnLiveInvoice({})).toBe(false);
  });
});
