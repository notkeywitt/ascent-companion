import { describe, expect, it } from "vitest";
import { asText, billMatches, groupBills } from "./billGroups";

// JobTread sends a bill's document `number` as a whole number. Lowercasing it
// threw and crashed the Bills page on the first letter typed (2026-12-17).
const bills = [
  { id: "1", fromName: "Hagen Lumber", jobName: "Berger", externalId: "INV-778", number: 1042 },
  { id: "2", fromName: undefined, jobName: undefined, externalId: undefined, number: undefined },
  { id: "3", fromName: null, jobName: "Gormley", externalId: null, number: null },
  { id: "4", fromName: "A1 Septic", jobName: null, externalId: "77-B", number: "2001" },
] as unknown as { id: string; fromName?: string; jobName?: string; externalId?: string; number?: number | string }[];

const ids = (q: string) => bills.filter((b) => billMatches(b, q)).map((b) => b.id);

describe("billMatches", () => {
  it("never throws on a number, null or missing field", () => {
    for (const q of ["a", "1", "z", " ", "INV"]) expect(() => ids(q)).not.toThrow();
  });
  it("matches a numeric bill number", () => {
    expect(ids("104")).toEqual(["1"]);
    expect(ids("2001")).toEqual(["4"]);
  });
  it("matches vendor, job and invoice # in any case", () => {
    expect(ids("hagen")).toEqual(["1"]);
    expect(ids("GORMLEY")).toEqual(["3"]);
    expect(ids("inv-778")).toEqual(["1"]);
    expect(ids("77")).toEqual(["1", "4"]);
  });
  it("gives nothing for a search that matches no bill", () => {
    expect(ids("zzz nothing")).toEqual([]);
  });
  it("shows every bill when the search is blank or cleared", () => {
    expect(ids("")).toEqual(["1", "2", "3", "4"]);
    expect(ids("   ")).toEqual(["1", "2", "3", "4"]);
  });
  it("narrows, widens and clears as the search changes", () => {
    expect(ids("s")).toEqual(["4"]);
    expect(ids("se")).toEqual(["4"]);
    expect(ids("sep")).toEqual(["4"]);
    expect(ids("")).toHaveLength(4);
  });
});

describe("asText", () => {
  it("turns any field into text", () => {
    expect(asText(1042)).toBe("1042");
    expect(asText(null)).toBe("");
    expect(asText(undefined)).toBe("");
    expect(asText({})).toBe("");
    expect(asText("x")).toBe("x");
  });
});

describe("groupBills with odd fields", () => {
  it("sorts and groups bills with missing or non-text names without throwing", () => {
    for (const sort of ["date", "name", "job", "amount"] as const)
      for (const by of ["none", "job", "vendor", "month", "code"] as const)
        expect(() => groupBills(bills as never[], sort, by)).not.toThrow();
  });
  it("puts an empty search result into no groups", () => {
    expect(groupBills([], "date", "vendor")).toEqual([]);
  });
});
