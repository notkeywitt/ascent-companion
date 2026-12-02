import { describe, expect, it } from "vitest";

import {
  MAX_REASON,
  billTypeLabel,
  canDeleteBill,
  canMarkForDeletion,
  cleanReason,
  deletionLabel,
  snapshotFromDetail,
  summaryOf,
} from "./billDeletionRules";

describe("who may do what", () => {
  it("only admin deletes", () => {
    expect(canDeleteBill("admin")).toBe(true);
    for (const r of ["office", "lead", "field", ""]) expect(canDeleteBill(r)).toBe(false);
  });
  it("office, lead and admin mark; field does not", () => {
    for (const r of ["admin", "office", "lead"]) expect(canMarkForDeletion(r)).toBe(true);
    expect(canMarkForDeletion("field")).toBe(false);
    expect(canMarkForDeletion("")).toBe(false);
  });
});

describe("cleanReason", () => {
  it("trims, collapses and caps", () => {
    expect(cleanReason("  duplicate \n of 722678  ")).toBe("duplicate of 722678");
    expect(cleanReason("x".repeat(MAX_REASON + 50))).toHaveLength(MAX_REASON);
  });
  it("gives nothing for a non-string", () => {
    expect(cleanReason(undefined)).toBe("");
    expect(cleanReason(42)).toBe("");
  });
});

describe("billTypeLabel", () => {
  it("reads either JobTread field", () => {
    expect(billTypeLabel({ name: "Expense", qboDocumentType: "bill" })).toBe("Expense");
    expect(billTypeLabel({ name: "Bill", qboDocumentType: "purchase" })).toBe("Expense");
    expect(billTypeLabel({ name: "Bill", qboDocumentType: "bill" })).toBe("Bill");
    expect(billTypeLabel({ name: "Credit", qboDocumentType: "vendorCredit", cost: -41.91 })).toBe("Credit");
    expect(billTypeLabel({ name: "Bill", qboDocumentType: null, cost: -10 })).toBe("Credit");
  });
});

describe("snapshotFromDetail", () => {
  // Sunset ticket 723837 as the bill page read it on 2026-12-01.
  const detail = {
    header: {
      id: "22PhmvwFUt2E",
      name: "Expense",
      vendorName: "Sunset Builders Supply",
      fromName: "Sunset Builders Supply",
      jobName: "Bunkhouse",
      customerName: "Kevin Berger",
      number: 428,
      externalId: "723837",
      status: "draft",
      cost: 82.5,
      issueDate: "2026-11-09",
      dueDate: "2026-11-09",
      qboDocumentType: "purchase",
      subject: "Bunkhouse - Sunset Builders Supply - 06 15 00",
    },
    lines: [
      { name: "2x4 PT", description: null, quantity: 10, unitCost: 8.25, cost: 82.5, costCode: { number: "06 15 00", name: "Wood Decking" } },
    ],
    files: [{ name: "723837.pdf" }],
    jobId: "22PXGG97EiV4",
  };

  it("keeps the bill, its lines and its file names", () => {
    const s = snapshotFromDetail(detail, "22PhmvwFUt2E");
    expect(s).toMatchObject({
      vendor: "Sunset Builders Supply",
      jobName: "Bunkhouse",
      number: "428",
      externalId: "723837",
      type: "Expense",
      cost: 82.5,
      issueDate: "2026-11-09",
    });
    expect(s.lines).toEqual([
      { name: "2x4 PT", description: "", quantity: 10, unitCost: 8.25, cost: 82.5, costCode: "06 15 00 Wood Decking" },
    ]);
    expect(s.files).toEqual(["723837.pdf"]);
  });

  it("summarises for the list and labels for a confirm", () => {
    const sum = summaryOf(snapshotFromDetail(detail, "22PhmvwFUt2E"));
    expect(sum).toEqual({
      vendor: "Sunset Builders Supply",
      jobId: "22PXGG97EiV4",
      jobName: "Bunkhouse",
      number: "428",
      externalId: "723837",
      issueDate: "2026-11-09",
      amount: 82.5,
      billType: "Expense",
    });
    expect(deletionLabel(sum)).toBe("Sunset Builders Supply · Expense #428 · Bunkhouse");
  });

  it("survives a bill JobTread returned almost nothing for", () => {
    const s = snapshotFromDetail({ header: {}, lines: [], files: [], jobId: "" }, "doc1");
    expect(s.id).toBe("doc1");
    expect(s.type).toBe("Bill");
    expect(deletionLabel(summaryOf(s))).toBe("Unknown vendor · Bill");
  });
});
