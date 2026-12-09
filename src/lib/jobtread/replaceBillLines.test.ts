/**
 * A revised invoice's line replace that stops part-way (security audit #12):
 * the counts say how far it got, and the message tells the office what to
 * clean up by hand. No retry, no undo.
 */
import { describe, expect, it } from "vitest";

import { replaceStoppedMessage, runReplaceSteps } from "./billIngestion";

const ok = () => Promise.resolve();
const boom = () => Promise.reject(new Error("JobTread said no"));

describe("runReplaceSteps", () => {
  it("counts every step when all take", async () => {
    const p = await runReplaceSteps([ok, ok], [ok, ok, ok]);
    expect(p).toEqual({ created: 2, deleted: 3, toCreate: 2, toDelete: 3, step: "", error: "" });
  });

  it("stops at a failed create and deletes nothing", async () => {
    let deletes = 0;
    const del = () => {
      deletes++;
      return Promise.resolve();
    };
    const p = await runReplaceSteps([ok, boom, ok], [del, del]);
    expect(p).toMatchObject({ created: 1, deleted: 0, step: "create", error: "JobTread said no" });
    expect(deletes).toBe(0);
  });

  it("stops at a failed delete after every create", async () => {
    const p = await runReplaceSteps([ok, ok], [ok, boom, ok]);
    expect(p).toMatchObject({ created: 2, deleted: 1, toDelete: 3, step: "delete" });
  });
});

describe("replaceStoppedMessage", () => {
  const base = { toCreate: 3, toDelete: 2, error: "x" };

  it("says nothing changed when the first create failed", () => {
    const m = replaceStoppedMessage({ ...base, created: 0, deleted: 0, step: "create" }, 0);
    expect(m).toContain("The bill is as it was");
  });

  it("names the new lines to delete after a part-way create", () => {
    const m = replaceStoppedMessage({ ...base, created: 2, deleted: 0, step: "create" }, 0);
    expect(m).toContain("2 of 3 new line(s) were added");
    expect(m).toContain("delete the 2 new line(s)");
  });

  it("names the old lines left after a part-way delete", () => {
    const m = replaceStoppedMessage({ ...base, created: 3, deleted: 1, step: "delete" }, 4.5);
    expect(m).toContain("delete the 1 old line(s)");
    expect(m).toContain("$4.50");
  });

  it("names the tax to set when only the tax step failed", () => {
    const m = replaceStoppedMessage({ ...base, created: 3, deleted: 2, step: "tax" }, 12);
    expect(m).toContain("Set the bill's sales tax to $12.00");
  });
});
