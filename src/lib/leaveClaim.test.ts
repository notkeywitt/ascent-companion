import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A real (in-memory) companion DB, so the claim is a real conditional UPDATE.
process.env.DATABASE_URL = "file::memory:";

const createTimeEntry = vi.fn();
const deleteTimeEntry = vi.fn();

vi.mock("@/lib/config", async (orig) => ({
  ...(await orig<typeof import("@/lib/config")>()),
  writesEnabled: () => true,
  hasGrant: () => true,
  getPaveConfig: () => ({}),
}));
vi.mock("@/lib/jobtread", () => ({
  createTimeEntry: (...a: unknown[]) => createTimeEntry(...a),
  deleteTimeEntry: (...a: unknown[]) => deleteTimeEntry(...a),
  getUserTimeEntries: async () => [],
  jtIsoToOrgLocal: (s: string) => s,
  orgLocalToJtIso: (s: string) => `${s}.000Z`,
}));
// The roster read fails, so the pay type falls back to the by-leave default.
vi.mock("@/lib/appsScript", () => ({ callAppsScriptOrThrow: async () => { throw new Error("offline"); } }));

import { db, ensureDb } from "@/db";
import { leaveRequests, leaveTransactions } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  CLAIM_STALE_MS,
  createLeaveRequest,
  decideLeaveRequest,
  deleteLeaveRequest,
  leavePostState,
  listUnsyncedLeave,
  repostLeaveRequest,
  retryLeavePost,
} from "./leaveService";

/** createTimeEntry that takes a moment, so two callers overlap. */
function slowPost() {
  let n = 0;
  createTimeEntry.mockImplementation(async () => {
    await new Promise((r) => setTimeout(r, 20));
    return { id: `te-${++n}` };
  });
}

async function newRequest() {
  const { id } = await createLeaveRequest({
    employeeId: "E1",
    jtUserId: "U1",
    leaveType: "pto",
    startDate: "2026-12-01",
    endDate: "2026-12-01",
    hours: 8,
    note: "",
    actor: "e@x",
  });
  return id;
}

const takenRows = async (id: number) =>
  (await db.select().from(leaveTransactions).where(eq(leaveTransactions.note, `request #${id}`))).length;

beforeAll(async () => {
  await ensureDb();
});
beforeEach(() => {
  createTimeEntry.mockReset();
  deleteTimeEntry.mockReset();
  slowPost();
});

describe("leave approve / repost claim", () => {
  it("two concurrent approves write one ledger row and one JobTread entry", async () => {
    const id = await newRequest();
    const [a, b] = await Promise.all([
      decideLeaveRequest({ id, approve: true, actor: "o@x" }),
      decideLeaveRequest({ id, approve: true, actor: "o@x" }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(createTimeEntry).toHaveBeenCalledTimes(1);
    expect(await takenRows(id)).toBe(1);
    const [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    expect(row.status).toBe("approved");
    expect(row.jtEntryId).toBe("te-1");
  });

  it("concurrent repost + retry post once, and a failed post releases the claim", async () => {
    const id = await newRequest();
    createTimeEntry.mockRejectedValueOnce(new Error("JobTread down"));
    const first = await decideLeaveRequest({ id, approve: true, actor: "o@x" });
    expect(first).toMatchObject({ ok: true, jtPosted: false });
    let [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    expect(row.jtEntryId).toBe(""); // released, so it can be retried

    createTimeEntry.mockClear();
    slowPost();
    const [r1, r2] = await Promise.all([repostLeaveRequest({ id, actor: "o@x" }), retryLeavePost(id)]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    expect(createTimeEntry).toHaveBeenCalledTimes(1);
    [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    expect(row.jtEntryId).toBe("te-1");
    expect(await takenRows(id)).toBe(1);
  });
});

/** An approved request whose post claim was taken `ageMs` ago and never released. */
async function claimedRequest(ageMs: number) {
  const id = await newRequest();
  createTimeEntry.mockRejectedValueOnce(new Error("down")); // approved, not posted
  await decideLeaveRequest({ id, approve: true, actor: "o@x" });
  const token = `claim:${new Date(Date.now() - ageMs).toISOString()}`;
  await db.update(leaveRequests).set({ jtEntryId: token }).where(eq(leaveRequests.id, id));
  return { id, token };
}
const ACTIVE = 60_000;
const EXPIRED = CLAIM_STALE_MS + 60_000;

describe("active vs expired post claims", () => {
  it("reads a jtEntryId as unposted, active, expired or posted", () => {
    const now = Date.parse("2026-11-28T12:00:00.000Z");
    expect(leavePostState("", now)).toBe("unposted");
    expect(leavePostState("22Pabc", now)).toBe("posted");
    expect(leavePostState("claim:2026-11-28T11:59:00.000Z", now)).toBe("active-claim");
    expect(leavePostState("claim:2026-11-28T11:00:00.000Z", now)).toBe("expired-claim");
    expect(leavePostState("claim:garbage", now)).toBe("expired-claim");
  });

  it("lists an expired claim for retry, as not posted, and hides an active one", async () => {
    const active = await claimedRequest(ACTIVE);
    const expired = await claimedRequest(EXPIRED);
    const rows = await listUnsyncedLeave();
    expect(rows.find((r) => r.id === active.id)).toBeUndefined();
    expect(rows.find((r) => r.id === expired.id)).toMatchObject({ jtEntryId: "" });
  });

  it("repost takes over an expired claim; repost and retry refuse an active one", async () => {
    const active = await claimedRequest(ACTIVE);
    const expired = await claimedRequest(EXPIRED);
    createTimeEntry.mockClear();
    expect(await retryLeavePost(active.id)).toMatchObject({ ok: false });
    expect(await repostLeaveRequest({ id: active.id, actor: "o@x" })).toMatchObject({ ok: false });
    expect(await repostLeaveRequest({ id: expired.id, actor: "o@x" })).toMatchObject({ ok: true, jtPosted: true });
    expect(createTimeEntry).toHaveBeenCalledTimes(1);
    const [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, expired.id));
    expect(row.jtEntryId).toBe("te-1");
  });

  it("refuses to delete during an active claim", async () => {
    const { id, token } = await claimedRequest(ACTIVE);
    expect(await deleteLeaveRequest({ id, actor: "o@x" })).toMatchObject({ ok: false });
    const [row] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    expect(row.jtEntryId).toBe(token);
    expect(await takenRows(id)).toBe(1);
  });

  it("deletes over an expired claim as not posted, never sending the token to JobTread", async () => {
    const { id } = await claimedRequest(EXPIRED);
    expect(await deleteLeaveRequest({ id, actor: "o@x" })).toMatchObject({ ok: true, jtDeleted: false });
    expect(deleteTimeEntry).not.toHaveBeenCalled();
    expect(await db.select().from(leaveRequests).where(eq(leaveRequests.id, id))).toHaveLength(0);
    expect(await takenRows(id)).toBe(0);
  });
});
