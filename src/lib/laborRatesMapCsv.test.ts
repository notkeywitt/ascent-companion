import { describe, expect, it } from "vitest";

import { laborRatesMapCsv, planMapUpload } from "./laborRatesMapCsv";

const lines = (csv: string) => csv.trimEnd().split("\r\n");

describe("laborRatesMapCsv", () => {
  const jobs = [
    { id: "j2", name: "Studio", phase: "Construction" },
    { id: "j1", name: "Car Barn", phase: "Construction" },
    { id: "j3", name: "Shop", phase: null },
  ];
  const codes = {
    j1: [
      { number: "26 10 00", name: "Electrical Pre-Cover" },
      { number: "01 31 00", name: "Principal" },
    ],
    j2: [{ number: "06 10 00", name: "Rough Carpentry, Framing" }],
    j3: [{ number: "01 31 20", name: "General Labor" }],
  };

  it("lists every code, sorted by phase, job and code, blank where no rate is set", () => {
    const csv = laborRatesMapCsv(jobs, codes, [
      { jobId: "j1", costCode: "01 31 00", hourlyRate: 95 },
      { jobId: "j2", costCode: "06 10 00", hourlyRate: 85.5 },
    ]);
    expect(lines(csv)).toEqual([
      "Phase,Job,Job ID,Cost code,Cost code name,Rate per hour",
      "Construction,Car Barn,j1,01 31 00,Principal,95",
      "Construction,Car Barn,j1,26 10 00,Electrical Pre-Cover,",
      'Construction,Studio,j2,06 10 00,"Rough Carpentry, Framing",85.5',
      "No phase,Shop,j3,01 31 20,General Labor,",
    ]);
  });

  it("keeps a saved rate whose code or job is no longer listed", () => {
    const csv = laborRatesMapCsv(jobs, codes, [
      { jobId: "j1", costCode: "99 99 99", hourlyRate: 70 },
      { jobId: "gone", costCode: "01 31 10", hourlyRate: 80 },
    ]);
    expect(lines(csv)).toContain("Construction,Car Barn,j1,99 99 99,,70");
    expect(lines(csv)).toContain("No phase,(job not on the list),gone,01 31 10,,80");
  });
});

describe("planMapUpload", () => {
  const csv = [
    "Phase,Job,Job ID,Cost code,Cost code name,Rate per hour",
    "Active,Studio,j1,01 31 00,Principal,$110",
    'Active,Studio,j1,06 10 00,"Rough Carpentry, Framing",85',
    "Active,Studio,j1,01 00 00,General Requirements,",
    "Active,Studio,j1,01 31 10,Project Management,abc",
    "Active,Studio,j1,01 31 00,Principal,120",
  ].join("\r\n");

  it("returns only real changes, clears blanks, skips bad and repeated rows", () => {
    const { changes, skipped } = planMapUpload(csv, { "j1|01 31 00": 110, "j1|01 00 00": 85 });
    expect(changes).toEqual([
      { jobId: "j1", costCode: "06 10 00", hourlyRate: 85 },
      { jobId: "j1", costCode: "01 00 00", hourlyRate: null },
    ]);
    expect(skipped).toHaveLength(2);
  });

  it("refuses a file without the needed columns", () => {
    expect(() => planMapUpload("Job,Rate\nA,1", {})).toThrow(/Job ID/);
  });
});
