import { describe, expect, it } from "vitest";
import {
  creditsBalance,
  isJobCreditExternalId,
  jobCreditExternalId,
  splitStatementCredit,
  statementCreditTotal,
} from "./sunsetJobCredits";

describe("splitStatementCredit", () => {
  it("splits Berger's discount between Bunkhouse and Main House by their invoices", () => {
    const r = splitStatementCredit(
      [
        { jobId: "b", jobName: "Bunkhouse", invoiceTotal: 4470.94 },
        { jobId: "m", jobName: "Main House", invoiceTotal: 4006.08 },
        { jobId: "s", jobName: "Shop", invoiceTotal: 64.76 },
      ],
      169.89,
      0,
    );
    expect(r.map((x) => x.amount)).toEqual([-88.92, -79.68, -1.29]);
    expect(creditsBalance(r.map((x) => x.amount), -169.89)).toBe(true);
  });
  it("puts a carried balance whole on the job with the most invoices", () => {
    const r = splitStatementCredit([{ jobId: "o", jobName: "Otis Perkins Addition", invoiceTotal: -104.7 }], 0, -163.97);
    expect(r[0]).toMatchObject({ discount: 0, carried: -163.97, amount: -163.97 });
  });
  it("leaves a job with only returns out of the discount", () => {
    const r = splitStatementCredit(
      [
        { jobId: "a", jobName: "A", invoiceTotal: 100 },
        { jobId: "b", jobName: "B", invoiceTotal: -20 },
      ],
      2,
      0,
    );
    expect(r.map((x) => x.amount)).toEqual([-2, 0]);
  });
  it("ties to the cent when the shares do not divide evenly", () => {
    const r = splitStatementCredit(
      [1, 1, 1].map((v, i) => ({ jobId: String(i), jobName: String(i), invoiceTotal: v })),
      1,
      0,
    );
    expect(r.reduce((t, x) => t + x.amount, 0)).toBeCloseTo(-1, 10);
  });
});

describe("statement credit ids and totals", () => {
  it("names each credit after its statement", () => {
    expect(jobCreditExternalId("11958_Nov2026", 2)).toBe("SDISC-11958_Nov2026-2");
    expect(isJobCreditExternalId("SDISC-11958_Nov2026-2")).toBe(true);
    expect(isJobCreditExternalId("722479-CR")).toBe(false);
  });
  it("is minus the discount plus the carried balance", () => {
    expect(statementCreditTotal(169.89, 0)).toBe(-169.89);
    expect(statementCreditTotal(0, -163.97)).toBe(-163.97);
  });
});
