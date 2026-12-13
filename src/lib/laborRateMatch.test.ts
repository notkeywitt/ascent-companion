import { describe, expect, it } from "vitest";

import { matchPayType } from "./payTypeMatch";
import {
  findMismatches,
  jobPayTypeName,
  mapRules,
  rateChanges,
  typeAtRate,
  unmappedPairs,
  type RateEntry,
} from "./laborRateMatch";

describe("labor rates map", () => {
  const row = (id: string, userId: string, code: string, hourlyRate: number) => ({
    id,
    userId,
    jobId: "j",
    jobName: "Moon Spring Farm LLC — Pole Barn",
    code,
    hourlyRate,
  });

  it("assigns the employee's pay type at the map rate, and adds one they lack", () => {
    const members = [
      { userId: "a", types: [{ name: "Regular", hourlyRate: 40 }, { name: "Lead", hourlyRate: 60 }] },
      { userId: "b", types: [{ name: "Regular", hourlyRate: 40 }] },
    ];
    const out = rateChanges(
      [row("1", "a", "06", 40), row("2", "b", "06", 40), row("3", "a", "06", 60), row("4", "a", "99", 40), row("5", "b", "06", 40)],
      [{ jobId: "j", costCode: "06", hourlyRate: 60 }],
      members,
    );
    expect([...out]).toEqual([
      ["1", { rate: 60, type: "Lead", add: false }],
      ["2", { rate: 60, type: "Moon Spring Farm Pole Barn - 06", add: true }],
      ["5", { rate: 60, type: "Moon Spring Farm Pole Barn - 06", add: true }],
    ]);
  });

  it("puts the employee's own rule for the job + code ahead of the map", () => {
    // Casey bills Studio's Project Management at $110 (Gormley Studio - Principal); the map
    // says $95, and Casey also holds Burgess - Principal at $95. Burgess is another job, so
    // the check offers a Studio pay type at $95; with the rule, the entry is left alone.
    const members = [
      {
        userId: "c",
        types: [
          { name: "Gormley Studio - Principal", hourlyRate: 110 },
          { name: "Burgess - Principal", hourlyRate: 95 },
        ],
      },
    ];
    const map = [{ jobId: "j", costCode: "01", hourlyRate: 95 }];
    const studio = "Genna Gormley — Studio";
    const e = [
      { ...row("1", "c", "01", 110), jobName: studio, codeName: "Principal", type: "Gormley Studio - Principal" },
      { ...row("2", "c", "01", 95), jobName: studio, codeName: "Principal", type: "Burgess - Principal" },
    ];
    // The name the app would add is already Casey's, at $110.
    expect(rateChanges(e, map, members).get("1")).toMatchObject({ rate: 95, type: null, add: false });
    expect(rateChanges(e, map, members).get("1")?.why).toContain("Gormley Studio - Principal");
    const rule = { jtUserId: "c", jobId: "j", costCode: "01", payType: "Gormley Studio - Principal" };
    expect([...rateChanges(e, map, members, [rule])]).toEqual([
      ["2", { rate: 110, type: "Gormley Studio - Principal", add: false, rule: true }],
    ]);
  });

  it("flags a role's time on another role's cost code, unless the employee's rule allows it", () => {
    const codes = [
      { number: "01 31 00", name: "Principal" },
      { number: "01 31 10", name: "Project Management" },
    ];
    const at = (type: string, code: string, codeName: string) => ({ ...row("1", "c", code, 95), type, codeName });
    const principal = { number: "01 31 00", name: "Principal" };
    expect(rateChanges([at("Moon Spring Pole Barn - Principal", "01 31 10", "Project Management")], [], [], [], codes).get("1"))
      .toEqual({ rate: 95, type: null, add: false, moveTo: principal });
    // PM fits Project Management by its initials; Regular Pay names no role.
    expect(rateChanges([at("Gormley - PM", "01 31 10", "Project Management")], [], [], [], codes).size).toBe(0);
    expect(rateChanges([at("Regular Pay", "01 31 10", "Project Management")], [], [], [], codes).size).toBe(0);
    const rule = { jtUserId: "c", jobId: "j", costCode: "01 31 10", payType: "Berger - Principal" };
    expect(rateChanges([at("Berger - Principal", "01 31 10", "Project Management")], [], [], [rule], codes).size).toBe(0);
  });

  it("never picks a pay type named for another job, and offers one named for this job", () => {
    const types = [
      { name: "Regular Pay", hourlyRate: 75 },
      { name: "Moon Spring Main House - PM", hourlyRate: 95 },
      { name: "Gormley Studio - PM", hourlyRate: 95 },
      { name: "Field Work - Electrical", hourlyRate: 120 },
      { name: "PM", hourlyRate: 85 },
    ];
    const studio = "Genna Gormley — Studio";
    expect(typeAtRate(types, 95, studio)).toBe("Gormley Studio - PM");
    expect(typeAtRate(types, 95, "Moon Spring Farm LLC — Main House")).toBe("Moon Spring Main House - PM");
    expect(typeAtRate(types, 95, "Moon Spring Farm LLC — Pole Barn")).toBeNull();
    expect(typeAtRate(types, 120, studio)).toBeNull(); // "Field Work" is no part of the job's name
    expect(typeAtRate(types, 85, studio)).toBe("PM"); // names no job
    expect(typeAtRate(types, 95)).toBe("Moon Spring Main House - PM"); // no job name: rate only

    const inUse = ["Gormley - PM", "Gormley Studio - PM", "Moon Spring Pole Barn - General Labor"];
    expect(jobPayTypeName(studio, "01 31 10", "Project Management", inUse)).toBe("Gormley Studio - Project Management");
    expect(jobPayTypeName("Moon Spring Farm LLC — Pole Barn", "06 10 00", "06 10 00 Rough Carpentry", inUse)).toBe(
      "Moon Spring Pole Barn - Rough Carpentry",
    );
    expect(jobPayTypeName("Doug Smith — Cozy Cabin", "26 50 00", "", inUse)).toBe("Doug Smith Cozy Cabin - 26 50 00");

    // Bret's Pole Barn time at $75: he holds Moon Spring Main House's PM at $95, not Pole Barn's.
    const out = rateChanges(
      [{ ...row("1", "b", "01 31 10", 75), codeName: "Project Management", type: "Regular Pay" }],
      [{ jobId: "j", costCode: "01 31 10", hourlyRate: 95 }],
      [{ userId: "b", types }],
    );
    expect(out.get("1")).toEqual({ rate: 95, type: "Moon Spring Farm Pole Barn - Project Management", add: true });
  });

  it("prefers the job's pay type whose role fits the cost code, and skips one that belongs on another code", () => {
    const types = [
      { name: "Ferron - PM", hourlyRate: 85 },
      { name: "Ferron - Lead Carpenter", hourlyRate: 85 },
    ];
    expect(typeAtRate(types, 85, "Ferron — Otis Perkins Addition", "Lead Carpenter")).toBe("Ferron - Lead Carpenter");
    const codes = [
      { number: "01 31 10", name: "Project Management" },
      { number: "06 10 00", name: "General Labor" },
    ];
    const out = rateChanges(
      [{ ...row("1", "t", "06 10 00", 75), jobName: "Ferron — Otis Perkins Addition", codeName: "General Labor" }],
      [{ jobId: "j", costCode: "06 10 00", hourlyRate: 85 }],
      [{ userId: "t", types: [types[0]] }],
      [],
      codes,
    );
    // Ferron - PM belongs on Project Management, so the check offers a General Labor pay type instead.
    expect(out.get("1")).toEqual({ rate: 85, type: "Ferron - General Labor", add: true });
  });

  it("adds no pay type it can't: unreadable, name taken at another rate, or at the limit of 20", () => {
    const full = Array.from({ length: 20 }, (_, i) => ({ name: `T${i}`, hourlyRate: i }));
    const out = rateChanges(
      [row("1", "x", "06", 40), row("2", "y", "06", 40), row("3", "z", "06", 40), row("4", "nobody", "06", 40)],
      [{ jobId: "j", costCode: "06", hourlyRate: 85 }],
      [
        { userId: "x", types: [], ratesReadable: false },
        { userId: "y", types: [{ name: "Moon Spring Farm Pole Barn - 06", hourlyRate: 80 }] },
        { userId: "z", types: full },
      ],
    );
    for (const id of ["1", "2", "3", "4"]) expect(out.get(id)).toMatchObject({ rate: 85, type: null, add: false });
    expect(out.get("2")?.why).toContain("$80.00");
    expect(out.get("3")?.why).toContain("20");
  });

  it("counts every pay type one check adds toward the limit of 20", () => {
    const nineteen = Array.from({ length: 19 }, (_, i) => ({ name: `T${i}`, hourlyRate: i }));
    const out = rateChanges(
      [row("1", "a", "06", 40), row("2", "a", "07", 40), row("3", "a", "06", 40)],
      [
        { jobId: "j", costCode: "06", hourlyRate: 85 },
        { jobId: "j", costCode: "07", hourlyRate: 95 },
      ],
      [{ userId: "a", types: nineteen }],
    );
    expect(out.get("1")).toEqual({ rate: 85, type: "Moon Spring Farm Pole Barn - 06", add: true });
    expect(out.get("2")?.type).toBeNull();
    expect(out.get("3")).toEqual({ rate: 85, type: "Moon Spring Farm Pole Barn - 06", add: true });
  });

  it("never picks a leave pay type, and leaves leave entries alone", () => {
    const types = [
      { name: "Paid time off", hourlyRate: 75 },
      { name: "Sick Pay", hourlyRate: 75 },
      { name: "Regular Pay", hourlyRate: 40 },
    ];
    expect(typeAtRate(types, 75)).toBeNull();
    const out = rateChanges(
      [
        { ...row("1", "a", "06", 40), type: "Regular Pay" },
        { ...row("2", "a", "06", 40), type: "Sick Pay" },
      ],
      [{ jobId: "j", costCode: "06", hourlyRate: 75 }],
      [{ userId: "a", types }],
    );
    expect([...out]).toEqual([["1", { rate: 75, type: "Moon Spring Farm Pole Barn - 06", add: true }]]);
  });

  it("prefers Regular Pay when it is at the rate", () => {
    const types = [
      { name: "Lead", hourlyRate: 60 },
      { name: "Regular Pay", hourlyRate: 60 },
    ];
    expect(typeAtRate(types, 60)).toBe("Regular Pay");
    expect(typeAtRate(types, 61)).toBeNull();
    expect(typeAtRate([{ name: "A" }], 0)).toBeNull();
  });

  it("gives the time clock the map's pay type, below a rule for that code and above a rule for the whole job", () => {
    const types = [
      { name: "Regular Pay", hourlyRate: 40 },
      { name: "Labor $85", hourlyRate: 85 },
      { name: "Lead", hourlyRate: 60 },
    ];
    const own = [
      { jtUserId: "u", jobId: "j", costCode: "", payType: "Lead" },
      { jtUserId: "u", jobId: "j", costCode: "09", payType: "Regular Pay" },
    ];
    const map = [
      { jobId: "j", costCode: "06", hourlyRate: 85 },
      { jobId: "j", costCode: "09", hourlyRate: 85 },
      { jobId: "j", costCode: "07", hourlyRate: 99 }, // no pay type at $99: no rule
      { jobId: "k", costCode: "06", hourlyRate: 85 },
    ];
    const rules = [...own, ...mapRules(map, "u", types)];
    expect(mapRules(map, "u", types)).toHaveLength(3);
    const pick = (jobId: string, costCode: string) => matchPayType(rules, { jtUserId: "u", jobId, costCode });
    // A pay type named for job k is never the map's pick on job j.
    const named = [{ name: "Keeler - PM", hourlyRate: 85 }];
    const jobNames = new Map([["j", "Ferron — Addition"], ["k", "Amanda Keeler — Remodel"]]);
    expect(mapRules(map, "u", named, jobNames).map((r) => r.jobId)).toEqual(["k"]);
    expect(pick("j", "06")).toBe("Labor $85"); // the map beats the job-wide rule
    expect(pick("j", "09")).toBe("Regular Pay"); // the code's own rule beats the map
    expect(pick("j", "07")).toBe("Lead"); // no map pay type: the job-wide rule
    expect(pick("k", "06")).toBe("Labor $85");
    expect(pick("k", "08")).toBe("");
  });
});

const e = (id: string, jobId: string, code: string, type: string): RateEntry => ({
  id,
  date: "2026-11-02",
  employee: "Cedar",
  userId: "u1",
  jobId,
  jobName: jobId,
  code,
  type,
  hours: 1,
});
const map = [{ jobId: "ferron", jobName: "Ferron", costCode: "26 50 00", payType: "Ferron - Lead" }];

describe("labor rate map", () => {
  it("flags an entry whose type differs from the map, on that job and code only", () => {
    const rows = [
      e("1", "ferron", "26 50 00", "Ferron - Regular Pay"),
      e("2", "ferron", "26 50 00", "Ferron - Lead"),
      e("3", "ferron", "06 10 00", "Ferron - Regular Pay"),
      e("4", "other", "26 50 00", "Regular Pay"),
    ];
    const bad = findMismatches(rows, map);
    expect(bad.map((m) => m.entry.id)).toEqual(["1"]);
    expect(bad[0].expected).toBe("Ferron - Lead");
  });

  it("lists unmapped pairs with their types, most used first", () => {
    const rows = [
      e("1", "ferron", "06 10 00", "A"),
      e("2", "ferron", "06 10 00", "B"),
      e("3", "ferron", "06 10 00", "B"),
      e("4", "ferron", "26 50 00", "A"),
    ];
    const pairs = unmappedPairs(rows, map);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].types).toEqual([
      { payType: "B", count: 2 },
      { payType: "A", count: 1 },
    ]);
  });
});
