import { describe, expect, it } from "vitest";
import { manualStopTime, nextManualStartTime, type ManualStartEntry } from "./manualStart";

const e = (x: Partial<ManualStartEntry>): ManualStartEntry => ({
  date: "2026-12-14",
  startTime: "08:00",
  endTime: "10:00",
  ...x,
});

describe("nextManualStartTime", () => {
  it("starts at 8:00 AM on a day with nothing logged", () => {
    expect(nextManualStartTime([], "u1", "2026-12-14")).toBe("08:00");
  });

  it("starts after the latest stop that day, whatever the order", () => {
    const list = [
      e({ startTime: "12:00", endTime: "15:30" }),
      e({ startTime: "08:00", endTime: "12:00" }),
    ];
    expect(nextManualStartTime(list, "u1", "2026-12-14")).toBe("15:30");
  });

  it("stacks entries back to back", () => {
    const list: ManualStartEntry[] = [];
    for (const hours of [2, 3, 1.5]) {
      const start = nextManualStartTime(list, "u1", "2026-12-14");
      list.push(e({ startTime: start, endTime: manualStopTime(start, hours * 60) }));
    }
    expect(list.map((x) => `${x.startTime}-${x.endTime}`)).toEqual(["08:00-10:00", "10:00-13:00", "13:00-14:30"]);
    expect(nextManualStartTime(list, "u1", "2026-12-14")).toBe("14:30");
  });

  it("ignores other days and other people", () => {
    const list = [
      e({ date: "2026-12-13", endTime: "17:00" }),
      e({ userId: "u2", endTime: "18:00" }),
      e({ userId: "u1", endTime: "11:00" }),
    ];
    expect(nextManualStartTime(list, "u1", "2026-12-14")).toBe("11:00");
  });

  it("skips running entries without crashing", () => {
    const list = [
      e({ startTime: "13:00", endTime: "", open: true }),
      e({ startTime: "14:00", endTime: null }),
      e({ startTime: "15:00", endTime: undefined, minutes: 0 }),
      e({ startTime: "bad", endTime: "16:00" }),
      e({ startTime: "08:00", endTime: "09:15" }),
    ];
    expect(nextManualStartTime(list, "u1", "2026-12-14")).toBe("09:15");
    expect(nextManualStartTime([e({ endTime: "", open: true })], "u1", "2026-12-14")).toBe("08:00");
  });

  it("uses start + minutes when the stop is missing", () => {
    expect(nextManualStartTime([e({ startTime: "09:00", endTime: "", minutes: 150 })], "u1", "2026-12-14")).toBe("11:30");
  });

  it("holds at 11:00 PM late in the day", () => {
    expect(nextManualStartTime([e({ startTime: "20:00", endTime: "23:00" })], "u1", "2026-12-14")).toBe("23:00");
    expect(nextManualStartTime([e({ startTime: "20:00", endTime: "23:45" })], "u1", "2026-12-14")).toBe("23:00");
    // runs past midnight
    expect(nextManualStartTime([e({ startTime: "22:00", endTime: "01:00" })], "u1", "2026-12-14")).toBe("23:00");
  });

  it("leaves last night's shift that ran past midnight on its own day", () => {
    const list = [e({ date: "2026-12-13", startTime: "22:00", endTime: "02:30" })];
    expect(nextManualStartTime(list, "u1", "2026-12-14")).toBe("08:00");
  });
});

describe("manualStopTime", () => {
  it("adds the minutes", () => {
    expect(manualStopTime("08:00", 90)).toBe("09:30");
  });
  it("never runs past 11:59 PM", () => {
    expect(manualStopTime("23:00", 120)).toBe("23:59");
  });
});
