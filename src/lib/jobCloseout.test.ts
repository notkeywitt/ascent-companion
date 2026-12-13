import { describe, expect, it } from "vitest";
import { addMonths, applyCloseoutOp, asCloseoutOp, asCloseoutState, emptyCloseout, walkthroughFinding } from "./jobCloseout";

describe("jobCloseout", () => {
  it("checks ops from the browser", () => {
    expect(asCloseoutOp({ op: "set", key: "photos", done: true, date: "2026-12-13" })).toEqual({
      op: "set",
      key: "photos",
      done: true,
      date: "2026-12-13",
    });
    expect(asCloseoutOp({ op: "set", key: "nope", done: true, date: "" })).toBeNull();
    expect(asCloseoutOp({ op: "set", key: "photos", done: true, date: "12/13" })).toBeNull();
  });
  it("stamps who and when, and drops an item cleared of both tick and date", () => {
    const s = applyCloseoutOp(emptyCloseout(), { op: "set", key: "photos", done: true, date: "2026-12-13" }, "a@x", "t");
    expect(s.items.photos).toEqual({ done: true, date: "2026-12-13", by: "a@x", at: "t" });
    expect(applyCloseoutOp(s, { op: "set", key: "photos", done: false, date: "" }, "a@x", "t").items.photos).toBeUndefined();
    expect(asCloseoutState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("adds months, clamped to the month's end", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-03-15", 11)).toBe("2027-02-15");
  });
  it("warns 11 months after the warranty start until the walk-through is booked", () => {
    let s = applyCloseoutOp(emptyCloseout(), { op: "set", key: "warranty-start", done: true, date: "2026-01-10" }, "a", "t");
    s = { ...s, jobName: "Bunkhouse" };
    expect(walkthroughFinding("j1", s, "2026-12-09")).toBeNull();
    expect(walkthroughFinding("j1", s, "2026-12-10")?.title).toBe("Book the one-year walk-through for Bunkhouse");
    s = applyCloseoutOp(s, { op: "set", key: "walkthrough", done: true, date: "2026-12-11" }, "a", "t");
    expect(walkthroughFinding("j1", s, "2026-12-12")).toBeNull();
  });
});
