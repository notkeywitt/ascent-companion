import { pageAll, type PaveConfig } from "./core";

/** One vendor bill as the lien waiver list reads it. */
export interface WaiverBill {
  id: string;
  number: number | null;
  vendorId: string;
  vendorName: string;
  jobId: string;
  jobName: string;
  /** "YYYY-MM-DD", or "". */
  issueDate: string;
  status: string;
  cost: number;
  amountPaid: number;
  balance: number;
  /** The newest payment's date, "YYYY-MM-DD", or "". */
  paidOn: string;
}

interface BillNode {
  id?: string;
  number?: number | null;
  issueDate?: string | null;
  status?: string | null;
  cost?: number | null;
  amountPaid?: number | null;
  balance?: number | null;
  account?: { id?: string; name?: string } | null;
  job?: { id?: string; name?: string } | null;
}

interface PaymentNode {
  document?: { id?: string } | null;
  payment?: { paidAt?: string | null } | null;
}

/** Most ids one `in` filter may name (PAVE_GOTCHAS: keep the filter small, or Pave answers 413). */
export const PAVE_ID_CHUNK = 100;

/** Split a list into batches of at most `size` (default 100). Never returns an empty batch. */
export function chunkIds<T>(ids: readonly T[], size = PAVE_ID_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** The newest payment date per bill, "YYYY-MM-DD", from the second-phase payment rows. */
export function newestPaymentByBill(rows: PaymentNode[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rows) {
    const id = r?.document?.id;
    const day = String(r?.payment?.paidAt ?? "").slice(0, 10);
    if (!id || !day) continue;
    if (day > (out.get(id) ?? "")) out.set(id, day);
  }
  return out;
}

/** Join the light bill rows to their newest payment date, leaving out void (`denied`) bills. */
export function joinWaiverBills(nodes: BillNode[], paidOn: Map<string, string>): WaiverBill[] {
  return nodes
    .filter((n) => n.status !== "denied")
    .map((n) => ({
      id: String(n.id ?? ""),
      number: typeof n.number === "number" ? n.number : null,
      vendorId: String(n.account?.id ?? ""),
      vendorName: String(n.account?.name ?? ""),
      jobId: String(n.job?.id ?? ""),
      jobName: String(n.job?.name ?? ""),
      issueDate: n.issueDate ? String(n.issueDate).slice(0, 10) : "",
      status: String(n.status ?? ""),
      cost: Number(n.cost) || 0,
      amountPaid: Number(n.amountPaid) || 0,
      balance: Number(n.balance) || 0,
      paidOn: paidOn.get(String(n.id ?? "")) ?? "",
    }));
}

/**
 * The vendor bills of the given vendors, read-only. Narrowed by issue date
 * (`sinceIso`) or by job (`jobId`), or both. A void bill (`denied`) is left out.
 *
 * Two phases (PAVE_GOTCHAS 413 rule). Phase 1 pages the light bill rows, one
 * read per 100 vendors so the `in` filter stays small. Phase 2 reads the
 * payments for those bills in a flat `organization.documentPayments` read,
 * 100 bill ids at a time, and joins them by bill id here.
 */
export async function getWaiverBills(
  cfg: PaveConfig,
  opts: { vendorIds: string[]; sinceIso?: string; jobId?: string },
): Promise<WaiverBill[]> {
  if (opts.vendorIds.length === 0) return [];
  const nodes: BillNode[] = [];
  for (const vendors of chunkIds(opts.vendorIds)) {
    const where: Record<string, unknown>[] = [
      { "=": [{ field: "type" }, { value: "vendorBill" }] },
      { in: [{ field: ["account", "id"] }, vendors.map((value) => ({ value }))] },
    ];
    if (opts.sinceIso) where.push({ ">=": [{ field: "issueDate" }, { value: opts.sinceIso }] });
    if (opts.jobId) where.push({ "=": [{ field: ["job", "id"] }, { value: opts.jobId }] });
    nodes.push(
      ...(await pageAll<BillNode>(cfg, {
        label: "organization.documents (lien waiver bills)",
        query: (args) => ({
          organization: {
            $: { id: cfg.orgId },
            id: {},
            documents: {
              $: { where: { and: where }, sortBy: [{ field: "issueDate", order: "desc" }], ...args },
              nextPage: {},
              nodes: {
                id: {},
                number: {},
                issueDate: {},
                status: {},
                cost: {},
                amountPaid: {},
                balance: {},
                account: { id: {}, name: {} },
                job: { id: {}, name: {} },
              },
            },
          },
        }),
        pick: (r) => r?.organization?.documents,
      })),
    );
  }
  nodes.sort((a, b) => String(b.issueDate ?? "").localeCompare(String(a.issueDate ?? "")));

  const live = nodes.filter((n) => n.status !== "denied" && n.id).map((n) => String(n.id));
  const payments: PaymentNode[] = [];
  for (const ids of chunkIds(live)) {
    payments.push(
      ...(await pageAll<PaymentNode>(cfg, {
        label: "organization.documentPayments (lien waiver bills)",
        query: (args) => ({
          organization: {
            $: { id: cfg.orgId },
            id: {},
            documentPayments: {
              $: { where: [["document", "id"], "in", ids], ...args },
              nextPage: {},
              nodes: { document: { id: {} }, payment: { paidAt: {} } },
            },
          },
        }),
        pick: (r) => r?.organization?.documentPayments,
      })),
    );
  }
  return joinWaiverBills(nodes, newestPaymentByBill(payments));
}
