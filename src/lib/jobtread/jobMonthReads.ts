// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { _jobCostKey, cachedRef, pageAll, pageEach, pave, type PaveConfig, PaveTooManyPagesError } from "./core";
import { _isInvoicedToClient, _isOnAnyInvoice } from "./unbilled";
import { orgMonthWindow } from "./timeEntries";
import { _costToCompleteByFullWalk, _sumCostByCostCode } from "./codingQueue";

/** A bill as the coding board lists it — no CSI rollup, that comes from its lines. */
export interface MonthBill {
  id: string;
  label: string; // invoice # / externalId, falling back to the vendor
  /** Vendor Bill Number (JobTread externalId) — the invoice/bill number, editable
   *  in the board's Filing card. Null when the bill carries none. */
  externalId: string | null;
  /** JobTread's own document number, shown as the placeholder when there's no externalId. */
  number: string | null;
  vendor: string;
  cost: number;
  status: string; // draft | pending | approved
  issueDate: string | null;
  /** JobTread's "Payment Due" — when the vendor's invoice is due. Null when the
   *  bill runs on net terms (`dueDays`) instead. */
  dueDate: string | null;
  /** Net terms in days, set only when there is no explicit due date. */
  dueDays: number | null;
  /** When the bill was created in JobTread — newest-first is the board's order. */
  createdAt: string | null;
  /** "Bill" (payable, approves to pending) or "Expense" (already paid, approves to approved). */
  name: string;
  /** Legacy document tax field — non-zero only on a bill pushed before
   *  2026-09-05. A bill's real sales tax is its 88 80 00 line plus this. */
  nonRecoverableTax: number;
  /** Is JobTread's "Record Tax" toggle ON? Stored as `nonRecoverableTaxName` — a
   *  name means the bill shows a document tax row, null means the row is off.
   *  Under the 2026-09-05 model that row must not exist (src/lib/salesTax.ts), so
   *  a save turns it back off. */
  recordsTax: boolean;
  /** false = this bill will sync to QuickBooks on approval. */
  qboIsIgnored: boolean;
  /** QuickBooks "Push as": "bill" | "purchase" (Expense) | null (Bill). Read with
   *  `name` through `isExpenseDoc`. */
  qboDocumentType: string | null;
  /** Already on a customer invoice — the board renders these read-only. */
  invoiced: boolean;
  /** On a customer invoice of ANY status but denied — draft included. Wider
   *  than `invoiced`; see `_isOnAnyInvoice` for why the two differ. */
  onInvoice: boolean;
  /** Does an invoice exist for this job + month at all? Derived from the WHOLE
   *  month's bills before `includeInvoiced` filters any out, so it stays true
   *  in a month whose invoice already went out. Same for every row in one
   *  response — carried per bill so the row can decide its own state. */
  monthInvoiceExists: boolean;
  /** Attached files (the scanned invoice) — 0 means nothing to review against. */
  fileCount: number;
  /** Money recorded against the bill. Computed by JobTread from QuickBooks (see
   *  setBillStatus) — not settable here. A draft reads 0 / 0, so `balance === 0`
   *  alone does NOT mean paid; `billPaidState` reads the pair together. */
  amountPaid: number;
  /** Still owed on the bill: cost − amountPaid. */
  balance: number;
}

/**
 * The job's vendor bills whose Invoice Date falls in one month, excluding any
 * already on a customer invoice.
 *
 * `getUninvoicedBills` answers a bigger question (it also walks time entries and
 * the job's whole flat costItems connection to build a per-bill CSI rollup), and
 * the board needs neither: it derives per-code amounts from getBillLinesForJob,
 * which carries strictly more detail. Calling that here meant paying for the same
 * cost-item walk twice — measured 4.8 s for one board load.
 *
 * The month filter runs SERVER-side. Confirmed live 2026-08-05: the `>=` / `<=`
 * comparison operators work on `issueDate`, returning Otis Perkins' 43 July bills
 * in ONE page / 363 ms where the unnarrowed status-only walk needed 7 pages.
 * Falls back to the unnarrowed walk + in-script date filter if that form is ever
 * rejected. Page size stays 25 because `referencedDocuments` nested in a paged
 * documents connection 413s above that (the same reason getUninvoicedBills uses 25).
 *
 * NOTE the billing month here is simply the month of the bill's Invoice Date. The
 * 10th-of-the-month rule is an INGESTION convention (`deriveBillingPeriod`) that
 * decides which issueDate a newly-arrived bill is given — it is not a filter.
 *
 * `includeInvoiced` widens the list to a past, fully-invoiced month for VIEWING
 * (the Tracking Sheets board otherwise goes empty next to its own "Reconciled"
 * badge). Recoding an already-invoiced bill would change numbers already sent
 * to the client, so the board renders those bills read-only rather than gating
 * them out of the query entirely.
 */
export async function getJobBillsForMonth(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
  includeDrafts: boolean,
  includeInvoiced = false,
): Promise<MonthBill[]> {
  const mm = String(month).padStart(2, "0");
  const first = `${year}-${mm}-01`;
  const last = `${year}-${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
  const statuses = includeDrafts ? ["draft", "pending", "approved"] : ["pending", "approved"];

  const walk = (where: unknown): Promise<any[]> =>
    pageAll<any>(cfg, {
      label: "job.documents (the month's bills)",
      size: 25,
      query: (args) => ({
        job: {
          $: { id: jobId },
          documents: {
            $: { where, ...args },
            nextPage: {},
            nodes: {
              id: {},
              name: {},
              subject: {},
              externalId: {},
              number: {},
              fromName: {},
              cost: {},
              issueDate: {},
              dueDate: {},
              dueDays: {},
              createdAt: {},
              status: {},
              nonRecoverableTax: {},
              nonRecoverableTaxName: {},
              qboIsIgnored: {},
              qboDocumentType: {},
              amountPaid: {},
              balance: {},
              account: { name: {} },
              referencedDocuments: { nodes: { type: {}, status: {} } },
              files: { count: {} },
            },
          },
        },
      }),
      pick: (r) => r?.job?.documents,
    });

  let nodes: any[];
  try {
    nodes = await walk({
      and: [
        { "=": [{ field: "type" }, { value: "vendorBill" }] },
        { in: [{ field: "status" }, statuses.map((v) => ({ value: v }))] },
        { ">=": [{ field: "issueDate" }, { value: first }] },
        { "<=": [{ field: "issueDate" }, { value: last }] },
      ],
    });
  } catch (e) {
    // The expression-tree filter was rejected — retry with the tuple form. Too
    // much data is not a rejected filter, and the wider fallback (no date bound
    // at all) would only overflow harder.
    if (e instanceof PaveTooManyPagesError) throw e;
    nodes = await walk({
      and: [
        ["type", "vendorBill"],
        ["status", "in", statuses],
      ],
    });
  }

  const inMonth = (d?: string) => {
    const s = String(d ?? "").slice(0, 10);
    return s >= first && s <= last;
  };
  const isInvoiced = _isInvoicedToClient;
  // Computed BEFORE the includeInvoiced filter: once an invoice has gone out
  // its bills drop from the list, and asking the surviving rows whether the
  // month has an invoice would then always answer no — the exact case the
  // "left off the invoice" stripe exists to catch.
  const monthInvoiceExists = nodes.some((b) => inMonth(b.issueDate) && _isOnAnyInvoice(b));

  return (
    nodes
      .filter((b) => inMonth(b.issueDate) && (includeInvoiced || !isInvoiced(b)))
      .map((b) => {
        const vendor = String(b?.account?.name ?? b?.fromName ?? "").trim() || "Unknown vendor";
        const ref = String(b?.externalId ?? b?.number ?? "").trim();
        // Only Sunset bills show their invoice id: a Sunset statement is a stack
        // of many small invoices, so the invoice # is how you tell them apart.
        // Every other vendor is shown by name alone.
        const isSunset = /sunset/i.test(vendor);
        return {
          id: b.id,
          label: ref && isSunset ? `${vendor} · ${ref}` : vendor,
          externalId: b?.externalId ? String(b.externalId) : null,
          number: b?.number != null ? String(b.number) : null,
          vendor,
          cost: typeof b?.cost === "number" ? b.cost : 0,
          status: b?.status ?? "",
          issueDate: b?.issueDate ?? null,
          dueDate: b?.dueDate ? String(b.dueDate).slice(0, 10) : null,
          dueDays: typeof b?.dueDays === "number" ? b.dueDays : null,
          createdAt: b?.createdAt ?? null,
          name: b?.name ?? "Bill",
          nonRecoverableTax: typeof b?.nonRecoverableTax === "number" ? b.nonRecoverableTax : 0,
          recordsTax: b?.nonRecoverableTaxName != null,
          qboIsIgnored: !!b?.qboIsIgnored,
          qboDocumentType: b?.qboDocumentType ?? null,
          invoiced: isInvoiced(b),
          onInvoice: _isOnAnyInvoice(b),
          monthInvoiceExists,
          fileCount: typeof b?.files?.count === "number" ? b.files.count : 0,
          amountPaid: typeof b?.amountPaid === "number" ? b.amountPaid : 0,
          balance: typeof b?.balance === "number" ? b.balance : 0,
        };
      })
      // Newest first: the board is worked as bills arrive, so the ones that just
      // landed are the ones still needing coding. Falls back to issueDate then
      // cost so an older record with no createdAt still sorts predictably.
      .sort(
        (a, b) =>
          String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) ||
          String(b.issueDate ?? "").localeCompare(String(a.issueDate ?? "")) ||
          b.cost - a.cost,
      )
  );
}

/** One time entry, for the Bills list's "Time & labor" block. */
export interface MonthTimeEntry {
  id: string;
  employee: string;
  /**
   * The JobTread USER id behind `employee` — the same id JobTread's time page
   * filters on. Carried so a link out can open one person's entries rather
   * than the whole job's; a name cannot do that. "" when JT reports no user.
   */
  userId: string;
  startedAt: string | null;
  hours: number;
  cost: number;
  code: string;
  codeName: string;
  notes: string;
  isApproved: boolean;
  /**
   * The budget leaf this entry is coded to — the SAME `jobCostItemId` a bill
   * line points at, and what Labor Review re-points to recode the entry. Null
   * on an entry JobTread has no cost item for.
   */
  costItemId: string | null;
  /** The pay type (rate) the entry was logged under, e.g. "Regular Pay". */
  type: string;
  /**
   * The clock-out instant, null on an entry still running. Carried so an
   * editing surface can show — and rewrite — the actual window worked rather
   * than only the duration JobTread derived from it.
   */
  endedAt: string | null;
  /**
   * JobTread's OWN minute count. Usually endedAt − startedAt, but not always:
   * a break deduction makes it smaller. `hours` is this figure, not the span,
   * so an editor that rewrites the span must expect JobTread to recompute.
   */
  minutes: number;
  /**
   * The hourly rate STORED ON THE ENTRY — what `cost` was actually computed
   * from, and not necessarily what the person's pay type carries today.
   *
   * JobTread snapshots the rate when the entry is written and never revisits
   * it: probe-confirmed 2026-09-02, where two people's entries stayed at $65
   * for weeks after their membership was raised to $75, and one pay-type name
   * held two different rates inside a single month. Read this, never a rate
   * looked up live, when explaining a cost.
   */
  hourlyRate: number;
  /**
   * The non-denied customerInvoice ids this entry references (any status,
   * draft included) — the SAME "linked" question `referencedDocuments`
   * answers for a vendor bill, kept as raw ids rather than resolved so a
   * caller decides for itself what "invoiced" means for its own purpose (a
   * draft counts for some questions and not others — see
   * `invoiceReview/evidence.ts`).
   */
  invoiceIds: string[];
}

/**
 * A job's time entries whose startedAt falls in one month — labor shown
 * alongside the vendor bills it'll be invoiced next to, instead of only
 * living in the cost-code rail's total.
 *
 * The `startedAt` range narrows server-side — confirmed live 2026-08-06 on
 * job.timeEntries (same field, same `{and:[[path,op,value],...]}` shape
 * `getJobBillsForMonth` already uses for issueDate): an out-of-range window
 * came back empty, an in-range one didn't. Falls back to an unnarrowed walk +
 * client-side filter, the same safety net every other month-scoped query here
 * uses, if that shape is ever rejected.
 */
export async function getJobTimeEntriesForMonth(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
): Promise<MonthTimeEntry[]> {
  const { first, where: monthWhere, inMonth } = orgMonthWindow(year, month);

  const walk = (where: unknown): Promise<any[]> =>
    pageAll<any>(cfg, {
      label: "job.timeEntries (the month's entries)",
      // 50, not 100: referencedDocuments nested in a paged timeEntries
      // connection 413s at 100 (probed 2026-09-03, same rule getUninvoicedBills
      // and getInvoiceReconciliation already follow for this connection).
      size: 50,
      query: (args) => ({
        job: {
          $: { id: jobId },
          id: {},
          timeEntries: {
            $: { ...(where ? { where } : {}), ...args },
            nextPage: {},
            nodes: {
              id: {},
              cost: {},
              hourlyRate: {},
              startedAt: {},
              minutes: {},
              endedAt: {},
              notes: {},
              isApproved: {},
              type: {},
              user: { id: {}, name: {} },
              costItem: { id: {}, costCode: { number: {}, name: {} } },
              referencedDocuments: { nodes: { id: {}, type: {}, status: {} } },
            },
          },
        },
      }),
      pick: (r) => r?.job?.timeEntries,
    });

  let nodes: any[];
  try {
    nodes = await walk(monthWhere);
  } catch (e) {
    // Date filter rejected — fall back to the whole job, filtered here. Too much
    // data is not a rejected filter, and the unbounded walk would overflow too.
    if (e instanceof PaveTooManyPagesError) throw e;
    nodes = (await walk(undefined)).filter((n) => inMonth(n?.startedAt));
  }

  return nodes
    .filter((n) => inMonth(n?.startedAt))
    .map((n) => ({
      id: n.id,
      employee: n?.user?.name ?? "Unknown",
      userId: n?.user?.id ?? "",
      startedAt: n.startedAt ?? null,
      hours: (n.minutes ?? 0) / 60,
      cost: typeof n?.cost === "number" ? n.cost : 0,
      code: n?.costItem?.costCode?.number?.toString().trim() ?? "",
      codeName: n?.costItem?.costCode?.name ?? "",
      notes: String(n?.notes ?? "").trim(),
      isApproved: Boolean(n?.isApproved),
      costItemId: n?.costItem?.id ?? null,
      type: String(n?.type ?? "").trim(),
      endedAt: n.endedAt ?? null,
      minutes: typeof n?.minutes === "number" ? n.minutes : 0,
      hourlyRate: typeof n?.hourlyRate === "number" ? n.hourlyRate : 0,
      invoiceIds: ((n?.referencedDocuments?.nodes ?? []) as any[])
        .filter((ref) => ref?.type === "customerInvoice" && ref?.status !== "denied" && ref?.id)
        .map((ref) => ref.id as string),
    }))
    .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));
}

/**
 * One org-wide time entry for the monthly Labor Report — a MonthTimeEntry plus
 * the job it belongs to, because this pull spans every job at once.
 */
export interface OrgMonthTimeEntry extends MonthTimeEntry {
  /** JobTread's user email address — the QuickBooks Time `username` column. */
  username: string;
  jobId: string;
  jobName: string;
  customer: string;
}

/**
 * EVERY job's time entries for one month, for the monthly Labor Report.
 *
 * The org-wide twin of getJobTimeEntriesForMonth. It reads
 * `organization.timeEntries` — the same connection, one level up — so the report
 * covers labor logged against jobs nobody opened in Labor Review, which is the
 * whole point of a company-wide report.
 *
 * TWO PHASES, on purpose. The entry nodes carry only `job { id }`; the job's
 * customer comes from the already-cached getJobs() and is joined by id here.
 * Nesting `job { location { account { name } } }` inside a paged connection is
 * the 413 rule in JT_API_REFERENCE.md, and getJobs is a cached read this page
 * would very likely have warmed anyway.
 *
 * Closed jobs are included in that join (`getJobs(cfg, true)`): a job closed in
 * August still has July labor, and dropping it would silently shorten the month.
 *
 * It THROWS rather than returning a short month — see the walk below. The
 * report this feeds is what payroll reads, so "fewer rows than JobTread holds"
 * is the one answer it must never quietly give.
 */
export async function getOrgTimeEntriesForMonth(
  cfg: PaveConfig,
  year: number,
  month: number,
): Promise<OrgMonthTimeEntry[]> {
  const { first, where: monthWhere, inMonth } = orgMonthWindow(year, month);

  const walk = (where: unknown): Promise<any[]> =>
    pageAll<any>(cfg, {
      label: `organization.timeEntries in ${first.slice(0, 7)}`,
      // 200 pages × 100 = 20,000 entries. A month has run a few hundred, so this
      // is a runaway guard, not a limit — and pageAll THROWS on reaching it,
      // because a SILENTLY short month is the one failure a payroll report must
      // never have.
      maxPages: 200,
      query: (args) => ({
        organization: {
          $: { id: cfg.orgId },
          id: {},
          timeEntries: {
            $: { ...(where ? { where } : {}), ...args },
            nextPage: {},
            nodes: {
              id: {},
              cost: {},
              startedAt: {},
              endedAt: {},
              minutes: {},
              hourlyRate: {},
              notes: {},
              isApproved: {},
              type: {},
              user: { id: {}, name: {}, emailAddress: {} },
              job: { id: {} },
              costItem: { id: {}, costCode: { number: {}, name: {} } },
            },
          },
        },
      }),
      pick: (r) => r?.organization?.timeEntries,
    });

  // NO UNNARROWED FALLBACK, unlike the per-job twin above. One job's whole
  // history fits in a client-side filter; the ORG's does not, so a fallback
  // walk would hit the page cap somewhere in 2024 and hand back a month that
  // looks empty. If the narrowing shape is ever rejected, say so and stop.
  const nodes = await walk(monthWhere).catch((e) => {
    // Too many rows is its own answer and already says so. Anything else here
    // means the filter shape was refused.
    if (e instanceof PaveTooManyPagesError) throw e;
    throw new Error(
      `JobTread rejected the month filter on organization.timeEntries (${
        e instanceof Error ? e.message : String(e)
      }).`,
    );
  });

  const jobs = await getJobs(cfg, true);
  const jobById = new Map(jobs.map((j) => [j.id, j]));

  return nodes
    .filter((n) => inMonth(n?.startedAt))
    .map((n) => {
      const job = n?.job?.id ? jobById.get(n.job.id) : undefined;
      return {
        id: n.id,
        employee: n?.user?.name ?? "Unknown",
        userId: n?.user?.id ?? "",
        username: String(n?.user?.emailAddress ?? "").trim(),
        startedAt: n.startedAt ?? null,
        hours: (n.minutes ?? 0) / 60,
        cost: typeof n?.cost === "number" ? n.cost : 0,
        code: n?.costItem?.costCode?.number?.toString().trim() ?? "",
        codeName: n?.costItem?.costCode?.name ?? "",
        notes: String(n?.notes ?? "").trim(),
        isApproved: Boolean(n?.isApproved),
        costItemId: n?.costItem?.id ?? null,
        type: String(n?.type ?? "").trim(),
        endedAt: n.endedAt ?? null,
        minutes: typeof n?.minutes === "number" ? n.minutes : 0,
        hourlyRate: typeof n?.hourlyRate === "number" ? n.hourlyRate : 0,
        // Not read for the Labor Report — this query doesn't select
        // referencedDocuments (an org-wide connection is the wrong place to
        // add a second paged connection nested inside it), so this stays
        // empty rather than silently wrong.
        invoiceIds: [] as string[],
        jobId: n?.job?.id ?? "",
        jobName: job?.name ?? "",
        customer: job?.customer ?? "",
      };
    })
    .sort(
      (a, b) =>
        (a.employee ?? "").localeCompare(b.employee ?? "") ||
        String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")),
    );
}

/** One vendor-bill line, with the coding target the Invoicing board moves it between. */
export interface JobBillLine {
  id: string; // costItemId — what updateLine() edits
  docId: string; // the bill this line belongs to
  billStatus: string; // draft | pending | approved — draft cost isn't committed yet
  name: string;
  cost: number;
  quantity?: number;
  unitCost?: number;
  code: string; // costCode.number — always tracks jobCostItem's code (verified, see below)
  codeName: string;
  jobCostItemId: string | null; // the budget leaf it codes to; null = uncoded
}

/**
 * Every line on the given bills, in ONE query instead of one `getBillDetail` per
 * bill (30 bills would be 30 round trips).
 *
 * Confirmed live 2026-08-05 across 4 jobs / 793 vendor-bill cost items: a line's
 * `costCode` ALWAYS equals its `jobCostItem`'s cost code — zero mismatches. So
 * JobTread derives the line's code from its coding target, which is what makes
 * `updateLine({ jobCostItemId })` a complete recode with no second write.
 *
 * The document-id narrowing runs server-side; if that `where` shape is ever
 * rejected we fall back to walking the job's vendor-bill lines and filtering here,
 * so the board can't come up empty.
 */
export async function getBillLinesForJob(
  cfg: PaveConfig,
  jobId: string,
  docIds: string[],
): Promise<JobBillLine[]> {
  const wanted = new Set(docIds);
  if (wanted.size === 0) return [];

  const walk = (where: unknown): Promise<any[]> =>
    pageAll<any>(cfg, {
      label: "job.costItems (bill lines)",
      query: (args) => ({
        job: {
          $: { id: jobId },
          id: {},
          costItems: {
            $: { where, ...args },
            nextPage: {},
            nodes: {
              id: {},
              name: {},
              cost: {},
              quantity: {},
              unitCost: {},
              document: { id: {}, status: {} },
              costCode: { number: {}, name: {} },
              jobCostItem: { id: {} },
            },
          },
        },
      }),
      pick: (r) => r?.job?.costItems,
    });

  let nodes: any[];
  try {
    nodes = await walk({
      in: [{ field: ["document", "id"] }, [...wanted].map((v) => ({ value: v }))],
    });
  } catch (e) {
    // The `in` filter was rejected — fall back to every vendor-bill line on the
    // job. Too much data is not a rejected filter; the wider walk is worse.
    if (e instanceof PaveTooManyPagesError) throw e;
    nodes = await walk([["document", "type"], "vendorBill"]);
  }

  return nodes
    .filter((n) => n?.document?.id && wanted.has(n.document.id))
    .map((n) => ({
      id: n.id,
      docId: n.document.id,
      billStatus: n.document.status ?? "",
      name: String(n?.name ?? "").trim(),
      cost: typeof n?.cost === "number" ? n.cost : 0,
      quantity: typeof n?.quantity === "number" ? n.quantity : undefined,
      unitCost: typeof n?.unitCost === "number" ? n.unitCost : undefined,
      code: n?.costCode?.number?.toString().trim() ?? "",
      codeName: n?.costCode?.name ?? "",
      jobCostItemId: n?.jobCostItem?.id ?? null,
    }));
}

export interface JobRef {
  id: string;
  name: string;
  number?: string;
  customer?: string; // job.location.account.name
  address?: string; // job.location.formattedAddress (Google-normalized)
  // job.location.latitude/longitude — Google's geocode of that address, which
  // JobTread stores when the location is created. Null on a job whose address
  // never resolved, so every distance check has to tolerate a missing pair.
  lat?: number | null;
  lng?: number | null;
  closedOn?: string | null;
}

/** Org's jobs for the picker. Open jobs only by default, sorted by customer/name. */
export function getJobs(cfg: PaveConfig, includeClosed = false): Promise<JobRef[]> {
  return cachedRef(`jobs:${cfg.orgId}:${includeClosed}`, 5 * 60_000, () =>
    _getJobsUncached(cfg, includeClosed),
  );
}
export async function _getJobsUncached(cfg: PaveConfig, includeClosed = false): Promise<JobRef[]> {
  const out: JobRef[] = [];
  await pageEach<any>(
    cfg,
    {
      label: "organization.jobs",
      query: (args) => ({
        organization: {
          $: { id: cfg.orgId },
          id: {},
          jobs: {
            $: args,
            nextPage: {},
            nodes: {
              id: {},
              name: {},
              number: {},
              closedOn: {},
              location: {
                account: { name: {} },
                formattedAddress: {},
                latitude: {},
                longitude: {},
              },
            },
          },
        },
      }),
      pick: (r) => r?.organization?.jobs,
    },
    (rows) => {
      for (const n of rows) {
        if (!includeClosed && n.closedOn) continue;
        out.push({
          id: n.id,
          name: n.name,
          number: n.number,
          customer: n.location?.account?.name ?? "",
          address: n.location?.formattedAddress ?? "",
          lat: typeof n.location?.latitude === "number" ? n.location.latitude : null,
          lng: typeof n.location?.longitude === "number" ? n.location.longitude : null,
          closedOn: n.closedOn,
        });
      }
    },
  );
  return out.sort(
    (a, b) =>
      (a.customer ?? "").localeCompare(b.customer ?? "") ||
      (a.name ?? "").localeCompare(b.name ?? ""),
  );
}

/**
 * The open jobs one JobTread user is ADDED to — on the job's member list in
 * JobTread (job.aces → membership.user). The time clock lists only these.
 *
 * Every open job adds its people by name, none by role (checked live
 * 2026-10-17), so a membership match is the whole test.
 *
 * One aliased count per job, filtered to this user. Fetching each job's full
 * member list inside the paged jobs connection returns HTTP 413 (the 413 rule
 * in JT_API_REFERENCE.md); a filtered count does not.
 */
export function getUserJobIds(cfg: PaveConfig, userId: string): Promise<Set<string>> {
  return cachedRef(`userjobs:${cfg.orgId}:${userId}`, 5 * 60_000, () => _getUserJobIdsUncached(cfg, userId));
}
export async function _getUserJobIdsUncached(cfg: PaveConfig, userId: string): Promise<Set<string>> {
  const out = new Set<string>();
  await pageEach<any>(
    cfg,
    {
      label: "organization.jobs (user membership)",
      query: (args) => ({
        organization: {
          $: { id: cfg.orgId },
          id: {},
          jobs: {
            $: { ...args, where: { "=": [{ field: ["closedOn"] }, { value: null }] } },
            nextPage: {},
            nodes: {
              id: {},
              mine: {
                _: "aces",
                $: { where: { "=": [{ field: ["membership", "user", "id"] }, { value: userId }] } },
                count: {},
              },
            },
          },
        },
      }),
      pick: (r) => r?.organization?.jobs,
    },
    (rows) => {
      for (const n of rows) if ((n?.mine?.count ?? 0) > 0) out.add(n.id);
    },
  );
  return out;
}

/**
 * jobId → the job's "Phase" custom-field value, for the /jobs filter.
 *
 * Two phases on purpose: nesting `customFieldValues` inside the paged
 * organization.jobs connection returns HTTP 413 (the 413 rule in
 * JT_API_REFERENCE.md), so we look the field up once by name and then page its
 * values, each of which carries the job it belongs to. Same shape the Apps
 * Script project sync uses (`_jtProjCf(job, "Phase")`, JobTread.js).
 *
 * Cached at the same 5 min as `getJobs` — the two are always read together and a
 * Phase is a human edit in JobTread, not something the Companion writes.
 */
export function getJobPhaseMap(cfg: PaveConfig): Promise<Record<string, string>> {
  return cachedRef(`jobphase:${cfg.orgId}`, 5 * 60_000, () => _getJobPhaseMapUncached(cfg));
}
export async function _getJobPhaseMapUncached(cfg: PaveConfig): Promise<Record<string, string>> {
  const out: Record<string, string> = {};

  const cf = await pave(cfg, {
    organization: {
      $: { id: cfg.orgId },
      id: {},
      customFields: { $: { size: 100 }, nodes: { id: {}, name: {}, targetType: {} } },
    },
  });
  const fields: any[] = cf?.organization?.customFields?.nodes ?? [];
  const field =
    fields.find((f) => f?.name === "Phase" && f?.targetType === "job") ??
    fields.find((f) => f?.name === "Phase");
  if (!field?.id) return out; // no Phase field configured — the filter just shows nothing to filter on

  await pageEach<any>(
    cfg,
    {
      label: "customField.customFieldValues (job Phase)",
      query: (args) => ({
        customField: {
          $: { id: field.id },
          id: {},
          customFieldValues: { $: args, nextPage: {}, nodes: { value: {}, job: { id: {} } } },
        },
      }),
      pick: (r) => r?.customField?.customFieldValues,
    },
    (rows) => {
      for (const n of rows) {
        const jobId = n?.job?.id;
        if (!jobId || n?.value == null) continue;
        const v = typeof n.value === "string" ? n.value : String(n.value);
        if (v.trim()) out[jobId] = v.trim();
      }
    },
  );
  return out;
}
