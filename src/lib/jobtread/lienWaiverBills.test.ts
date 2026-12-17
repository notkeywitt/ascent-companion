import { describe, expect, it } from "vitest";
import { chunkIds, joinWaiverBills, newestPaymentByBill } from "./lienWaiverBills";

describe("chunkIds", () => {
  it("never makes a batch bigger than 100", () => {
    const ids = Array.from({ length: 250 }, (_, i) => `id${i}`);
    expect(chunkIds(ids).map((c) => c.length)).toEqual([100, 100, 50]);
    expect(chunkIds(ids).flat()).toEqual(ids);
  });
  it("keeps exactly 100 in one batch and an empty list in none", () => {
    expect(chunkIds(Array.from({ length: 100 }, (_, i) => i))).toHaveLength(1);
    expect(chunkIds([])).toEqual([]);
  });
});

describe("two-phase join", () => {
  it("takes the newest payment date per bill", () => {
    const m = newestPaymentByBill([
      { document: { id: "a" }, payment: { paidAt: "2026-11-02T10:00:00Z" } },
      { document: { id: "a" }, payment: { paidAt: "2026-12-01T10:00:00Z" } },
      { document: { id: "b" }, payment: { paidAt: null } },
      { document: null, payment: { paidAt: "2026-12-09" } },
    ]);
    expect(m.get("a")).toBe("2026-12-01");
    expect(m.has("b")).toBe(false);
    expect(m.size).toBe(1);
  });
  it("joins by bill id, leaves out void bills, and blanks a bill with no payment", () => {
    const rows = joinWaiverBills(
      [
        { id: "a", number: 5, status: "approved", cost: 100, issueDate: "2026-12-01T00:00:00Z", account: { id: "v", name: "Sage" }, job: { id: "j", name: "Barn" } },
        { id: "b", status: "denied" },
        { id: "c", status: "pending" },
      ],
      new Map([["a", "2026-12-05"]]),
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "c"]);
    expect(rows[0]).toMatchObject({ paidOn: "2026-12-05", issueDate: "2026-12-01", vendorName: "Sage", cost: 100 });
    expect(rows[1].paidOn).toBe("");
  });
});
