import { describe, expect, it } from "vitest";

import { askedFor, leadAlertText, townOf } from "./leadAlert";

describe("townOf", () => {
  it("takes the town out of a full address", () => {
    expect(townOf("12 Ferry Rd, Lopez Island, WA 98261")).toBe("Lopez Island");
    expect(townOf("12 Ferry Rd\nEastsound, Washington 98245, USA")).toBe("Eastsound");
  });
  it("keeps a town given on its own", () => {
    expect(townOf("Orcas Island")).toBe("Orcas Island");
  });
  it("gives nothing for a street alone, or no answer", () => {
    expect(townOf("12 Ferry Rd")).toBe("");
    expect(townOf("")).toBe("");
  });
});

describe("askedFor", () => {
  it("prefers the services ticked", () => {
    expect(askedFor({ services: "Remodel, Addition", projectDetails: "Long story" })).toBe("Remodel, Addition");
  });
  it("falls back to the first line of the message, cut short", () => {
    expect(askedFor({ services: "", projectDetails: "\nNew deck please\nmore" })).toBe("New deck please");
    expect(askedFor({ services: "", projectDetails: "x".repeat(200) })).toHaveLength(120);
  });
});

describe("leadAlertText", () => {
  it("names the lead, the ask, the town and links the board", () => {
    const text = leadAlertText({
      id: "inq_abc",
      name: "Jane <Smith>",
      services: "Kitchen remodel",
      projectDetails: "",
      address: "1 Main St, Lopez Island, WA",
    });
    expect(text).toBe(
      "New web lead: *Jane Smith*\nWants: Kitchen remodel\nTown: Lopez Island\n" +
        "<https://ascent-companion.vercel.app/leads#inq_abc|Open the lead>",
    );
  });
  it("leaves out what was not given", () => {
    const text = leadAlertText({ id: "inq_x", name: "", services: "", projectDetails: "", address: "" });
    expect(text).toBe("New web lead: *Website inquiry*\n<https://ascent-companion.vercel.app/leads#inq_x|Open the lead>");
  });
});
