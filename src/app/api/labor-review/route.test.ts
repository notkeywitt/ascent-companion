import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateTimeEntry = vi.fn();
const snapshot = vi.fn();
const leavesOffJob = vi.fn();

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { email: "a@b.c", role: "office" } }) }));
vi.mock("@/lib/laborReport", () => ({ refileLaborReportAfterWrite: vi.fn(), ymOfJtInstant: () => "2026-11" }));
vi.mock("@/db", () => ({ db: {}, ensureDb: async () => {} }));
vi.mock("@/db/schema", () => ({ flaggedTimeEntries: {} }));
vi.mock("@/lib/jobtread", () => ({
  clearJobCostCaches: () => {},
  getJobBudget: vi.fn(),
  getJobCostDetail: vi.fn(),
  getJobHeaderInfo: vi.fn(),
  getJobTimeEntriesForMonth: vi.fn(),
  getTimeEntryJournalSnapshot: (...a: unknown[]) => snapshot(...a),
  updateTimeEntry: (...a: unknown[]) => updateTimeEntry(...a),
}));
vi.mock("@/lib/financialJournal", () => ({ openJournal: async () => ({ record: vi.fn() }) }));
vi.mock("@/lib/config", () => ({ getPaveConfig: () => ({}), hasGrant: () => true, writesEnabled: () => true }));
vi.mock("@/lib/qboLock", () => ({ leavesOffJob: (...a: unknown[]) => leavesOffJob(...a) }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/labor-review", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  updateTimeEntry.mockResolvedValue(undefined);
  snapshot.mockResolvedValue({ jobId: "job1", costItemId: "old", cost: 10, startedAt: "" });
  leavesOffJob.mockResolvedValue([]);
});

describe("/api/labor-review POST", () => {
  it("refuses changes or approvals that are not a list with a 400, not a crash", async () => {
    expect((await post({ changes: { id: "t1", costItemId: "j1" } })).status).toBe(400);
    expect((await post({ approvals: "t1" })).status).toBe(400);
    expect(updateTimeEntry).not.toHaveBeenCalled();
  });

  it("recodes onto a cost code of the entry's own job", async () => {
    const j = await (await post({ changes: [{ id: "t1", costItemId: "j1" }] })).json();
    expect(j.results).toEqual([{ id: "t1", ok: true }]);
    expect(leavesOffJob).toHaveBeenCalledWith({}, { jobId: "job1" }, ["j1"]);
  });

  it("refuses a cost code from another job, and fails closed when the job can't be read", async () => {
    leavesOffJob.mockResolvedValue(["j9"]);
    let j = await (await post({ changes: [{ id: "t1", costItemId: "j9" }] })).json();
    expect(j.results[0]).toMatchObject({ ok: false });
    snapshot.mockResolvedValue(null);
    j = await (await post({ changes: [{ id: "t1", costItemId: "j1" }] })).json();
    expect(j.results[0]).toMatchObject({ ok: false });
    leavesOffJob.mockResolvedValue(null);
    snapshot.mockResolvedValue({ jobId: "job1" });
    j = await (await post({ changes: [{ id: "t1", costItemId: "j1" }] })).json();
    expect(j.results[0]).toMatchObject({ ok: false });
    expect(updateTimeEntry).not.toHaveBeenCalled();
  });
});
