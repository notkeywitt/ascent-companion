/**
 * QBO_MONEY_AUDIT 2.9: the journal now says whether a write sent a document to
 * QuickBooks, and the money routes that wrote no journal now do.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn();
let qboIds: { qboId: string; unknown: boolean }[] = [];

vi.mock("@/lib/financialJournal", () => ({ openJournal: async () => ({ record }) }));
vi.mock("@/lib/qboLock", () => ({ readQboState: async () => qboIds.shift() ?? { qboId: "", unknown: true } }));
vi.mock("@/lib/jobtread", () => ({
  getBillJournalSnapshot: async () => ({ status: "draft", jobId: "J1", cost: 1772.52 }),
}));

import { appsScriptWriteEvent, journalBillWrite, qboEffectEvent, qboStateText } from "./billJournal";

beforeEach(() => {
  record.mockReset();
  qboIds = [];
});

describe("qboStateText / qboEffectEvent", () => {
  it("reads an id as sent and none as not sent", () => {
    expect(qboStateText("48727")).toBe("sent (48727)");
    expect(qboStateText("purchase:48733")).toBe("sent (purchase:48733)");
    expect(qboStateText("")).toBe("not sent");
    expect(qboStateText(null)).toBe("not sent");
    expect(qboStateText("x", true)).toBe("unknown (could not read)");
  });

  it("flags a document newly sent by the write", () => {
    const e = qboEffectEvent({ docId: "D", jobId: "J", trigger: "bill.status.set", before: "not sent", after: "sent (48727)" });
    expect(e).toMatchObject({ action: "qbo.effect", field: "QuickBooks", before: "not sent", after: "sent (48727)" });
    expect(e.meta).toMatchObject({ trigger: "bill.status.set", newlySent: true });
  });

  it("says 'as of the change' when nothing was seen yet", () => {
    const e = qboEffectEvent({ docId: "D", jobId: "J", trigger: "bill.void", before: "not sent", after: "not sent" });
    expect(e.after).toBe("not sent (as of the change)");
    expect(e.meta).toMatchObject({ newlySent: false });
  });
});

describe("journalBillWrite with qboEffect", () => {
  it("records the field change and the QuickBooks effect", async () => {
    qboIds = [{ qboId: "", unknown: false }, { qboId: "48727", unknown: false }];
    await journalBillWrite({
      route: "/api/bill-status",
      action: "bill.status.set",
      cfg: {} as never,
      docId: "D",
      field: "status",
      priorField: "status",
      attempted: "pending",
      run: async () => "pending",
      after: (s) => s,
      qboEffect: true,
    });
    const rows = record.mock.calls.flatMap((c) => c[0]);
    expect(rows.map((r: { action: string }) => r.action)).toEqual(["bill.status.set", "qbo.effect"]);
    expect(rows[1]).toMatchObject({ before: "not sent", after: "sent (48727)", amount: 1772.52, jobId: "J1" });
  });

  it("adds nothing when the write is not a QuickBooks one", async () => {
    await journalBillWrite({
      route: "/api/bill-number",
      action: "bill.number.set",
      cfg: {} as never,
      docId: "D",
      field: "externalId",
      priorField: "externalId",
      attempted: "1",
      run: async () => "1",
      after: (s) => s,
    });
    expect(record.mock.calls.flatMap((c) => c[0])).toHaveLength(1);
  });
});

describe("appsScriptWriteEvent", () => {
  it("is ok when the call and the body both succeed", () => {
    const e = appsScriptWriteEvent({ action: "bill.move", after: "J2", result: { data: { ok: true, newDocId: "N" } } });
    expect(e.outcome).toBe("ok");
    expect(e.error).toBeUndefined();
  });
  it("is an error when Apps Script answers ok:false with HTTP 200", () => {
    const e = appsScriptWriteEvent({ action: "bill.move", after: "J2", result: { data: { ok: false, error: "not a draft" } } });
    expect(e).toMatchObject({ outcome: "error", error: "not a draft" });
  });
  it("is an error when the call itself failed", () => {
    const e = appsScriptWriteEvent({ action: "bill.create", after: {}, result: { error: "timed out" } });
    expect(e).toMatchObject({ outcome: "error", error: "timed out" });
  });
});

describe("the money routes that wrote no journal now do", () => {
  const routes = [
    "reassign-job",
    "change-vendor",
    "buyback",
    "invoice-draft",
    "invoice-draft/update",
    "change-orders",
    "amazon-import",
    "uncaptured",
    "email",
    "needs-project",
  ];
  it.each(routes)("/api/%s opens the financial journal", (r) => {
    const s = readFileSync(join(__dirname, "..", "app", "api", r, "route.ts"), "utf8");
    expect(s).toMatch(/openJournal\(/);
  });
});
