import { describe, expect, it } from "vitest";

import { mayRenameTool, pickToolFields } from "./toolsApiRules";

describe("pickToolFields", () => {
  it("keeps the known keys and drops the rest", () => {
    expect(pickToolFields({ name: "Saw", location: "j1", toolId: "x", secret: "y", photoLink: "z" })).toEqual({
      name: "Saw",
      location: "j1",
    });
  });
  it("keeps an empty string (a cleared cell) and drops null", () => {
    expect(pickToolFields({ serial: "", name: null })).toEqual({ serial: "" });
  });
  it("copes with junk", () => {
    expect(pickToolFields(null)).toEqual({});
    expect(pickToolFields("x")).toEqual({});
    expect(pickToolFields([1])).toEqual({});
  });
});

describe("mayRenameTool", () => {
  it("is office and admin only", () => {
    expect(mayRenameTool("admin")).toBe(true);
    expect(mayRenameTool("office")).toBe(true);
    expect(mayRenameTool("lead")).toBe(false);
    expect(mayRenameTool("field")).toBe(false);
    expect(mayRenameTool(undefined)).toBe(false);
  });
});
