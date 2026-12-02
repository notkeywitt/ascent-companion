/**
 * BILL DELETIONS — the pure rules (owner, 2026-12-01). Client-safe.
 *
 * Only admin deletes a bill. Office and lead MARK one for deletion, with a
 * reason; admin sees the list on the Bills page (Deletions tab) and deletes it.
 *
 * A delete removes the bill from JobTread outright. The old way — a void —
 * walked a draft through "pending", and JobTread pushed it to QuickBooks in
 * that instant, so voided Sunset drafts landed in QuickBooks as Expenses. A
 * delete pushes nothing. It is refused for a bill already in QuickBooks (the
 * QuickBooks lock, src/lib/qboLock.ts): the bookkeeper removes those there.
 *
 * The bill is not lost: before the delete, the app saves a full copy of it
 * (header, every line, the PDF's name) to `bill_deletions`. That row is the
 * bill's history from then on. The DB half is src/lib/billDeletions.ts.
 */

export type DeletionStatus = "marked" | "deleted" | "cancelled";

/** The bill as it stood when it was deleted — what the history shows. */
export interface BillSnapshot {
  id: string;
  vendor: string;
  jobId: string;
  jobName: string;
  customerName: string;
  number: string;
  externalId: string;
  type: string;
  status: string;
  issueDate: string;
  dueDate: string;
  cost: number;
  subject: string;
  lines: { name: string; description: string; quantity: number; unitCost: number; cost: number; costCode: string }[];
  files: string[];
  /** The QuickBooks id read just before the delete ("" = never in QuickBooks).
   *  Absent on copies saved before 2026-12-02 (QBO_MONEY_AUDIT 2.12). */
  qboId?: string;
  /** False when JobTread holds more lines or files than this copy kept, or the
   *  counts could not be read (QBO_MONEY_AUDIT 2.13). Absent before 2026-12-02. */
  complete?: boolean;
}

/** What the archive read adds to a bill's detail: the QuickBooks id and the
 *  true line and file counts (null when they could not be read). */
export interface SnapshotExtras {
  qboId?: string;
  lineCount?: number | null;
  fileCount?: number | null;
}

/** One row of `bill_deletions`, as the page and the bill card read it. */
export interface BillDeletion {
  id: number;
  docId: string;
  status: DeletionStatus;
  reason: string;
  vendor: string;
  jobId: string;
  jobName: string;
  number: string;
  externalId: string;
  issueDate: string;
  amount: number;
  billType: string;
  markedBy: string;
  markedAt: string;
  deletedBy: string;
  deletedAt: string;
  cancelledBy: string;
  cancelledAt: string;
  pdfUrl: string;
  lastError: string;
  snapshot: BillSnapshot | null;
}

/** The short facts a mark stores, so the list reads without a JobTread call. */
export type DeletionSummary = Pick<
  BillDeletion,
  "vendor" | "jobId" | "jobName" | "number" | "externalId" | "issueDate" | "amount" | "billType"
>;

export const MAX_REASON = 500;

/** Trim, collapse whitespace, cap. "" when nothing usable was given. */
export function cleanReason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
}

/** Who may mark a bill for deletion (and cancel a mark). */
export const canMarkForDeletion = (role: string): boolean =>
  role === "admin" || role === "office" || role === "lead";

/** Who may delete a bill. Admin only, by the owner's rule. */
export const canDeleteBill = (role: string): boolean => role === "admin";

/**
 * Bill, Expense or Credit, the way the office says it. JobTread keeps the label
 * in `name` and the QuickBooks "Push as" in `qboDocumentType`; either can carry
 * it, so read both (the same rule as isExpenseDoc).
 */
export function billTypeLabel(d: { name?: string | null; qboDocumentType?: string | null; cost?: number | null }): string {
  if (d.qboDocumentType === "vendorCredit" || d.qboDocumentType === "creditCardCredit" || d.name === "Credit") return "Credit";
  if (d.qboDocumentType === "purchase" || d.name === "Expense") return "Expense";
  if (typeof d.cost === "number" && d.cost < 0) return "Credit";
  return "Bill";
}

/** The bill detail shape /api/bill reads (src/lib/jobtread/codingQueue.ts). */
export interface DetailForSnapshot {
  header: {
    id?: string;
    name?: string;
    subject?: string;
    vendorName?: string;
    fromName?: string;
    jobName?: string;
    customerName?: string;
    number?: string | number;
    externalId?: string;
    status?: string;
    cost?: number;
    issueDate?: string;
    dueDate?: string;
    qboDocumentType?: string | null;
  };
  lines: {
    name?: string;
    description?: string | null;
    quantity?: number;
    unitCost?: number;
    cost?: number;
    costCode?: { number?: string; name?: string } | null;
  }[];
  files: { name?: string }[];
  jobId: string;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (v == null ? "" : String(v));

/**
 * The bill as the history keeps it. File URLs are left out on purpose: JobTread
 * signs them and they expire, so the history keeps the names, and the Drive
 * PDF's own link rides on the row (`pdfUrl`).
 */
export function snapshotFromDetail(d: DetailForSnapshot, docId: string, extras?: SnapshotExtras): BillSnapshot {
  const h = d.header ?? {};
  const archive = extras
    ? {
        qboId: str(extras.qboId),
        complete:
          typeof extras.lineCount === "number" &&
          typeof extras.fileCount === "number" &&
          (d.lines ?? []).length >= extras.lineCount &&
          (d.files ?? []).length >= extras.fileCount,
      }
    : {};
  return {
    ...archive,
    id: str(h.id) || docId,
    vendor: str(h.vendorName || h.fromName),
    jobId: str(d.jobId),
    jobName: str(h.jobName),
    customerName: str(h.customerName),
    number: str(h.number),
    externalId: str(h.externalId),
    type: billTypeLabel({ name: h.name, qboDocumentType: h.qboDocumentType, cost: h.cost }),
    status: str(h.status),
    issueDate: str(h.issueDate).slice(0, 10),
    dueDate: str(h.dueDate).slice(0, 10),
    cost: num(h.cost),
    subject: str(h.subject),
    lines: (d.lines ?? []).map((l) => ({
      name: str(l.name),
      description: str(l.description),
      quantity: num(l.quantity),
      unitCost: num(l.unitCost),
      cost: num(l.cost),
      costCode: [l.costCode?.number, l.costCode?.name].filter(Boolean).join(" "),
    })),
    files: (d.files ?? []).map((f) => str(f.name)).filter(Boolean),
  };
}

/** The short facts of a snapshot, for the row's own columns. */
export function summaryOf(s: BillSnapshot): DeletionSummary {
  return {
    vendor: s.vendor,
    jobId: s.jobId,
    jobName: s.jobName,
    number: s.number,
    externalId: s.externalId,
    issueDate: s.issueDate,
    amount: s.cost,
    billType: s.type,
  };
}

/** "Dec 1, 2026" from an ISO time or a YYYY-MM-DD date. "" for nothing. */
export function dateLabel(iso: string): string {
  if (!iso) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** "sara" from "sara@ascentbuildingco.com" — who did it, in a list. */
export const personLabel = (email: string): string => email.split("@")[0] || email || "someone";

/** "Sunset Builders Supply · Bill #428 · Bunkhouse" — one line for a list or a confirm. */
export function deletionLabel(d: Pick<BillDeletion, "vendor" | "billType" | "number" | "jobName">): string {
  return [d.vendor || "Unknown vendor", `${d.billType || "Bill"}${d.number ? ` #${d.number}` : ""}`, d.jobName]
    .filter(Boolean)
    .join(" · ");
}
