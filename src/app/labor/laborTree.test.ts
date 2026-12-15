import { describe, expect, it } from "vitest";
import { cardDim, levelsFor, rowShows, type LaborGroup } from "./laborTree";

const MODES: LaborGroup[] = ["job", "employee", "code", "date", "none"];
const DIMS = ["job", "person", "code"] as const;
const LEVEL_DIM = { employee: "person", job: "job", code: "code" } as const;

describe("labor grouping tree", () => {
  for (const mode of MODES) {
    it(`${mode}: every dimension is named exactly once (heading or row)`, () => {
      const headings = [cardDim(mode), ...levelsFor(mode).map((l) => LEVEL_DIM[l])].filter(Boolean);
      const row = rowShows(mode);
      for (const d of DIMS) {
        const times = headings.filter((h) => h === d).length + (row[d] ? 1 : 0);
        expect(times, `${mode} / ${d}`).toBe(1);
      }
    });

    it(`${mode}: no heading level repeats the card`, () => {
      const c = cardDim(mode);
      expect(levelsFor(mode).map((l) => LEVEL_DIM[l])).not.toContain(c);
      expect(new Set(levelsFor(mode)).size).toBe(levelsFor(mode).length);
    });
  }

  it("cost code groups nest job under the code and put the person on the row", () => {
    expect(levelsFor("code")).toEqual(["job"]);
    expect(rowShows("code")).toEqual({ job: false, person: true, code: false });
  });

  it("person groups nest job and put the cost code on the row", () => {
    expect(levelsFor("employee")).toEqual(["job"]);
    expect(rowShows("employee")).toEqual({ job: false, person: false, code: true });
  });

  it("date groups put job, person and code on the row", () => {
    expect(levelsFor("date")).toEqual([]);
    expect(rowShows("date")).toEqual({ job: true, person: true, code: true });
  });

  it("job groups keep job → person → cost code", () => {
    expect(levelsFor("job")).toEqual(["employee", "code"]);
    expect(rowShows("job")).toEqual({ job: false, person: false, code: false });
  });
});
