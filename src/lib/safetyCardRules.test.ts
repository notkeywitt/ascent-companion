import { describe, expect, it } from "vitest";

import { cardFindings, cardState, cleanCard, currentCards, type SafetyCard } from "./safetyCardRules";

const card = (p: Partial<SafetyCard>): SafetyCard => ({
  id: 1,
  employeeId: "E1",
  employeeName: "Sam Lee",
  cardType: "cpr",
  expires: "",
  note: "",
  hasScan: false,
  scanName: "",
  updatedAt: "",
  updatedBy: "",
  ...p,
});

describe("safety cards", () => {
  it("is good through its expiry date and warns 30 days ahead", () => {
    expect(cardState("2026-12-13", "2026-12-13")).toBe("soon");
    expect(cardState("2026-12-12", "2026-12-13")).toBe("expired");
    expect(cardState("2027-01-12", "2026-12-13")).toBe("soon");
    expect(cardState("2027-01-13", "2026-12-13")).toBe("ok");
    expect(cardState("", "2026-12-13")).toBe("none");
  });

  it("keeps only the newest card of each kind per person", () => {
    const old = card({ id: 1, expires: "2026-11-01" });
    const renewed = card({ id: 2, expires: "2028-11-01" });
    const firstAid = card({ id: 3, cardType: "first-aid", expires: "2026-11-01" });
    expect(currentCards([old, renewed, firstAid]).map((c) => c.id).sort()).toEqual([2, 3]);
  });

  it("warns on an expired or expiring card, not on a renewed one", () => {
    const rows = cardFindings(
      [
        card({ id: 1, expires: "2026-11-01" }),
        card({ id: 2, expires: "2028-11-01" }),
        card({ id: 3, employeeId: "E2", employeeName: "Ana Ruiz", cardType: "both", expires: "2026-12-20" }),
        card({ id: 4, employeeId: "E3", employeeName: "Bo Kim", expires: "2026-12-01" }),
      ],
      "2026-12-13",
    );
    expect(rows.map((r) => [r.key, r.kind, r.severity])).toEqual([
      ["3", "card-expiring", "warning"],
      ["4", "card-expired", "error"],
    ]);
    expect(rows[0].title).toBe("Ana Ruiz's First aid + CPR card expires Dec 20, 2026");
  });

  it("refuses a card with no person, kind or a bad date", () => {
    expect(cleanCard({ cardType: "cpr" }).error).toBeTruthy();
    expect(cleanCard({ employeeName: "Sam", cardType: "x" }).error).toBeTruthy();
    expect(cleanCard({ employeeName: "Sam", cardType: "cpr", expires: "12/1/26" }).error).toBeTruthy();
    expect(cleanCard({ employeeName: " Sam ", cardType: "cpr", expires: "2027-01-01" }).card).toEqual({
      employeeId: "",
      employeeName: "Sam",
      cardType: "cpr",
      expires: "2027-01-01",
      note: "",
    });
  });
});
