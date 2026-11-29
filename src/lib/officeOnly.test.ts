import { describe, expect, it, vi } from "vitest";

let role = "";
vi.mock("@/auth", () => ({ auth: async () => ({ user: { email: "a@b.c", role } }) }));

import { requireOfficeOrAdmin } from "./officeOnly";

describe("requireOfficeOrAdmin", () => {
  it("lets office and admin through", async () => {
    for (role of ["office", "admin"]) expect(await requireOfficeOrAdmin()).toBeNull();
  });

  it("refuses every other role with 403, whatever views they hold", async () => {
    for (role of ["lead", "field", ""]) expect((await requireOfficeOrAdmin())?.status).toBe(403);
  });
});
