/**
 * DRAFT INVOICES THAT DON'T MATCH — the inbox rows a check files, and the marks
 * the pages read back from them.
 */
import { describe, expect, it, vi } from "vitest";

const rows: any[] = [];
vi.mock("@/lib/findings", () => ({ list: vi.fn(async () => rows), report: vi.fn() }));
vi.mock("@/lib/config", () => ({ getPaveConfig: vi.fn(), hasGrant: () => true }));
vi.mock("@/lib/jobtread", () => ({}));

import { driftFindings, driftMarks } from "./invoiceDrift";
import type { InvoiceDrift } from "@/lib/jobtread";

const drift: InvoiceDrift = {
  jobId: "JOB1",
  jobLabel: "Ruhmann-Warren - Beach Shack",
  ym: "2026-11",
  invoiceId: "INV",
  number: 412,
  inSync: false,
  bills: [{ id: "B1", label: "Dirt Doctors INV-f29", reason: "changed", why: "Changed since the draft invoice was built." }],
  time: [{ id: "T1", label: "Ty, Nov 14", reason: "new", why: "Not on the draft invoice yet." }],
  lines: [{ id: "L9", name: "Extra dirt", price: 47.2 }],
  unchecked: null,
};

describe("driftFindings", () => {
  it("files one row per bill, time entry and unexplained line, each opening the job's sheet", () => {
    const f = driftFindings(drift);
    expect(f.map((x) => [x.key, x.kind])).toEqual([
      ["bill:B1", "bill-changed"],
      ["time:T1", "time-new"],
      ["line:L9", "line"],
    ]);
    expect(f[0].title).toBe(
      "Ruhmann-Warren - Beach Shack · Draft invoice #412 · Dirt Doctors INV-f29: Changed since the draft invoice was built.",
    );
    expect(f.every((x) => x.subject === "JOB1" && x.link === "/jobs-hub?jobId=JOB1&ym=2026-11")).toBe(true);
  });

  it("files nothing for a draft that matches", () => {
    expect(driftFindings({ ...drift, bills: [], time: [], lines: [], inSync: true })).toEqual([]);
  });
});

describe("driftMarks", () => {
  it("reads the rows back by job, bill and time entry", async () => {
    rows.length = 0;
    for (const f of driftFindings(drift)) rows.push({ ...f, scope: "2026-11:JOB1" });
    const m = await driftMarks();
    expect(m.jobs.JOB1.months).toEqual(["2026-11"]);
    expect(m.jobs.JOB1.count).toBe(3);
    expect(m.bills.B1.reason).toBe("changed");
    expect(m.time.T1).toEqual({ reason: "new", text: expect.stringContaining("Ty, Nov 14") });
  });
});
