import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getTimeEntryOwner = vi.fn();
const getTimeEntryJournalSnapshot = vi.fn();
const after = vi.fn();

vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (fn: unknown) => after(fn),
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { email: "me@x", role: "field" } }) }));
vi.mock("@/lib/jobtread", () => ({
  createTimeEntry: vi.fn(),
  updateTimeEntry: vi.fn(),
  deleteTimeEntry: vi.fn(),
  getTimeEntryJournalSnapshot: (...a: unknown[]) => getTimeEntryJournalSnapshot(...a),
  getTimeEntryOwner: (...a: unknown[]) => getTimeEntryOwner(...a),
  getTimeEntrySpan: vi.fn(),
  orgLocalToJtIso: (s: string) => (s ? `${s}.000Z` : ""),
}));
vi.mock("@/lib/config", () => ({ getPaveConfig: () => ({}), hasGrant: () => true, writesEnabled: () => true }));
vi.mock("@/lib/appsScript", () => ({ callAppsScript: vi.fn() }));
vi.mock("@/lib/employeeClock", () => ({ blockingClock: vi.fn(), readOpenClock: vi.fn(), readRunningClocks: vi.fn() }));
vi.mock("@/lib/actingAs", () => ({
  resolveTimeIdentity: async () => ({
    ok: true,
    identity: { jtUserId: "ME", name: "Me", subjectEmail: "me@x", email: "me@x", role: "field", acting: false },
  }),
}));
vi.mock("@/lib/financialJournal", () => ({ openJournal: vi.fn() }));
vi.mock("@/lib/timeSync", () => ({ markWorkedDeleted: vi.fn() }));

import { POST } from "./route";

const out = () =>
  POST(
    new NextRequest("http://x/api/employee-time/clock", {
      method: "POST",
      body: JSON.stringify({
        op: "out",
        entryId: "te1",
        startTime: "2026-11-28T07:00",
        endTime: "2026-11-28T15:00",
        note: "framing",
      }),
    }),
  );

const open = { id: "te1", startedAt: "s", endedAt: null, minutes: 0, isApproved: false };

beforeEach(() => {
  vi.clearAllMocks();
  getTimeEntryOwner.mockResolvedValue("ME");
  getTimeEntryJournalSnapshot.mockResolvedValue(open);
});

describe("clock out", () => {
  it("accepts your own running, unapproved entry", async () => {
    const r = await out();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, accepted: true, jtEntryId: "te1" });
    expect(after).toHaveBeenCalledOnce();
  });

  it("refuses someone else's entry", async () => {
    getTimeEntryOwner.mockResolvedValue("DAN");
    expect((await out()).status).toBe(403);
    expect(after).not.toHaveBeenCalled();
  });

  it("refuses an entry already clocked out, or approved", async () => {
    getTimeEntryJournalSnapshot.mockResolvedValue({ ...open, isApproved: true });
    expect((await out()).status).toBe(409);
    expect(after).not.toHaveBeenCalled();
  });

  it("answers a retry of an entry already clocked out without filing it twice", async () => {
    getTimeEntryJournalSnapshot.mockResolvedValue({ ...open, endedAt: "e" });
    const r = await out();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ alreadyClosed: true });
    expect(after).not.toHaveBeenCalled();
  });

  it("refuses when the entry is gone or can't be read", async () => {
    getTimeEntryJournalSnapshot.mockResolvedValue(null);
    getTimeEntryOwner.mockResolvedValue(null);
    expect((await out()).status).toBe(404);
    getTimeEntryOwner.mockResolvedValue("ME");
    getTimeEntryOwner.mockRejectedValue(new Error("down"));
    expect((await out()).status).toBe(502);
    expect(after).not.toHaveBeenCalled();
  });
});
