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
  documentPayments?: { nodes?: { payment?: { paidAt?: string | null } | null }[] } | null;
}

/**
 * The vendor bills of the given vendors, read-only. Narrowed by issue date
 * (`sinceIso`) or by job (`jobId`), or both. A void bill (`denied`) is left out.
 *
 * `documentPayments` rides inside the paged connection with size 5: a bill has
 * one or two payments (probed 2026-11-03, `readSunsetStatementBills`), so it is
 * not the heavy kind of nesting the 413 rule is about.
 */
export async function getWaiverBills(
  cfg: PaveConfig,
  opts: { vendorIds: string[]; sinceIso?: string; jobId?: string },
): Promise<WaiverBill[]> {
  if (opts.vendorIds.length === 0) return [];
  const where: Record<string, unknown>[] = [
    { "=": [{ field: "type" }, { value: "vendorBill" }] },
    { in: [{ field: ["account", "id"] }, opts.vendorIds.map((value) => ({ value }))] },
  ];
  if (opts.sinceIso) where.push({ ">=": [{ field: "issueDate" }, { value: opts.sinceIso }] });
  if (opts.jobId) where.push({ "=": [{ field: ["job", "id"] }, { value: opts.jobId }] });
  const nodes = await pageAll<BillNode>(cfg, {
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
            documentPayments: { $: { size: 5 }, nodes: { payment: { paidAt: {} } } },
          },
        },
      },
    }),
    pick: (r) => r?.organization?.documents,
  });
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
      paidOn:
        (n.documentPayments?.nodes ?? [])
          .map((p) => String(p?.payment?.paidAt ?? "").slice(0, 10))
          .filter(Boolean)
          .sort()
          .pop() ?? "",
    }));
}
