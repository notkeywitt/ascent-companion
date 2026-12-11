/**
 * "Create draft invoice" when JobTread drops a reference (QBO_MONEY_AUDIT 2.3).
 *
 * The old clean-up walked the new client invoice draft → pending → denied, and
 * leaving draft is the moment JobTread sends a document to QuickBooks. These
 * tests pin that no status is ever written: the draft is set "don't push",
 * left as a draft, and both the create and the clean-up are journalled.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Record<string, unknown>[] = [];
let refRows: { id: string; referencedDocuments: { nodes: { id: string; type: string; status: string }[] } }[] = [];
let updateAnswer: Record<string, unknown> | Error = { updateDocument: { document: { id: "NEW", status: "draft", qboIsIgnored: true } } };
let savedIssueDate: string | null = "2026-11-30";

vi.mock("./core", () => ({
  pave: vi.fn(async (_cfg: unknown, q: Record<string, unknown>) => {
    calls.push(q);
    if ("createDocument" in q) return { createDocument: { createdDocument: { id: "NEW" } } };
    if ("document" in q) return { document: { issueDate: savedIssueDate } };
    if ("updateDocument" in q) {
      const u = (q.updateDocument as { $: { issueDate?: string } }).$;
      if (u.issueDate) return { updateDocument: { document: { issueDate: savedIssueDate === "stuck" ? null : u.issueDate } } };
      if (updateAnswer instanceof Error) throw updateAnswer;
      return updateAnswer;
    }
    return {};
  }),
  pageAll: vi.fn(async (_cfg: unknown, opts: { label: string }) =>
    opts.label.includes("documents") ? refRows.filter((r) => r.id.startsWith("B")) : refRows.filter((r) => r.id.startsWith("T")),
  ),
}));
vi.mock("./sunsetStatements", () => ({ getUninvoicedBills: vi.fn() }));

import { missingInvoiceRefs, sendInvoiceDraft, strandedDraftMessage, type InvoiceDraftPlan } from "./invoiceDraft";

const cfg = { grantKey: "k", orgId: "o" } as never;
const plan: InvoiceDraftPlan = { input: { type: "customerInvoice", issueDate: "2026-11-30" }, billIds: ["B1", "B2"], timeEntryIds: ["T1"], price: 1234.5, lines: [] };
const ref = (id: string, inv: string) => ({ id, referencedDocuments: { nodes: [{ id: inv, type: "customerInvoice", status: "draft" }] } });

function journal() {
  const rows: Record<string, unknown>[] = [];
  return { rows, record: async (ev: Record<string, unknown>[]) => void rows.push(...ev) };
}

beforeEach(() => {
  calls.length = 0;
  refRows = [];
  updateAnswer = { updateDocument: { document: { id: "NEW", status: "draft", qboIsIgnored: true } } };
  savedIssueDate = "2026-11-30";
});

describe("sendInvoiceDraft — issue date", () => {
  const allRefs = () => [ref("B1", "NEW"), ref("B2", "NEW"), ref("T1", "NEW")];
  it("sets the billing month's last day when JobTread dropped it", async () => {
    refRows = allRefs();
    savedIssueDate = null;
    const j = journal();
    const made = await sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never });
    expect(made.warning).toBeUndefined();
    expect(calls.find((q) => "updateDocument" in q)).toMatchObject({ updateDocument: { $: { id: "NEW", issueDate: "2026-11-30" } } });
    expect(j.rows[1]).toMatchObject({ action: "invoice.issueDate.set", before: null, after: "2026-11-30" });
  });
  it("warns the office when the date still does not hold", async () => {
    refRows = allRefs();
    savedIssueDate = "stuck";
    const made = await sendInvoiceDraft(cfg, "JOB1", plan, { journal: journal() as never });
    expect(made.warning).toMatch(/Set it to 2026-11-30/);
  });
});

describe("sendInvoiceDraft", () => {
  it("returns the draft and journals the create when every reference took", async () => {
    refRows = [ref("B1", "NEW"), ref("B2", "NEW"), ref("T1", "NEW")];
    const j = journal();
    const made = await sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never });
    expect(made).toMatchObject({ id: "NEW", price: 1234.5 });
    expect(calls.some((q) => "updateDocument" in q)).toBe(false);
    expect(j.rows).toHaveLength(1);
    expect(j.rows[0]).toMatchObject({ action: "invoice.create", entityId: "NEW", amount: 1234.5, jobId: "JOB1" });
  });

  it("never writes a status on a draft missing a reference — sets don't push instead", async () => {
    refRows = [ref("B1", "NEW"), ref("T1", "NEW")]; // B2 dropped
    const j = journal();
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never })).rejects.toThrow(/NOT voided.*not to push to QuickBooks/s);
    const updates = calls.filter((q) => "updateDocument" in q) as { updateDocument: { $: Record<string, unknown> } }[];
    expect(updates).toHaveLength(1);
    expect(updates[0].updateDocument.$).toEqual({ id: "NEW", qboIsIgnored: true });
    expect(updates.some((u) => "status" in u.updateDocument.$)).toBe(false);
    expect(j.rows.map((r) => r.action)).toEqual(["invoice.create", "invoice.fields.set"]);
    expect(j.rows[1]).toMatchObject({ field: "qboIsIgnored", after: true, outcome: "ok" });
  });

  it("still never walks it when setting don't push fails, and says so", async () => {
    refRows = [ref("B1", "NEW")];
    updateAnswer = new Error("HTTP 400");
    const j = journal();
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never })).rejects.toThrow(/still a draft, so nothing has gone to QuickBooks/);
    const updates = calls.filter((q) => "updateDocument" in q) as { updateDocument: { $: Record<string, unknown> } }[];
    expect(updates.every((u) => !("status" in u.updateDocument.$))).toBe(true);
    expect(j.rows[1]).toMatchObject({ outcome: "error", error: "HTTP 400" });
  });

  it("treats a read-back that did not stick as a failure", async () => {
    refRows = [];
    updateAnswer = { updateDocument: { document: { id: "NEW", status: "draft", qboIsIgnored: false } } };
    const j = journal();
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never })).rejects.toThrow(/failed/);
    expect(j.rows[1]).toMatchObject({ outcome: "error" });
  });
});

describe("sendInvoiceDraft — delete the failed draft first (Batch 2)", () => {
  it("deletes it through Apps Script and writes nothing else to JobTread", async () => {
    refRows = [ref("B1", "NEW")];
    const j = journal();
    const del = vi.fn(async () => ({ ok: true }));
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never, deleteDraft: del })).rejects.toThrow(
      /was deleted \(it never reached QuickBooks\), so nothing is left behind/,
    );
    expect(del).toHaveBeenCalledWith("NEW");
    expect(calls.some((q) => "updateDocument" in q)).toBe(false);
    expect(j.rows.map((r) => r.action)).toEqual(["invoice.create", "invoice.delete"]);
    expect(j.rows[1]).toMatchObject({ outcome: "ok", after: "deleted", amount: 1234.5 });
  });

  it("falls back to don't push, never a void, when the delete is refused", async () => {
    refRows = [ref("B1", "NEW")];
    const j = journal();
    const del = vi.fn(async () => ({ ok: false, error: "it was not created in the last 30 minutes" }));
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { journal: j as never, deleteDraft: del })).rejects.toThrow(
      /Deleting it failed \(it was not created in the last 30 minutes\).*not to push to QuickBooks/s,
    );
    const updates = calls.filter((q) => "updateDocument" in q) as { updateDocument: { $: Record<string, unknown> } }[];
    expect(updates.map((u) => u.updateDocument.$)).toEqual([{ id: "NEW", qboIsIgnored: true }]);
    expect(j.rows.map((r) => [r.action, r.outcome ?? "ok"])).toEqual([
      ["invoice.create", "ok"],
      ["invoice.delete", "error"],
      ["invoice.fields.set", "ok"],
    ]);
  });

  it("treats a delete that throws as failed", async () => {
    refRows = [];
    const del = vi.fn(async () => {
      throw new Error("Apps Script timed out");
    });
    await expect(sendInvoiceDraft(cfg, "JOB1", plan, { deleteDraft: del })).rejects.toThrow(/Apps Script timed out/);
  });

  it("does not call the delete when every reference took", async () => {
    refRows = [ref("B1", "NEW"), ref("B2", "NEW"), ref("T1", "NEW")];
    const del = vi.fn(async () => ({ ok: true }));
    await sendInvoiceDraft(cfg, "JOB1", plan, { deleteDraft: del });
    expect(del).not.toHaveBeenCalled();
  });
});

describe("pure helpers", () => {
  it("missingInvoiceRefs lists what the new draft does not reference", () => {
    const after = new Map([
      ["B1", [{ id: "NEW", type: "customerInvoice", status: "draft" }]],
      ["B2", [{ id: "OLD", type: "customerInvoice", status: "pending" }]],
    ]);
    expect(missingInvoiceRefs(plan, after, "NEW")).toEqual(["B2", "T1"]);
  });
  it("strandedDraftMessage never claims a void", () => {
    const m = strandedDraftMessage({ why: "x.", url: "u", ignoredSet: true });
    expect(m).toContain("NOT voided");
    expect(m).toContain("Delete it in JobTread");
  });
});
