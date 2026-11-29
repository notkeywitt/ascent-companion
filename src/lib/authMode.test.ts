import { afterEach, describe, expect, it, vi } from "vitest";

import { noAuthConfigured } from "./authMode";

// Finding H-4: a deployment with no Google config must refuse, never open.
describe("noAuthConfigured", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens only under next dev with no Google config", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUTH_GOOGLE_ID", "");
    expect(noAuthConfigured()).toBe(true);
  });

  it("stays closed in production even with no Google config", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_GOOGLE_ID", "");
    expect(noAuthConfigured()).toBe(false);
  });

  it("stays closed when Google sign-in is configured", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUTH_GOOGLE_ID", "id");
    expect(noAuthConfigured()).toBe(false);
  });
});
