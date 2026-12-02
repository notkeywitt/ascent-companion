import {
  attachFileToDocument,
  BILL_LINE_IS_TAXABLE,
  createVendorBill,
  deleteLine,
  getJobHeaderInfo,
  isExpenseDoc,
  pave,
  type PaveConfig,
} from "@/lib/jobtread";
import { EXTERNAL_ID_MAX } from "@/lib/externalId";
import type { JournalEventInput } from "@/lib/financialJournal";

/**
 * SPLIT A DRAFT BILL IN TWO (owner, 2026-11-02): the lines the office picks move
 * to a new draft bill on the same job, with the same vendor, dates and terms,
 * and a copy of the original's PDF.
 *
 * Built only from writes this app already makes — createVendorBill (with every
 * moved line in the one create), deleteLine and attachFileToDocument — in the
 * order buybackLine uses: every line lands on the new bill BEFORE any line comes
 * off the original, so a
 * failure part-way shows a cost twice (easy to see) rather than losing it.
 *
 * The new bill's invoice number is the original's with "-2" (then "-3", …):
 * both stay findable by the paper invoice's number, and the Apps Script mirror,
 * which matches bills to sheet rows by externalId, sees a new bill rather than
 * a duplicate of the original.
 *
 * Draft only: JobTread locks a bill's amounts once it leaves draft. The caller
 * also runs qboLock and the writes switch.
 */

export interface SplitLine {
  id: string;
  name: string;
  description: string;
  quantity: number;
  unitCost: number;
  cost: number;
  jobCostItemId: string;
  costCode: string;
}

export interface SplitResult {
  newDocId: string;
  externalId: string;
  moved: SplitLine[];
  /** The original bill's line total and line count before the split. */
  originalTotal: number;
  originalLineCount: number;
  /** Files copied to the new bill, and any that could not be. */
  filesCopied: number;
  fileErrors: string[];
  /** Lines that could not be removed from the original, as a message; "" when none. */
  leftover: string;
}

/** The next free "<ext>-N" on this job, from 2. The base leaves room for "-99"
 *  inside the 32-character cap, so every part of one split shares one base. */
async function nextExternalId(cfg: PaveConfig, jobId: string, ext: string): Promise<string> {
  const base = (ext || "SPLIT").trim().slice(0, EXTERNAL_ID_MAX - 4);
  const r = await pave(cfg, {
    job: {
      $: { id: jobId },
      documents: {
        $: { where: ["externalId", "like", `${base}-%`], size: 100 },
        nodes: { externalId: {} },
      },
    },
  });
  const taken = new Set<string>(
    (r?.job?.documents?.nodes ?? []).map((d: { externalId?: string }) => String(d.externalId ?? "")),
  );
  for (let n = 2; n < 100; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  throw new Error("This bill has been split too many times.");
}

/** The journal rows a split writes as it goes (src/lib/financialJournal.ts). */
export interface SplitJournal {
  record(events: JournalEventInput[]): Promise<void>;
}

/**
 * The lines still on the original after a split's deletes, as a message the
 * office acts on. "" when every delete took. Pure.
 */
export function leftoverLinesMessage(failed: { line: SplitLine; error: string }[], newDocId: string): string {
  if (!failed.length) return "";
  const names = failed.map((f) => `"${f.line.name || f.line.id}"`).join(", ");
  return (
    `The new bill (${newDocId}) holds every moved line, but ${failed.length} line(s) could not be removed from the ` +
    `original: ${names}. They now count on both bills — delete them from the original bill by hand.`
  );
}

export async function splitBill(
  cfg: PaveConfig,
  docId: string,
  lineIds: string[],
  opts: { journal?: SplitJournal } = {},
): Promise<SplitResult> {
  const r = await pave(cfg, {
    document: {
      $: { id: docId },
      id: {},
      type: {},
      status: {},
      name: {},
      subject: {},
      fromName: {},
      externalId: {},
      issueDate: {},
      dueDate: {},
      dueDays: {},
      qboIsIgnored: {},
      qboDocumentType: {},
      account: { id: {} },
      job: { id: {} },
      costItems: {
        $: { size: 100 },
        nodes: {
          id: {},
          name: {},
          description: {},
          quantity: {},
          unitCost: {},
          cost: {},
          costCode: { number: {} },
          jobCostItem: { id: {} },
        },
      },
      files: { nodes: { id: {}, name: {}, type: {}, url: {} } },
    },
  });
  const d = r?.document;
  if (!d?.id) throw new Error("Bill not found.");
  if (d.type !== "vendorBill") throw new Error("Only a vendor bill can be split.");
  if (d.status !== "draft") throw new Error("Only a draft bill can be split — JobTread locks a bill once it leaves draft.");
  const accountId = d.account?.id;
  const jobId = d.job?.id;
  if (!accountId || !jobId) throw new Error("This bill has no vendor or job, so it cannot be split.");

  const all: SplitLine[] = (d.costItems?.nodes ?? []).map((n: any) => ({
    id: String(n.id),
    name: String(n.name ?? ""),
    description: String(n.description ?? ""),
    quantity: typeof n.quantity === "number" ? n.quantity : 1,
    unitCost: typeof n.unitCost === "number" ? n.unitCost : 0,
    cost: typeof n.cost === "number" ? n.cost : 0,
    jobCostItemId: String(n.jobCostItem?.id ?? ""),
    costCode: String(n.costCode?.number ?? "").trim(),
  }));
  const pick = new Set(lineIds);
  const moved = all.filter((l) => pick.has(l.id));
  if (moved.length === 0) throw new Error("Pick at least one line to move.");
  if (moved.length !== pick.size) throw new Error("A picked line is not on this bill any more. Reload and try again.");
  if (moved.length === all.length) throw new Error("Leave at least one line on the original bill.");

  const [externalId, head] = await Promise.all([
    nextExternalId(cfg, jobId, String(d.externalId ?? "").trim()),
    getJobHeaderInfo(cfg, jobId),
  ]);

  const { id: newDocId } = await createVendorBill(cfg, {
    jobId,
    accountId,
    vendorName: d.fromName || "Vendor",
    subject: d.subject || d.fromName || "Vendor bill",
    externalId,
    issueDate: d.issueDate || new Date().toISOString().slice(0, 10),
    dueDate: d.dueDate || null,
    dueDays: typeof d.dueDays === "number" ? d.dueDays : null,
    taxAmount: 0,
    jobLocationName: head.name || undefined,
    jobLocationAddress: head.address || undefined,
    pushToQuickBooks: !d.qboIsIgnored,
    billType: isExpenseDoc(d) ? "Expense" : "Bill",
    // Every moved line in the ONE create (QBO_MONEY_AUDIT 2.12): a timeout can
    // no longer leave an empty new bill, or one holding only some of the lines.
    lines: moved.map((l) => ({
      name: l.name || "Line item",
      description: l.description,
      unitCost: l.unitCost,
      quantity: l.quantity,
      isTaxable: BILL_LINE_IS_TAXABLE,
      jobCostItemId: l.jobCostItemId || undefined,
      costCode: l.costCode || undefined,
    })),
  });

  // Journal BEFORE deleting: the record of each line exists even if the
  // function is cut off half way through the deletes.
  await opts.journal?.record([
    {
      action: "bill.create",
      entity: "bill",
      entityId: newDocId,
      docId: newDocId,
      jobId,
      field: "",
      after: { externalId, splitFrom: docId, lines: moved.length },
      beforeSource: "none",
      amount: moved.reduce((s, l) => s + l.cost, 0),
      meta: { source: "split-bill" },
    },
    ...moved.map((l) => ({
      action: "bill.split",
      entity: "line",
      entityId: l.id,
      docId,
      jobId,
      field: "",
      before: { docId, ...l },
      after: { docId: newDocId, externalId },
      beforeSource: "read" as const,
      amount: l.cost,
      meta: { newDocId },
    })),
  ]);

  // …then off the original. A failed delete is reported, never swallowed.
  const failed: { line: SplitLine; error: string }[] = [];
  for (const l of moved) {
    try {
      await deleteLine(cfg, l.id);
    } catch (e) {
      failed.push({ line: l, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (failed.length) {
    await opts.journal?.record(
      failed.map((f) => ({
        action: "line.delete",
        entity: "line",
        entityId: f.line.id,
        docId,
        jobId,
        field: "",
        before: { docId, ...f.line },
        after: "deleted",
        beforeSource: "read" as const,
        amount: f.line.cost,
        outcome: "error" as const,
        error: f.error,
        meta: { newDocId, step: "split: remove the moved line from the original" },
      })),
    );
  }

  // The invoice PDF on both, so each bill keeps its backup. Best-effort: a file
  // that will not copy leaves the split done and says so.
  let filesCopied = 0;
  const fileErrors: string[] = [];
  for (const f of d.files?.nodes ?? []) {
    if (!f?.url) continue;
    try {
      const res = await fetch(f.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      await attachFileToDocument(cfg, newDocId, bytes, f.type || res.headers.get("content-type") || "application/pdf", f.name || "invoice.pdf");
      filesCopied++;
    } catch (e) {
      fileErrors.push(`${f.name || "file"}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const originalTotal = all.reduce((s, l) => s + l.cost, 0);
  return {
    newDocId,
    externalId,
    moved,
    originalTotal,
    originalLineCount: all.length,
    filesCopied,
    fileErrors,
    leftover: leftoverLinesMessage(failed, newDocId),
  };
}
