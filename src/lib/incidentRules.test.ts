import { describe, expect, it } from "vitest";

import {
  classify,
  cleanReport,
  isRecordable,
  logRows,
  postingFindings,
  recordableByRule,
  summarize,
  type Incident,
} from "./incidentRules";

const incident = (p: Partial<Incident>): Incident => ({
  id: 1,
  occurredAt: "2026-03-04T10:00",
  jobId: "J1",
  jobName: "Berger - Main House",
  personEmployeeId: "E1",
  personName: "Sam Lee",
  personTitle: "Carpenter",
  isEmployee: true,
  whatHappened: "Cut hand on a saw blade",
  location: "Garage",
  injury: true,
  bodyPart: "Left hand",
  injuryKind: "cut",
  treatment: "first-aid",
  daysAway: 0,
  daysLight: 0,
  lostConsciousness: false,
  witnesses: "",
  died: false,
  recordable: "",
  reportedBy: "",
  reportedByName: "",
  reportedAt: "",
  updatedAt: "",
  updatedBy: "",
  photoIds: [],
  ...p,
});

describe("recordable", () => {
  it("is not recordable with first aid only", () => {
    expect(recordableByRule(incident({}))).toBe(false);
  });
  it("is recordable past first aid, with days away, light duty, passing out or death", () => {
    expect(recordableByRule(incident({ treatment: "doctor" }))).toBe(true);
    expect(recordableByRule(incident({ treatment: "hospital" }))).toBe(true);
    expect(recordableByRule(incident({ daysAway: 2 }))).toBe(true);
    expect(recordableByRule(incident({ daysLight: 1 }))).toBe(true);
    expect(recordableByRule(incident({ lostConsciousness: true }))).toBe(true);
    expect(recordableByRule(incident({ died: true }))).toBe(true);
  });
  it("never puts a non-employee or a near miss on the log by rule", () => {
    expect(recordableByRule(incident({ isEmployee: false, treatment: "hospital" }))).toBe(false);
    expect(recordableByRule(incident({ injury: false, treatment: "hospital" }))).toBe(false);
  });
  it("follows the office's ruling over the rule", () => {
    expect(isRecordable(incident({ recordable: "yes" }))).toBe(true);
    expect(isRecordable(incident({ treatment: "doctor", recordable: "no" }))).toBe(false);
  });
  it("ticks the most serious outcome", () => {
    expect(classify({ died: true, daysAway: 3, daysLight: 2 })).toBe("death");
    expect(classify({ died: false, daysAway: 3, daysLight: 2 })).toBe("away");
    expect(classify({ died: false, daysAway: 0, daysLight: 2 })).toBe("restricted");
    expect(classify({ died: false, daysAway: 0, daysLight: 0 })).toBe("other");
  });
});

describe("the 300 log and 300A summary", () => {
  const list = [
    incident({ id: 3, occurredAt: "2026-06-01T08:00", daysAway: 200, injuryKind: "skin" }),
    incident({ id: 1, occurredAt: "2026-02-01T08:00", treatment: "doctor" }),
    incident({ id: 2, occurredAt: "2026-04-01T08:00" }), // first aid only
    incident({ id: 4, occurredAt: "2025-12-01T08:00", treatment: "doctor" }),
  ];
  it("numbers the year's recordable cases oldest first and caps days at 180", () => {
    const rows = logRows(list, 2026);
    expect(rows.map((r) => [r.caseNo, r.incident.id])).toEqual([
      [1, 1],
      [2, 3],
    ]);
    expect(rows[1].daysAway).toBe(180);
    expect(rows[0].where).toBe("Berger - Main House, Garage");
    expect(rows[0].description).toBe("Cut, Left hand: Cut hand on a saw blade");
  });
  it("totals the cases, days and types", () => {
    const s = summarize(logRows(list, 2026));
    expect(s.cases).toEqual({ death: 0, away: 1, restricted: 0, other: 1 });
    expect(s.daysAway).toBe(180);
    expect(s.types.injury).toBe(1);
    expect(s.types.skin).toBe(1);
  });
});

describe("the posting warning", () => {
  it("shows from Feb 1 to Feb 7 for last year's summary", () => {
    expect(postingFindings("2027-01-31")).toEqual([]);
    expect(postingFindings("2027-02-01")[0].link).toBe("/injury-log/summary?year=2026");
    expect(postingFindings("2027-02-07")).toHaveLength(1);
    expect(postingFindings("2027-02-08")).toEqual([]);
  });
});

describe("cleanReport", () => {
  it("needs a date and what happened, and a name when someone was hurt", () => {
    expect(cleanReport({ whatHappened: "x" }).error).toBeTruthy();
    expect(cleanReport({ occurredAt: "2026-03-04T10:00" }).error).toBeTruthy();
    expect(cleanReport({ occurredAt: "2026-03-04T10:00", whatHappened: "x", injury: true }).error).toBeTruthy();
  });
  it("drops the injury details from a near miss", () => {
    const { report } = cleanReport({
      occurredAt: "2026-03-04T10:00",
      whatHappened: "Ladder slipped",
      injury: false,
      treatment: "hospital",
      daysAway: 4,
    });
    expect(report?.treatment).toBe("none");
    expect(report?.daysAway).toBe(0);
    expect(report?.isEmployee).toBe(false);
  });
});
