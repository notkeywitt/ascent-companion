import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeStuck,
  dropStuck,
  getStuck,
  isStale,
  loadStuck,
  mergeStuck,
  nextAfter,
  openStuck,
  showStuck,
  type HeldBill,
  type NeverBill,
} from "./stuckBills";

const held = (expId: string): HeldBill => ({ kind: "held", expId, vendor: "V", amount: 1, date: "", driveUrl: "" });
const never = (expId: string): NeverBill => ({
  kind: "never",
  expId,
  vendor: "V",
  vendorId: "",
  amount: 1,
  date: "",
  status: "Needs Review",
  projectId: "",
  projectName: "",
  customerName: "",
  jtJobId: "",
  billingMonth: null,
  billingYear: null,
  driveUrl: "",
  paymentReceipt: false,
  lines: [],
});

describe("mergeStuck", () => {
  it("lists held first, then never-pushed, each expId once", () => {
    const all = mergeStuck([held("A"), held("B")], [never("B"), never("C")]);
    expect(all.map((b) => `${b.kind}:${b.expId}`)).toEqual(["held:A", "held:B", "never:C"]);
  });
  it("treats a list not loaded as empty", () => {
    expect(mergeStuck(null, [never("C")]).map((b) => b.expId)).toEqual(["C"]);
  });
});

describe("nextAfter (auto-advance once a bill is fixed)", () => {
  it("moves to the next bill", () => expect(nextAfter(["A", "B", "C"], "B")).toBe("C"));
  it("moves back from the last bill", () => expect(nextAfter(["A", "B", "C"], "C")).toBe("B"));
  it("closes when it was the only bill", () => expect(nextAfter(["A"], "A")).toBeNull());
  it("falls back to the first when the bill already left", () => expect(nextAfter(["A", "B"], "X")).toBe("A"));
});

describe("isStale", () => {
  it("reads the backend's already-in-JobTread answer", () => {
    expect(isStale("Bill already in JobTread")).toBe(true);
    expect(isStale("Network error")).toBe(false);
  });
});

describe("the store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    closeStuck();
  });

  it("opens, steps, and closes the pop-up", () => {
    openStuck("B", ["A", "B"]);
    expect(getStuck().open).toEqual({ expId: "B", only: ["A", "B"] });
    showStuck("A");
    expect(getStuck().open?.expId).toBe("A");
    closeStuck();
    expect(getStuck().open).toBeNull();
  });

  it("loads only the lists this person may see, then drops a fixed bill and re-reads the count", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, items: [{ expId: "A" }, { expId: "B" }] }) }));
    const dispatched: string[] = [];
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { dispatchEvent: (e: Event) => dispatched.push(e.type) });
    vi.stubGlobal("sessionStorage", { removeItem: () => {} });

    await loadStuck({ held: true, never: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["/api/needs-project", { cache: "no-store" }]);
    expect(getStuck().held?.map((b) => b.expId)).toEqual(["A", "B"]);
    expect(getStuck().never).toEqual([]);

    dropStuck("A");
    expect(getStuck().held?.map((b) => b.expId)).toEqual(["B"]);
    expect(dispatched).toEqual(["attention:changed"]);
  });

  it("keeps the last good list when a re-read fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ error: "Apps Script down" }) })));
    const before = getStuck().held;
    await loadStuck({ held: true, never: false });
    expect(getStuck().heldError).toBe("Apps Script down");
    expect(getStuck().held).toBe(before);
  });

  it("shares a read already running, and Refresh asks for a fresh copy", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, items: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    await Promise.all([loadStuck({ held: true, never: false }), loadStuck({ held: true, never: false })]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await loadStuck({ held: true, never: false }, true);
    expect(fetchMock.mock.calls[1]).toEqual(["/api/needs-project?refresh=1", { cache: "no-store" }]);
  });
});
