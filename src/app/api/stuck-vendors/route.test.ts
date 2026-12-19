import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const callAppsScriptOrThrow = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));
vi.mock("@/lib/appsScript", () => ({ callAppsScriptOrThrow: (...a: unknown[]) => callAppsScriptOrThrow(...a) }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new NextRequest("http://x/api/stuck-vendors", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("COMPANION_WRITES_ENABLED", "true");
  callAppsScriptOrThrow.mockResolvedValue({ ok: true });
});

// Security audit 29: the server no longer adds confirm:true by itself.
describe("/api/stuck-vendors forget", () => {
  it("refuses a forget without the browser's confirm", async () => {
    expect((await post({ expId: "E1" })).status).toBe(400);
    expect((await post({ expId: "E1", confirm: "true" })).status).toBe(400);
    expect(callAppsScriptOrThrow).not.toHaveBeenCalled();
  });

  it("forwards a confirmed forget", async () => {
    expect((await post({ expId: "E1", confirm: true })).status).toBe(200);
    expect(callAppsScriptOrThrow.mock.calls[0][0]).toEqual({ action: "forgetStuckBill", expId: "E1", confirm: true });
  });

  it("links a vendor without a confirm", async () => {
    expect((await post({ expId: "E1", linkAccountId: "A1" })).status).toBe(200);
    expect(callAppsScriptOrThrow.mock.calls[0][0].action).toBe("linkVendor");
  });
});

describe("/api/stuck-vendors with writes off", () => {
  it("refuses a forget and a link, and never calls Apps Script", async () => {
    vi.stubEnv("COMPANION_WRITES_ENABLED", "false");
    expect((await post({ expId: "E1", confirm: true })).status).toBe(409);
    expect((await post({ expId: "E1", linkAccountId: "A1" })).status).toBe(409);
    expect(callAppsScriptOrThrow).not.toHaveBeenCalled();
  });
});
