import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const callAppsScriptResponse = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/officeOnly", () => ({ requireOfficeOrAdmin: async () => null }));
vi.mock("@/lib/appsScript", () => ({
  callAppsScript: vi.fn(),
  callAppsScriptResponse: (...a: unknown[]) => callAppsScriptResponse(...a),
}));
vi.mock("@/lib/billJournal", () => ({ appsScriptWriteEvent: vi.fn() }));
vi.mock("@/lib/financialJournal", () => ({ openJournal: async () => ({ record: vi.fn() }) }));
vi.mock("@/lib/config", () => ({ writesEnabled: () => true }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/uncaptured", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  callAppsScriptResponse.mockResolvedValue(NextResponse.json({ ok: true }));
});

// Security audit 29: the server no longer adds confirm:true by itself.
describe("/api/uncaptured delete", () => {
  it("refuses a delete without the browser's confirm", async () => {
    expect((await post({ expId: "E1", delete: true })).status).toBe(400);
    expect(callAppsScriptResponse).not.toHaveBeenCalled();
  });

  it("forwards a confirmed delete", async () => {
    expect((await post({ expId: "E1", delete: true, confirm: true })).status).toBe(200);
    expect(callAppsScriptResponse.mock.calls[0][0]).toEqual({ action: "forgetStuckBill", expId: "E1", confirm: true });
  });
});
