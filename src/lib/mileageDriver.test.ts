import { describe, expect, it } from "vitest";

import { logDriver } from "./mileageDriver";

describe("logDriver", () => {
  it("lets office and admin name the driver", () => {
    expect(logDriver("office", " Sam ", "Olive")).toBe("Sam");
    expect(logDriver("admin", "Sam", "")).toBe("Sam");
    expect(logDriver("admin", undefined, "")).toBe("");
  });
  it("makes everyone else the signed-in person", () => {
    expect(logDriver("field", "Sam", "Olive")).toBe("Olive");
    expect(logDriver("lead", "Sam", "")).toBe("");
    expect(logDriver(undefined, "Sam", "Olive")).toBe("Olive");
  });
});
