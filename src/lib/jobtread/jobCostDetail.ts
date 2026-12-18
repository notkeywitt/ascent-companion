// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import type { UntaxedLine } from "@/lib/taxableLines";
import { DEPOSIT_CSI } from "@/lib/deposits";
import { _jobCostKey, cachedRef, JOB_COST_TTL_MS, pageAll, pageEach, pave, type PaveConfig } from "./core";
import { _isInvoicedToClient, _isOnAnyInvoice } from "./unbilled";
import { _costToCompleteByFullWalk, _sumCostByCostCode, CTC_ACTUAL_WHERE, CTC_BUDGET_WHERE } from "./codingQueue";
// ---------------------------------------------------------------------------
// JOB COST DETAIL  — the three-level tree behind the /jobs browser
// ---------------------------------------------------------------------------

/** One estimate line (level 3) — the Tracking Sheet's row granularity. */
export interface CostLine {
  id: string;
  name: string; // the line's OWN name, e.g. "Wood Decking - Labor"
  description?: string;
  quantity?: number;
  unit?: string; // unit.name, e.g. "sf" / "month"
  unitCost?: number;
  cost: number; // extended cost = the sheet's TOTAL
  costType?: string; // Labor / Materials / Subcontractor / Other
  isAllowance: boolean; // allowanceType is set on this line
}

/** Estimate money split by the Tracking Sheet's cost-type columns. */
export interface CostTypeSplit {
  labor: number; // ALLOWANCE/SUB/VENDOR's sibling — costType "Labor"
  allowance: number; // any line with an allowanceType
  sub: number; // costType "Subcontractor"
  vendor: number; // costType "Materials"
  other: number; // anything else, so the split always sums to budget
}

/** One cost code (level 2). */
export interface CostCodeRow {
  number: string;
  name: string; // the COST CODE's name
  division: string; // first two digits
  budget: number; // Σ approved customer-order line cost for this code
  bills: number; // Σ approved+pending vendor-bill cost
  labor: number; // Σ time-entry cost, every entry regardless of approval
  laborHours: number; // Σ time-entry minutes ÷ 60, every entry
  laborApproved: number; // Σ time-entry cost, isApproved entries only
  laborApprovedHours: number; // …of which, in hours
  invoiced: number; // Σ approved customer-invoice line cost, all time
  currentInvoice: number; // …of which the most recent invoice
  split: CostTypeSplit;
  lines: CostLine[];
}

/** One CSI division (level 1). */
export interface CostDivisionRow {
  division: string; // "01", "06", … ("—" when a code has no digits)
  name: string; // JobTread's parent cost-code name
  budget: number;
  bills: number;
  labor: number;
  laborHours: number;
  laborApproved: number;
  laborApprovedHours: number;
  invoiced: number;
  currentInvoice: number;
  split: CostTypeSplit;
  codes: CostCodeRow[];
}

/**
 * Which number the `budget` fields hold.
 * - `customerOrders` — JobTread's "Budgeted Cost": approved, includeInBudget
 *   customerOrder lines, so it absorbs approved change orders. The default.
 * - `budgetLeaves` — the base estimate (cost items with no document), used only
 *   when a job has no approved customer orders at all.
 */
export type BudgetBasis = "customerOrders" | "budgetLeaves";

export interface JobCostDetail {
  divisions: CostDivisionRow[];
  budgetBasis: BudgetBasis;
  budgetTotal: number;
  billsTotal: number;
  laborTotal: number;
  laborHoursTotal: number;
  invoicedTotal: number;
  currentInvoiceTotal: number;
  /** Name/date of the invoice behind `currentInvoice`, for the column header. */
  currentInvoiceLabel: string | null;
  /** Names of any query that fell back to the slow path, for the UI to surface. */
  degraded: string[];
}

export const emptySplit = (): CostTypeSplit => ({
  labor: 0,
  allowance: 0,
  sub: 0,
  vendor: 0,
  other: 0,
});

/** Which cost-type column a line lands in. Allowance wins — it is a line flag, not a type. */
export function splitKeyFor(costType: string | undefined, isAllowance: boolean): keyof CostTypeSplit {
  if (isAllowance) return "allowance";
  switch ((costType ?? "").trim().toLowerCase()) {
    case "labor":
      return "labor";
    case "subcontractor":
      return "sub";
    case "materials":
      return "vendor";
    default:
      return "other";
  }
}

export const addSplit = (into: CostTypeSplit, from: CostTypeSplit) => {
  into.labor += from.labor;
  into.allowance += from.allowance;
  into.sub += from.sub;
  into.vendor += from.vendor;
  into.other += from.other;
};

/**
 * Σ time-entry cost and minutes per cost-code number, summed BY JOBTREAD.
 * `where` narrows the entries counted (e.g. `["isApproved", true]`, confirmed
 * live 2026-08-06) — omit it for every entry regardless of approval.
 *
 * Same grouped-aggregate shape as `_sumCostByCostCode` (`timeEntries` is a
 * standard connection, so it takes `group`/`withValues`), which replaces the
 * browser's old full pagination of job.timeEntries. Rate is deliberately NOT
 * summed — an average of `hourlyRate` across entries is wrong when rates differ;
 * the UI derives it as cost ÷ hours.
 */
export async function _sumTimeByCostCode(
  cfg: PaveConfig,
  jobId: string,
  where?: unknown,
): Promise<Record<string, { cost: number; minutes: number }>> {
  const out: Record<string, { cost: number; minutes: number }> = {};
  await pageEach<any>(
    cfg,
    {
      label: "job.timeEntries grouped by cost code",
      query: (args) => ({
        job: {
          $: { id: jobId },
          id: {},
          timeEntries: {
            $: {
              // pages over GROUPS (one per cost code), not raw entries
              ...(where ? { where } : {}),
              group: {
                by: [["costItem", "costCode", "number"]],
                aggs: { total: { sum: "cost" }, mins: { sum: "minutes" } },
              },
              ...args,
            },
            withValues: {},
            nextPage: {},
          },
        },
      }),
      pick: (r) => r?.job?.timeEntries,
    },
    (rows) => {
      for (const row of rows) {
        const code = row?.costItem?.costCode?.number?.toString().trim();
        if (!code) continue;
        const e = (out[code] ??= { cost: 0, minutes: 0 });
        e.cost += row.total ?? 0;
        e.minutes += row.mins ?? 0;
      }
    },
  );
  return out;
}

/**
 * The pre-aggregate way: page every time entry and bucket here. Safety net
 * only. `approvedOnly` filters client-side (this walk has the raw nodes
 * already, so no second query is needed the way the aggregate path needs one).
 */
export async function _sumTimeByFullWalk(
  cfg: PaveConfig,
  jobId: string,
  approvedOnly = false,
): Promise<Record<string, { cost: number; minutes: number }>> {
  const out: Record<string, { cost: number; minutes: number }> = {};
  await pageEach<any>(
    cfg,
    {
      label: "job.timeEntries (full walk)",
      query: (args) => ({
        job: {
          $: { id: jobId },
          timeEntries: {
            $: args,
            nextPage: {},
            nodes: {
              cost: {},
              minutes: {},
              isApproved: {},
              costItem: { costCode: { number: {} } },
            },
          },
        },
      }),
      pick: (r) => r?.job?.timeEntries,
    },
    (rows) => {
      for (const n of rows) {
        if (approvedOnly && !n?.isApproved) continue;
        const code = n?.costItem?.costCode?.number?.toString().trim();
        if (!code) continue;
        const e = (out[code] ??= { cost: 0, minutes: 0 });
        e.cost += n.cost ?? 0;
        e.minutes += n.minutes ?? 0;
      }
    },
  );
  return out;
}

/**
 * The estimate lines behind the budget, with everything the Tracking-Sheet-style
 * table needs per line (quantity / unit / unit cost / cost type / allowance).
 *
 * `where` is applied SERVER-side, so JobTread returns only the lines that count
 * instead of every cost item on the job — the same trick that took
 * `_getJobBudgetUncached` from 1,209 scanned items to 86 returned. Confirmed
 * live 2026-08-04: on Otis Perkins the filtered query returns 115 lines in 2
 * pages / 654 ms against 1,220 items in 13 pages / 2,017 ms for the full walk,
 * with identical totals ($1,326,647.85).
 */
export async function _costItemLines(cfg: PaveConfig, jobId: string, where: unknown): Promise<any[]> {
  return pageAll<any>(cfg, {
    label: "job.costItems (estimate lines)",
    query: (args) => ({
      job: {
        $: { id: jobId },
        id: {},
        costItems: {
          $: { ...(where ? { where } : {}), ...args },
          nextPage: {},
          nodes: {
            id: {},
            name: {},
            description: {},
            quantity: {},
            unitCost: {},
            cost: {},
            unit: { name: {} },
            costType: { name: {} },
            allowanceType: {},
            document: { type: {}, status: {}, includeInBudget: {} },
            costCode: { number: {}, name: {}, parentCostCode: { number: {}, name: {} } },
          },
        },
      },
    }),
    pick: (r) => r?.job?.costItems,
  });
}

/**
 * Approved customer invoices on a job, newest issueDate first.
 *
 * Confirmed live 2026-08-04 across 5 jobs (Bunkhouse, Beach Shack, Otis Perkins,
 * Pole Barn, Car Barn): these invoices ARE fully CSI-coded — the sum of their
 * cost items matches the document-level `cost` to the penny, with nothing
 * uncoded (e.g. Otis Perkins, 235 lines over 43 cost codes, Δ = 0.00). That is
 * what makes the invoiced-per-cost-code columns safe to compute.
 */
export const INVOICED_WHERE = {
  and: [
    [["document", "type"], "customerInvoice"],
    [["document", "status"], "approved"],
  ],
};

export async function _approvedCustomerInvoices(
  cfg: PaveConfig,
  jobId: string,
): Promise<{ id: string; number: string; name: string; issueDate: string | null; cost: number }[]> {
  const r = await pave(cfg, {
    job: {
      $: { id: jobId },
      documents: {
        $: {
          size: 100,
          where: {
            and: [
              ["type", "customerInvoice"],
              ["status", "approved"],
            ],
          },
        },
        nodes: { id: {}, number: {}, name: {}, issueDate: {}, cost: {} },
      },
    },
  });
  const nodes: any[] = r?.job?.documents?.nodes ?? [];
  return nodes
    .map((n) => ({
      id: n.id,
      number: n.number != null ? String(n.number) : "",
      name: String(n.name ?? ""),
      issueDate: n.issueDate ?? null,
      cost: n.cost ?? 0,
    }))
    .sort((a, b) => String(b.issueDate ?? "").localeCompare(String(a.issueDate ?? "")));
}

/**
 * Every cost item in a month flagged `isTaxable: false` — on the month's vendor
 * BILLS and on the client INVOICES those bills reached.
 *
 * READ ONLY. It exists for the /taxable-lines worklist: a client invoice taxes
 * only the lines carrying the flag, so one cleared by mistake under-bills the
 * client sales tax Ascent still owes. `createLine` wrote `false` on every line
 * added to an existing bill until 2026-09-10, which is where most came from.
 *
 * THE TWO SIDES ARE FOUND DIFFERENTLY, and they have to be. A bill's issueDate
 * IS its billing period, so the month's bills are a date range. A client
 * invoice for August is raised in September and is often still a DRAFT WITH NO
 * ISSUE DATE AT ALL, so no date window can find it — the month's invoices are
 * the ones CARRYING the month's bills, which is the same rule the Apps Script
 * package now uses. Getting this wrong is what made August's package report
 * July's invoice (see _misPullInvoices).
 *
 * Nothing is filtered here — overhead jobs and sales-tax lines are dropped in
 * `buildTaxableLinesReport`, which is pure and tested. This only fetches.
 *
 * Cost-item NODES cannot be nested inside a paged `documents` connection (413),
 * so the invoice side is two phases: walk the invoices reading only aggregates,
 * then read the lines of the few that have any.
 */
export async function getUntaxedLines(
  cfg: PaveConfig,
  year: number,
  month: number,
): Promise<UntaxedLine[]> {
  const mm = String(month).padStart(2, "0");
  const first = `${year}-${mm}-01`;
  const last = `${year}-${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;

  const out: UntaxedLine[] = [];

  // ── The month's BILLS ────────────────────────────────────────────────────
  await pageEach<any>(
    cfg,
    {
      label: "organization.costItems (untaxed bill lines)",
      query: (args) => ({
        organization: {
          $: { id: cfg.orgId },
          costItems: {
            $: {
              where: {
                and: [
                  [["document", "type"], "=", "vendorBill"],
                  [["document", "status"], "in", ["draft", "pending", "approved"]],
                  [["document", "issueDate"], ">=", first],
                  [["document", "issueDate"], "<=", last],
                  [["isTaxable"], "=", false],
                ],
              },
              ...args,
            },
            nextPage: {},
            nodes: {
              id: {},
              name: {},
              cost: {},
              costCode: { number: {} },
              document: {
                id: {},
                number: {},
                issueDate: {},
                status: {},
                amountPaid: {},
                account: { name: {} },
                job: { id: {}, name: {}, location: { account: { name: {} } } },
                docLines: { _: "costItems", count: {} },
              },
            },
          },
        },
      }),
      pick: (r) => r?.organization?.costItems,
    },
    (rows) => {
      for (const n of rows) {
        const doc = n.document ?? {};
        const job = doc.job ?? {};
        out.push({
          id: String(n.id ?? ""),
          name: String(n.name ?? ""),
          cost: Number(n.cost) || 0,
          price: 0, // a vendor bill's lines carry no price
          costCode: String(n.costCode?.number ?? "").trim(),
          docKind: "bill",
          docId: String(doc.id ?? ""),
          docNumber: doc.number == null ? "" : String(doc.number),
          docIssueDate: String(doc.issueDate ?? "").slice(0, 10),
          docStatus: String(doc.status ?? ""),
          docLineCount: doc.docLines?.count ?? 0,
          docAmountPaid: Number(doc.amountPaid) || 0,
          vendor: String(doc.account?.name ?? "").trim(),
          jobId: String(job.id ?? ""),
          jobName: String(job.name ?? "").trim(),
          customerName: String(job.location?.account?.name ?? "").trim(),
        });
      }
    },
  );

  // ── The INVOICES those bills reached ─────────────────────────────────────
  const candidates: any[] = [];
  await pageEach<any>(
    cfg,
    {
      label: "organization.documents (customer invoices)",
      // 25: the two aliased aggregates below ride along at this size the way the
      // invoice review's do; nodes would not.
      size: 25,
      query: (args) => ({
        organization: {
          $: { id: cfg.orgId },
          documents: {
            $: {
              where: {
                and: [
                  [["type"], "customerInvoice"],
                  [["status"], "in", ["draft", "pending", "approved"]],
                ],
              },
              ...args,
            },
            nextPage: {},
            nodes: {
              id: {},
              number: {},
              issueDate: {},
              status: {},
              amountPaid: {},
              job: { id: {}, name: {}, location: { account: { name: {} } } },
              docLines: { _: "costItems", count: {} },
              monthBills: {
                _: "referencedDocuments",
                $: {
                  where: {
                    and: [
                      [["type"], "vendorBill"],
                      [["issueDate"], ">=", first],
                      [["issueDate"], "<=", last],
                    ],
                  },
                },
                count: {},
              },
              untaxed: {
                _: "costItems",
                $: { where: [["isTaxable"], "=", false] },
                count: {},
              },
            },
          },
        },
      }),
      pick: (r) => r?.organization?.documents,
    },
    (rows) => {
      for (const n of rows) {
        if (!(n.monthBills?.count > 0)) continue;
        if (!(n.untaxed?.count > 0)) continue;
        candidates.push(n);
      }
    },
  );

  // Phase two: the lines themselves, one read per invoice that has any.
  for (const inv of candidates) {
    const job = inv.job ?? {};
    const r: any = await pave(cfg, {
      document: {
        $: { id: inv.id },
        untaxed: {
          _: "costItems",
          $: { where: [["isTaxable"], "=", false], size: 100 },
          nodes: { id: {}, name: {}, cost: {}, price: {}, costCode: { number: {} } },
        },
      },
    });
    for (const n of (r?.document?.untaxed?.nodes ?? []) as any[]) {
      out.push({
        id: String(n.id ?? ""),
        name: String(n.name ?? ""),
        cost: Number(n.cost) || 0,
        price: Number(n.price) || 0,
        costCode: String(n.costCode?.number ?? "").trim(),
        docKind: "invoice",
        docId: String(inv.id ?? ""),
        docNumber: inv.number == null ? "" : String(inv.number),
        docIssueDate: String(inv.issueDate ?? "").slice(0, 10),
        docStatus: String(inv.status ?? ""),
        docLineCount: inv.docLines?.count ?? 0,
        docAmountPaid: Number(inv.amountPaid) || 0,
        vendor: "",
        jobId: String(job.id ?? ""),
        jobName: String(job.name ?? "").trim(),
        customerName: String(job.location?.account?.name ?? "").trim(),
      });
    }
  }

  return out;
}

/**
 * Is this cost code the DIVISION itself ("04 00 00", "26 00 00")? Everything
 * after the first two digits is zero. JobTread leaves these without a
 * parentCostCode — they ARE the parent — so their own name is the division's.
 */
export function isDivisionLevelCode(number: string): boolean {
  const digits = String(number ?? "").replace(/\D/g, "");
  return digits.length >= 4 && /^0+$/.test(digits.slice(2));
}

/**
 * Everything the /jobs browser needs for one job, as a division → cost code →
 * estimate line tree, in ~6 JobTread calls instead of the browser's old 13–33.
 *
 * Cached per job at JOB_COST_TTL_MS and dropped by `clearJobCostCaches()`, so a
 * bill write shows up immediately rather than waiting out the TTL.
 */
export function getJobCostDetail(cfg: PaveConfig, jobId: string): Promise<JobCostDetail> {
  return cachedRef(_jobCostKey("costdetail", cfg.orgId, jobId), JOB_COST_TTL_MS, () =>
    _getJobCostDetailUncached(cfg, jobId),
  );
}
export async function _getJobCostDetailUncached(cfg: PaveConfig, jobId: string): Promise<JobCostDetail> {
  const degraded: string[] = [];

  // 1. Budget side — approved customer-order lines, i.e. JobTread's own
  //    "Budgeted Cost" (server-filtered, with a client-filtered full walk as the
  //    safety net so the table can't go empty).
  let lineNodes: any[];
  try {
    lineNodes = await _costItemLines(cfg, jobId, CTC_BUDGET_WHERE);
  } catch {
    degraded.push("budget");
    const all = await _costItemLines(cfg, jobId, undefined);
    lineNodes = all.filter(
      (n) =>
        n?.document?.type === "customerOrder" &&
        n?.document?.status === "approved" &&
        n?.document?.includeInBudget,
    );
  }

  // Not every job's budget was issued as an approved customer order — measured
  // 2026-08-04, 8 of the org's 24 jobs have real budget leaves but no approved
  // customerOrder at all (Pole Barn: $319,530 of leaves, $0 of orders, against
  // $306,945 of bills). On those, the customer-order basis alone would render a
  // $0 budget and a six-figure red "over budget", so fall back to the base
  // estimate and tell the UI which basis it got rather than showing a number
  // that looks like a disaster.
  let budgetBasis: BudgetBasis = "customerOrders";
  if (lineNodes.reduce((s, n) => s + (n?.cost ?? 0), 0) === 0) {
    try {
      const leaves = await _costItemLines(cfg, jobId, [["document", "id"], null]);
      if (leaves.some((n) => (n?.cost ?? 0) !== 0)) {
        lineNodes = leaves;
        budgetBasis = "budgetLeaves";
      }
    } catch {
      degraded.push("budget fallback");
    }
  }

  // 2. Actual spend per cost code — approved + pending vendor bills. Reuses the
  //    exact predicate and aggregate the bill view's Remaining column runs on.
  let bills: Record<string, number>;
  try {
    bills = await _sumCostByCostCode(cfg, jobId, CTC_ACTUAL_WHERE);
  } catch {
    degraded.push("bills");
    ({ actual: bills } = await _costToCompleteByFullWalk(cfg, jobId));
  }

  // 3. Labor per cost code — time entries carry their own cost, so bills and
  //    labor never double-count. Fetched twice: every entry, and isApproved
  //    entries only — the Invoicing board's "include unapproved time" toggle
  //    switches between them with no extra round trip.
  let time: Record<string, { cost: number; minutes: number }>;
  let timeApproved: Record<string, { cost: number; minutes: number }>;
  try {
    [time, timeApproved] = await Promise.all([
      _sumTimeByCostCode(cfg, jobId),
      _sumTimeByCostCode(cfg, jobId, ["isApproved", true]),
    ]);
  } catch {
    degraded.push("labor");
    time = await _sumTimeByFullWalk(cfg, jobId);
    timeApproved = await _sumTimeByFullWalk(cfg, jobId, true);
  }

  // 4. Invoiced per cost code — approved customer-invoice lines, all time, plus
  //    the most recent invoice on its own so the view can separate CURRENT
  //    INVOICE from TOTAL PREVIOUSLY INVOICED the way the Tracking Sheet does.
  //    "Current" is the latest invoice by issueDate rather than a calendar
  //    window, so it can't drift from deriveBillingPeriod()'s 10th-to-10th rule.
  //    A month can hold TWO invoices (the normal one and a $0 warranty record,
  //    src/lib/warranty.ts), so "current" is every approved invoice issued in
  //    the latest invoice's month, not the single newest one.
  let invoiced: Record<string, number> = {};
  let currentInvoice: Record<string, number> = {};
  let currentInvoiceLabel: string | null = null;
  try {
    const invoices = await _approvedCustomerInvoices(cfg, jobId);
    if (invoices.length > 0) {
      invoiced = await _sumCostByCostCode(cfg, jobId, INVOICED_WHERE);
      const latest = invoices[0];
      const ym = String(latest.issueDate ?? "").slice(0, 7);
      const current = ym
        ? invoices.filter((i) => String(i.issueDate ?? "").slice(0, 7) === ym)
        : [latest];
      currentInvoice = await _sumCostByCostCode(
        cfg,
        jobId,
        current.length === 1
          ? [["document", "id"], latest.id]
          : [["document", "id"], "in", current.map((i) => i.id)],
      );
      const name =
        current.length === 1
          ? latest.name
          : current.map((i) => (i.number ? `#${i.number}` : i.name)).join(" + ");
      currentInvoiceLabel = latest.issueDate ? `${name} · ${latest.issueDate}` : name || null;
    }
  } catch {
    degraded.push("invoiced");
    invoiced = {};
    currentInvoice = {};
    currentInvoiceLabel = null;
  }

  // ---- fold into the tree ------------------------------------------------
  const codes = new Map<string, CostCodeRow>();
  // Three ways a division can get its name, best first: a child's
  // parentCostCode name, the division-level code's OWN name, that parent's
  // number. Kept apart so a later, better source still wins.
  const divisionNames = new Map<string, string>();
  const divisionSelfNames = new Map<string, string>();
  const divisionNumbers = new Map<string, string>();
  const divisionNameOf = (division: string) =>
    divisionNames.get(division) ??
    divisionSelfNames.get(division) ??
    divisionNumbers.get(division) ??
    (division === "—" ? "Uncategorized" : "");

  const codeRow = (
    number: string,
    name: string,
    parentName?: string,
    parentNumber?: string,
  ): CostCodeRow => {
    const digits = number.replace(/\D/g, "");
    const division = digits ? digits.slice(0, 2) : "—";
    if (parentName) divisionNames.set(division, divisionNames.get(division) ?? parentName);
    // A code that IS its division ("04 00 00 Masonry", "05 00 00 Metals") has no
    // parentCostCode in JobTread, so nothing else can name that division. Jobs
    // code straight to these, and without this the header read "04 04".
    if (name && isDivisionLevelCode(number))
      divisionSelfNames.set(division, divisionSelfNames.get(division) ?? name);
    if (parentNumber) divisionNumbers.set(division, divisionNumbers.get(division) ?? parentNumber);
    let row = codes.get(number);
    if (!row) {
      row = {
        number,
        name,
        division,
        budget: 0,
        bills: 0,
        labor: 0,
        laborHours: 0,
        laborApproved: 0,
        laborApprovedHours: 0,
        invoiced: 0,
        currentInvoice: 0,
        split: emptySplit(),
        lines: [],
      };
      codes.set(number, row);
    }
    if (!row.name && name) row.name = name;
    return row;
  };

  for (const n of lineNodes) {
    const number = n?.costCode?.number?.toString().trim();
    if (!number) continue;
    // The deposit is shown on its own card, never as a budget row (DEPOSITS_PLAN.md).
    if (number === DEPOSIT_CSI) continue;
    if (/^uncategorized\b/i.test(String(n?.name ?? "").trim())) continue;
    const row = codeRow(
      number,
      n?.costCode?.name ?? "",
      n?.costCode?.parentCostCode?.name,
      n?.costCode?.parentCostCode?.number,
    );
    const cost = typeof n?.cost === "number" ? n.cost : 0;
    const isAllowance = n?.allowanceType != null;
    const costType = n?.costType?.name ?? undefined;
    row.budget += cost;
    row.split[splitKeyFor(costType, isAllowance)] += cost;
    row.lines.push({
      id: n.id,
      name: String(n?.name ?? "").trim(),
      description: n?.description ?? undefined,
      quantity: typeof n?.quantity === "number" ? n.quantity : undefined,
      unit: n?.unit?.name ?? undefined,
      unitCost: typeof n?.unitCost === "number" ? n.unitCost : undefined,
      cost,
      costType,
      isAllowance,
    });
  }

  // Actuals can land on a code that has no budget line (coded to something never
  // estimated) — those must still appear, or the totals won't tie out.
  for (const [number, amount] of Object.entries(bills)) {
    codeRow(number, "").bills += amount;
  }
  for (const [number, t] of Object.entries(time)) {
    const row = codeRow(number, "");
    row.labor += t.cost;
    row.laborHours += t.minutes / 60;
  }
  for (const [number, t] of Object.entries(timeApproved)) {
    const row = codeRow(number, "");
    row.laborApproved += t.cost;
    row.laborApprovedHours += t.minutes / 60;
  }
  // Deposit lines are not invoiced work: a −$20,000 draw is no credit against
  // any cost code. The deposit card shows them instead.
  for (const [number, amount] of Object.entries(invoiced)) {
    if (number === DEPOSIT_CSI) continue;
    codeRow(number, "").invoiced += amount;
  }
  for (const [number, amount] of Object.entries(currentInvoice)) {
    if (number === DEPOSIT_CSI) continue;
    codeRow(number, "").currentInvoice += amount;
  }

  const divisions = new Map<string, CostDivisionRow>();
  for (const row of codes.values()) {
    row.lines.sort((a, b) => a.name.localeCompare(b.name));
    let d = divisions.get(row.division);
    if (!d) {
      d = {
        division: row.division,
        name: divisionNameOf(row.division),
        budget: 0,
        bills: 0,
        labor: 0,
        laborHours: 0,
        laborApproved: 0,
        laborApprovedHours: 0,
        invoiced: 0,
        currentInvoice: 0,
        split: emptySplit(),
        codes: [],
      };
      divisions.set(row.division, d);
    }
    d.budget += row.budget;
    d.bills += row.bills;
    d.labor += row.labor;
    d.laborHours += row.laborHours;
    d.laborApproved += row.laborApproved;
    d.laborApprovedHours += row.laborApprovedHours;
    d.invoiced += row.invoiced;
    d.currentInvoice += row.currentInvoice;
    addSplit(d.split, row.split);
    d.codes.push(row);
  }

  const out = [...divisions.values()].sort((a, b) => a.division.localeCompare(b.division));
  for (const d of out) d.codes.sort((a, b) => a.number.localeCompare(b.number));

  return {
    divisions: out,
    budgetBasis,
    budgetTotal: out.reduce((s, d) => s + d.budget, 0),
    billsTotal: out.reduce((s, d) => s + d.bills, 0),
    laborTotal: out.reduce((s, d) => s + d.labor, 0),
    laborHoursTotal: out.reduce((s, d) => s + d.laborHours, 0),
    invoicedTotal: out.reduce((s, d) => s + d.invoiced, 0),
    currentInvoiceTotal: out.reduce((s, d) => s + d.currentInvoice, 0),
    currentInvoiceLabel,
    degraded,
  };
}

/** One vendor-bill line behind a cost code's "bills" total in getJobCostDetail. */
export interface CostCodeBillContributor {
  id: string; // costItemId — matches JobBillLine.id, so a staged (unsynced) recode can be reconciled
  docId: string;
  code: string; // costCode.number, so the client groups without a second fetch
  vendor: string;
  label: string; // invoice # / externalId, falling back to the vendor
  issueDate: string | null;
  status: string; // draft | pending | approved
  lineName: string;
  cost: number;
}

/** One time entry behind a cost code's "labor" total in getJobCostDetail. */
export interface CostCodeTimeContributor {
  id: string;
  code: string;
  employee: string;
  startedAt: string | null;
  hours: number;
  cost: number;
  notes: string;
  isApproved: boolean;
}

export interface JobCostContributors {
  bills: CostCodeBillContributor[];
  time: CostCodeTimeContributor[];
}

/**
 * Every individual vendor-bill line and time entry behind getJobCostDetail's
 * per-code "bills" and "labor" totals — that function only ever returns the
 * sum (`_sumCostByCostCode` / `_sumTimeByCostCode` group server-side), so this
 * is what the Invoicing board's cost-code rail drills into on a click.
 *
 * Bills reuse the exact CTC_ACTUAL_WHERE predicate the totals are built from,
 * fetched at line granularity instead of grouped, with the same document
 * identity fields `getJobBillsForMonth` already reads (account/fromName,
 * externalId/number/subject, issueDate, status) — no new field, just a new
 * combination of already-confirmed ones. Time entries reuse the exact
 * unfiltered node shape `getUninvoicedBills` already fetches for the whole
 * job; grouping by cost code happens here instead of by month there.
 *
 * Fetched once per job (not once per code — the whole job's contributors come
 * back together and the client slices by `code`), and cached alongside
 * budget/CTC/costDetail at JOB_COST_TTL_MS, cleared by clearJobCostCaches().
 */
export function getJobCostContributors(
  cfg: PaveConfig,
  jobId: string,
): Promise<JobCostContributors> {
  return cachedRef(_jobCostKey("contributors", cfg.orgId, jobId), JOB_COST_TTL_MS, () =>
    _getJobCostContributorsUncached(cfg, jobId),
  );
}
export async function _getJobCostContributorsUncached(
  cfg: PaveConfig,
  jobId: string,
): Promise<JobCostContributors> {
  const billNodes = await pageAll<any>(cfg, {
    label: "job.costItems (bill contributors)",
    query: (args) => ({
      job: {
        $: { id: jobId },
        id: {},
        costItems: {
          $: { where: CTC_ACTUAL_WHERE, ...args },
          nextPage: {},
          nodes: {
            id: {},
            name: {},
            cost: {},
            costCode: { number: {} },
            document: {
              id: {},
              status: {},
              issueDate: {},
              createdAt: {},
              externalId: {},
              number: {},
              subject: {},
              fromName: {},
              account: { name: {} },
            },
          },
        },
      },
    }),
    pick: (r) => r?.job?.costItems,
  });

  const timeNodes = await pageAll<any>(cfg, {
    label: "job.timeEntries (labor contributors)",
    query: (args) => ({
      job: {
        $: { id: jobId },
        id: {},
        timeEntries: {
          $: args,
          nextPage: {},
          nodes: {
            id: {},
            cost: {},
            startedAt: {},
            minutes: {},
            notes: {},
            isApproved: {},
            user: { name: {} },
            costItem: { costCode: { number: {} } },
          },
        },
      },
    }),
    pick: (r) => r?.job?.timeEntries,
  });

  const bills: CostCodeBillContributor[] = billNodes
    .map((n) => {
      const d = n.document ?? {};
      const vendor = String(d?.account?.name ?? d?.fromName ?? "").trim() || "Unknown vendor";
      const ref = String(d?.externalId ?? d?.number ?? "").trim();
      return {
        id: n.id,
        docId: d.id,
        code: String(n?.costCode?.number ?? "").trim(),
        vendor,
        label: ref ? `${vendor} · ${ref}` : String(d?.subject ?? "").trim() || vendor,
        issueDate: d.issueDate ?? null,
        status: d.status ?? "",
        lineName: String(n?.name ?? "").trim(),
        cost: typeof n?.cost === "number" ? n.cost : 0,
      };
    })
    .filter((b) => b.code)
    .sort(
      (a, b) =>
        String(b.issueDate ?? "").localeCompare(String(a.issueDate ?? "")) || b.cost - a.cost,
    );

  const time: CostCodeTimeContributor[] = timeNodes
    .map((n) => ({
      id: n.id,
      code: String(n?.costItem?.costCode?.number ?? "").trim(),
      employee: n?.user?.name ?? "Unknown",
      startedAt: n.startedAt ?? null,
      hours: (n.minutes ?? 0) / 60,
      cost: typeof n?.cost === "number" ? n.cost : 0,
      notes: String(n?.notes ?? "").trim(),
      isApproved: Boolean(n?.isApproved),
    }))
    .filter((t) => t.code)
    .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));

  return { bills, time };
}


// Month and job-list reads live in jobMonthReads.ts; re-exported so callers keep one path.
export * from "./jobMonthReads";
