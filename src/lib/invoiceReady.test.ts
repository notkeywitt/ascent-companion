import { describe, expect, it } from "vitest";
import { invoiceReadyJobs, type ReadyBill, type ReadyTime } from "./invoiceReady";

const bill = (jobId: string, o: Partial<ReadyBill> = {}): ReadyBill => ({
  jobId,
  jobName: `Job ${jobId}`,
  customerName: "Smith",
  status: "pending",
  reviewed: true,
  ...o,
});
const time = (jobId: string, o: Partial<ReadyTime> = {}): ReadyTime => ({
  jobId,
  jobName: `Smith — Job ${jobId}`,
  isApproved: true,
  endedAt: "2026-11-03T17:00:00Z",
  ...o,
});

describe("invoiceReadyJobs", () => {
  it("is ready only when every bill and finished entry is reviewed and approved", () => {
    const { ready, waiting } = invoiceReadyJobs(
      [bill("a"), bill("b", { status: "draft" }), bill("c", { reviewed: false }), bill("d", { needsReview: true }), bill("e")],
      [time("e", { isApproved: false }), time("f"), time("g", { flagged: true }), time("a", { isApproved: false, endedAt: null })],
    );
    expect(ready.map((j) => j.jobId)).toEqual(["a", "f"]);
    expect(waiting.map((j) => j.jobId)).toEqual(["b", "c", "d", "e", "g"]);
  });

  it("leaves Ascent's own jobs out", () => {
    const { ready, waiting } = invoiceReadyJobs(
      [bill("a", { customerName: "Ascent" })],
      [time("b", { jobName: "Ascent — Shop" })],
    );
    expect(ready).toEqual([]);
    expect(waiting).toEqual([]);
  });
});
