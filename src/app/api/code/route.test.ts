import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateLine = vi.fn();
const record = vi.fn();
const linesOffDocument = vi.fn();
const qboLock = vi.fn();

vi.mock("@/auth", () => ({ auth: async () => ({ user: { email: "a@b.c", role: "office" } }) }));
vi.mock("@/lib/jobtread", () => ({ updateLine: (...a: unknown[]) => updateLine(...a), clearJobCostCaches: () => {} }));
vi.mock("@/lib/config", () => ({ getPaveConfig: () => ({}), hasGrant: () => true, writesEnabled: () => true }));
vi.mock("@/lib/usage", () => ({ recordCoding: async () => {} }));
vi.mock("@/lib/financialJournal", () => ({ openJournal: async () => ({ record }) }));
vi.mock("@/lib/qboLock", () => ({
  linesOffDocument: (...a: unknown[]) => linesOffDocument(...a),
  qboLock: (...a: unknown[]) => qboLock(...a),
}));
vi.mock("@/db", () => ({ ensureDb: async () => {}, db: { insert: () => { throw new Error("no db"); } } }));
vi.mock("@/db/schema", () => ({ savedBills: {} }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/code", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  updateLine.mockResolvedValue(undefined);
  linesOffDocument.mockResolvedValue([]);
  qboLock.mockResolvedValue(null);
});

describe("/api/code", () => {
  it("saves a description-only edit, and the QuickBooks lock checks it", async () => {
    const r = await post({ docId: "d1", changes: [{ costItemId: "c1", description: "x" }] });
    expect(r.status).toBe(200);
    expect(updateLine).toHaveBeenCalledOnce();
    expect(qboLock).toHaveBeenCalledWith({}, { docId: "d1" });
  });

  it("refuses a save with no docId, or with a line from another bill", async () => {
    expect((await post({ changes: [{ costItemId: "c1", unitCost: 1 }] })).status).toBe(400);
    linesOffDocument.mockResolvedValue(["c9"]);
    expect((await post({ docId: "d1", changes: [{ costItemId: "c9", unitCost: 1 }] })).status).toBe(400);
    linesOffDocument.mockResolvedValue(null);
    expect((await post({ docId: "d1", changes: [{ costItemId: "c1", unitCost: 1 }] })).status).toBe(502);
    expect(updateLine).not.toHaveBeenCalled();
  });

  it("reports a half-failed save as not ok", async () => {
    updateLine.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("boom"));
    const j = await (
      await post({ docId: "d1", changes: [{ costItemId: "c1", unitCost: 1 }, { costItemId: "c2", unitCost: 2 }] })
    ).json();
    expect(j).toMatchObject({ ok: false, failed: 1, wrote: true });
    expect(j.error).toContain("boom");
  });

  it("logs each line's prior code by id when two lines share a name", async () => {
    await post({
      docId: "d1",
      changes: [{ costItemId: "c1", jobCostItemId: "j1" }, { costItemId: "c2", jobCostItemId: "j2" }],
      codingLog: [
        { line: "Lumber", costItemId: "c1", from: "A", to: "B" },
        { line: "Lumber", costItemId: "c2", from: "C", to: "D" },
      ],
    });
    expect(record.mock.calls.map((c) => c[0][0].before)).toEqual(["A", "C"]);
  });
});
