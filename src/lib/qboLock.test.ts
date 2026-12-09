import { beforeEach, describe, expect, it, vi } from "vitest";

const pave = vi.fn();
const pageAll = vi.fn();
vi.mock("@/lib/jobtread", () => ({
  pave: (...a: unknown[]) => pave(...a),
  pageAll: (...a: unknown[]) => pageAll(...a),
}));

import { leavesOffJob, liveBillRefusal, qboLock, requireLiveBill } from "./qboLock";

beforeEach(() => {
  vi.clearAllMocks();
  pave.mockResolvedValue({ document: { id: "d1", qboId: null } });
  pageAll.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
});

describe("qboLock with costItemIds", () => {
  it("passes lines that sit on an unpushed document", async () => {
    expect(await qboLock({} as never, { docId: "d1", costItemIds: ["c1", "c2"] })).toBeNull();
  });

  it("refuses a line from another document, before reading the lock", async () => {
    const r = await qboLock({} as never, { docId: "d1", costItemIds: ["c1", "c9"] });
    expect(r?.status).toBe(400);
    expect((await r!.json()).error).toContain("c9");
    expect(pave).not.toHaveBeenCalled();
  });

  it("requires docId when lines are named", async () => {
    expect((await qboLock({} as never, { costItemIds: ["c1"] }))?.status).toBe(400);
  });

  it("fails closed when the lines cannot be read", async () => {
    pageAll.mockRejectedValue(new Error("down"));
    expect((await qboLock({} as never, { docId: "d1", costItemIds: ["c1"] }))?.status).toBe(502);
  });

  it("still locks a pushed document whose lines all match", async () => {
    pave.mockResolvedValue({ document: { id: "d1", qboId: "77" } });
    expect((await qboLock({} as never, { docId: "d1", costItemIds: ["c1"] }))?.status).toBe(409);
  });
});

describe("billOnly (security audit 13)", () => {
  const doc = (d: Record<string, unknown>) => pave.mockResolvedValue({ document: { id: "d1", qboId: null, ...d } });

  it("passes a draft vendor bill", async () => {
    doc({ type: "vendorBill", status: "draft" });
    expect(await qboLock({} as never, { docId: "d1", billOnly: true })).toBeNull();
  });

  it("refuses a client invoice id and a voided bill", async () => {
    doc({ type: "customerInvoice", status: "draft" });
    expect((await qboLock({} as never, { docId: "d1", billOnly: true }))?.status).toBe(409);
    doc({ type: "vendorBill", status: "denied" });
    const r = await qboLock({} as never, { docId: "d1", billOnly: true });
    expect(r?.status).toBe(409);
    expect((await r!.json()).error).toContain("void");
  });

  it("refuses a document whose type can't be read", async () => {
    doc({});
    expect((await qboLock({} as never, { docId: "d1", billOnly: true }))?.status).toBe(409);
  });

  it("stays fail-closed: an unreadable document is a 502", async () => {
    pave.mockRejectedValue(new Error("down"));
    expect((await qboLock({} as never, { docId: "d1", billOnly: true }))?.status).toBe(502);
    expect((await requireLiveBill({} as never, { docId: "d1" }))?.status).toBe(502);
  });

  it("leaves a route without billOnly as it was", async () => {
    doc({ type: "customerInvoice", status: "approved" });
    expect(await qboLock({} as never, { docId: "d1" })).toBeNull();
  });

  it("requireLiveBill skips the QuickBooks test but keeps the bill test", async () => {
    doc({ type: "vendorBill", status: "approved", qboId: "77" });
    expect(await requireLiveBill({} as never, { docId: "d1" })).toBeNull();
    doc({ type: "vendorBill", status: "denied" });
    expect((await requireLiveBill({} as never, { docId: "d1" }))?.status).toBe(409);
  });

  it("liveBillRefusal names each case", () => {
    expect(liveBillRefusal({ type: "vendorBill", status: "pending" })).toBeNull();
    expect(liveBillRefusal({ type: "vendorOrder", status: "draft" })).toContain("not a vendor bill");
    expect(liveBillRefusal({ type: "vendorBill", status: "denied" })).toContain("void");
  });
});

describe("leavesOffJob (security audit 15)", () => {
  it("names a cost code that is not on the job", async () => {
    pageAll.mockResolvedValue([{ id: "j1" }]);
    expect(await leavesOffJob({} as never, { docId: "d1" }, ["j1", "j9", "j1"])).toEqual(["j9"]);
    expect(await leavesOffJob({} as never, { jobId: "job1" }, ["j1"])).toEqual([]);
  });

  it("reads the bill's job, or the named job", async () => {
    pageAll.mockResolvedValue([]);
    await leavesOffJob({} as never, { docId: "d1" }, ["j1"]);
    const byDoc = pageAll.mock.calls[0][1];
    expect(byDoc.query({}).document.$.id).toBe("d1");
    expect(byDoc.pick({ document: { job: { costItems: "X" } } })).toBe("X");
    await leavesOffJob({} as never, { jobId: "job1" }, ["j1"]);
    const byJob = pageAll.mock.calls[1][1];
    expect(byJob.query({}).job.$.id).toBe("job1");
  });

  it("needs no read for no cost codes, and fails closed on a read error", async () => {
    expect(await leavesOffJob({} as never, { docId: "d1" }, [])).toEqual([]);
    expect(pageAll).not.toHaveBeenCalled();
    pageAll.mockRejectedValue(new Error("down"));
    expect(await leavesOffJob({} as never, { docId: "d1" }, ["j1"])).toBeNull();
  });
});
