import { describe, expect, it } from "vitest";

import { buildHeat, heatCaption } from "./heatMap";
import {
  aggregateRecent,
  heatScores,
  inWindow,
  recentHeatSets,
  recentText,
  recentWeights,
  recentWindow,
  type RecentActivity,
} from "./recentActivity";

const SINCE = "2026-11-18";
const UNTIL = "2026-12-17";

describe("recentWindow", () => {
  it("is 30 days counting today", () => {
    const w = recentWindow(new Date("2026-12-17T20:00:00Z"));
    expect(w).toEqual({ since: SINCE, until: UNTIL });
  });

  it("uses the company's calendar day, not the UTC one", () => {
    // 03:00 UTC on the 18th is still the 17th on Lopez.
    expect(recentWindow(new Date("2026-12-18T03:00:00Z")).until).toBe(UNTIL);
  });
});

describe("inWindow", () => {
  it("keeps both end days and drops outside, missing and broken dates", () => {
    expect(inWindow("2026-11-18", SINCE, UNTIL)).toBe(true);
    expect(inWindow("2026-12-17T09:00:00", SINCE, UNTIL)).toBe(true);
    expect(inWindow("2026-11-17", SINCE, UNTIL)).toBe(false);
    expect(inWindow("2026-12-18", SINCE, UNTIL)).toBe(false);
    expect(inWindow(null, SINCE, UNTIL)).toBe(false);
    expect(inWindow("last week", SINCE, UNTIL)).toBe(false);
  });
});

describe("aggregateRecent", () => {
  it("adds hours and dollars per job inside the window only", () => {
    const rows = aggregateRecent(
      [
        { jobId: "a", day: "2026-12-01", minutes: 120 },
        { jobId: "a", day: "2026-12-02", minutes: 30 },
        { jobId: "a", day: "2026-10-01", minutes: 600 }, // too old
        { jobId: "b", day: "2026-12-10", minutes: 60 },
      ],
      [
        { jobId: "a", day: "2026-12-05", cost: 1000 },
        { jobId: "a", day: "2026-09-05", cost: 9999 }, // too old
        { jobId: "c", day: "2026-12-06", cost: 250 },
      ],
      SINCE,
      UNTIL,
    );
    const by = Object.fromEntries(rows.map((r) => [r.jobId, r]));
    expect(by.a).toEqual({ jobId: "a", hours: 2.5, spend: 1000 });
    expect(by.b).toEqual({ jobId: "b", hours: 1, spend: 0 });
    expect(by.c).toEqual({ jobId: "c", hours: 0, spend: 250 });
  });

  it("skips rows with no job, a broken date or number, and credits", () => {
    const rows = aggregateRecent(
      [
        { jobId: null, day: "2026-12-01", minutes: 60 },
        { jobId: "a", day: null, minutes: 60 },
        { jobId: "a", day: "2026-12-01", minutes: NaN },
      ],
      [{ jobId: "a", day: "2026-12-01", cost: -500 }],
      SINCE,
      UNTIL,
    );
    expect(rows).toEqual([]);
  });
});

describe("recentWeights", () => {
  const rows = [
    { jobId: "both", hours: 40, spend: 4000 },
    { jobId: "hoursOnly", hours: 40, spend: 0 },
    { jobId: "spendOnly", hours: 0, spend: 4000 },
    { jobId: "small", hours: 4, spend: 400 },
  ];

  it("scores each job against the busiest, then averages for Combined", () => {
    const w = recentWeights(rows, "combined");
    expect(w.get("both")).toBe(1);
    expect(w.get("hoursOnly")).toBe(0.5);
    expect(w.get("spendOnly")).toBe(0.5);
    expect(w.get("small")).toBeCloseTo(0.1, 5);
  });

  it("Time and Spend each look at one thing", () => {
    expect([...recentWeights(rows, "time").keys()].sort()).toEqual(["both", "hoursOnly", "small"]);
    expect([...recentWeights(rows, "spend").keys()].sort()).toEqual(["both", "small", "spendOnly"]);
  });

  it("with no money to see, Combined is just the hours", () => {
    const w = recentWeights(rows, "combined", false);
    expect(w.get("spendOnly")).toBeUndefined();
    expect(w.get("hoursOnly")).toBe(1);
  });

  it("gives nothing when there is no activity", () => {
    expect(recentWeights([], "combined").size).toBe(0);
  });
});

describe("recentHeatSets", () => {
  const jobs = [
    { id: "a", name: "Berger", lat: 48.5, lng: -122.88 },
    { id: "b", name: "Smith", lat: 48.45, lng: -122.9 },
    { id: "c", name: "No address", lat: null, lng: null },
  ];
  const recent = (money: boolean): RecentActivity => ({
    since: SINCE,
    until: UNTIL,
    days: 30,
    money,
    jobs: [
      { jobId: "a", hours: 10, spend: 2000 },
      { jobId: "b", hours: 5, spend: 0 },
      { jobId: "c", hours: 5, spend: 500 },
    ],
  });

  it("offers Combined, Time and Spend with money", () => {
    expect(recentHeatSets(jobs, recent(true)).map((s) => s.key)).toEqual(["combined", "time", "spend"]);
  });

  it("offers Time only, with no dollars on the points, without money", () => {
    const sets = recentHeatSets(jobs, recent(false));
    expect(sets.map((s) => s.key)).toEqual(["time"]);
    expect(sets[0].points.every((p) => p.spend === 0)).toBe(true);
  });

  it("carries recent hours and dollars into a square and counts jobs with no address", () => {
    const combined = recentHeatSets(jobs, recent(true))[0];
    const heat = buildHeat(combined.points);
    expect(heat.offMap).toBe(1);
    expect(heat.hottest?.names).toEqual(["Berger"]);
    expect(heat.hottest?.hours).toBe(10);
    expect(heat.hottest?.spend).toBe(2000);
  });

  it("says plainly when nothing happened lately", () => {
    const empty = recentHeatSets(jobs, { ...recent(true), jobs: [] });
    const heat = buildHeat(empty[0].points);
    expect(heat.status).toBe("nothing");
    expect(heatCaption(heat, "recent")).toBe("No time or spending in the last 30 days.");
  });
});

describe("recentText", () => {
  it("reads hours and dollars, or hours alone", () => {
    expect(recentText(42.04, 3100.4, true)).toBe("42 h · $3,100");
    expect(recentText(7.5, 900, false)).toBe("7.5 h");
  });
});

describe("heatScores", () => {
  const rows = [
    { jobId: "big", hours: 400, spend: 80000 },
    { jobId: "small", hours: 4, spend: 800 },
  ];
  it("keeps a small job visible next to a big one", () => {
    const w = heatScores(rows, "combined", true);
    expect(w.get("big")).toBeCloseTo(1);
    expect(w.get("small")).toBeCloseTo(0.1);
  });
  it("scores hours or bills alone, and hours only without money", () => {
    expect(heatScores(rows, "time", true).get("small")).toBeCloseTo(0.1);
    expect(heatScores([{ jobId: "a", hours: 0, spend: 5 }], "time", true).size).toBe(0);
    expect(heatScores([{ jobId: "a", hours: 9, spend: 5 }], "combined", false).get("a")).toBeCloseTo(1);
  });
});

describe("mergeInternalActivity", () => {
  it("counts Ascent's own jobs once, as Shop / Office", async () => {
    const { mergeInternalActivity, SHOP_OFFICE_ID } = await import("@/lib/recentActivity");
    const rows = [
      { jobId: "a", hours: 10, spend: 100 },
      { jobId: "shop", hours: 4, spend: 50 },
      { jobId: "office", hours: 1, spend: 25 },
    ];
    const out = mergeInternalActivity(rows, new Set(["shop", "office"]));
    expect(out).toEqual([rows[0], { jobId: SHOP_OFFICE_ID, hours: 5, spend: 75 }]);
    expect(mergeInternalActivity(rows.slice(0, 1), new Set(["shop"]))).toEqual(rows.slice(0, 1));
  });
});
