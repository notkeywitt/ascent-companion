import { describe, expect, it } from "vitest";

import { typeAfterGroupChange, typesForGroup } from "./toolTypes";

const tools = [
  { type: "Circular Saw", toolGroup: "Saws" },
  { type: "chop saw", toolGroup: "saws " },
  { type: "Circular  saw", toolGroup: "Saws" },
  { type: "Drill", toolGroup: "Drills" },
  { type: "", toolGroup: "Ladders" },
];

describe("typesForGroup", () => {
  it("offers only the group's types, once each, sorted", () => {
    expect(typesForGroup(tools, "Saws")).toEqual(["chop saw", "Circular Saw"]);
  });
  it("offers every type with no group, or a group with no types yet", () => {
    expect(typesForGroup(tools, "")).toEqual(["chop saw", "Circular Saw", "Drill"]);
    expect(typesForGroup(tools, "Ladders")).toEqual(["chop saw", "Circular Saw", "Drill"]);
  });
});

describe("typeAfterGroupChange", () => {
  it("keeps a type the new group offers, clears one it does not", () => {
    expect(typeAfterGroupChange(tools, "Saws", "circular saw")).toBe("circular saw");
    expect(typeAfterGroupChange(tools, "Drills", "Chop Saw")).toBe("");
  });
});
