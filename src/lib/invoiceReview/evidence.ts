/**
 * Gathering the evidence a month's client-invoice review is judged on.
 *
 * This module does ALL the fetching and NONE of the judging — checks.ts is pure
 * and never touches the network. Keeping the split sharp is what lets the money
 * arithmetic be unit-tested against fixtures instead of against JobTread.
 *
 * ## What "this month's invoices" means
 *
 * Not "customerInvoice documents whose issueDate falls in the month" — that
 * definition would make the billing-period check vacuous, since every invoice
 * would be in the month by construction. The office's definition is the useful
 * one: the invoices that THIS MONTH'S BILLS landed on. So the roster is built
 * bills-first (`getMonthlyInvoiceJobs`), and each job's live invoices come from
 * `getInvoiceReconciliation`, which already resolves JobTread's denied-and-
 * re-issued invoice chain. An invoice reached that way but dated into another
 * month is then a real finding.
 *
 * ## The 413 rule
 *
 * `costItems` must never be nested inside a paged `documents` connection — the
 * Pave API answers HTTP 413 regardless of page size. Invoice headers are paged
 * at the job level; each invoice's LINES are fetched in a second phase, one
 * `document(id).costItems` call each. `referencedDocuments` is fine nested at
 * size 25, which is the size used here (the same one getUninvoicedBills uses).
 *
 * ## Drive and Gmail
 *
 * The Assistant has neither grant, so both go through the Apps Script bridge
 * (`listBillingFolder` and `listInvoiceEmails`, in
 * ascent-appscript/ClientInvoiceReview.js). Either failing is collected as a
 * WARNING and the review continues — a review that renders the math findings is
 * worth more than one that errors out because the script deployment was slow.
 *
 * The email leg additionally sets `emailChecked`, and the checks read it: a
 * mailbox that could not be searched must never look like a mailbox that was
 * searched and came back clean.
 *
 * ## The mail sweep, and where the matching happens
 *
 * The question the mailbox answers is NOT "did we send the client invoice" — it
 * is "did every vendor invoice that arrived actually become a bill". So the
 * sweep pulls all invoice-looking mail from the period's 10th-to-10th window
 * (out of ALL MAIL, archived included) and joins each one to JobTread HERE,
 * using the Daily Digest's own sender→vendor and bill→email matchers. checks.ts
 * then only has to read `matchedBillId`, which keeps it pure and testable.
 * Reusing the digest's matchers is deliberate: they are already tuned against a
 * year of this org's real mail, and two different answers to "is this the same
 * invoice" in one codebase would be worse than either.
 */
import { callAppsScript } from "@/lib/appsScript";
import { billMatchesEmail, matchVendor } from "@/lib/digest/checks/uncapturedBills";
import {
  getInvoiceReconciliation,
  getJobHeaderInfo,
  getJobTimeEntriesForMonth,
  getMonthlyInvoiceJobs,
  getOrgUsers,
  getVendorBills,
  getVendorEmails,
  getVendors,
  jtIsoToOrgLocal,
  pageEach,
  pave,
  type PaveConfig,
  type VendorBillRow,
  type VendorRef,
} from "@/lib/jobtread";

import { isSalesTaxLine, SALES_TAX_CSI } from "@/lib/salesTax";
import { cents, isNeverInvoiced } from "./types";
import { isDepositLine } from "./checks/shared";
import { loadSheetEvidence, type SheetEvidence } from "./sheetEvidence";
import { buildAddressIndex } from "@/lib/vendorMail";
import type {
  BackupFile,
  BillEmail,
  BillRef,
  InvoiceEvidence,
  InvoiceLine,
  InvoiceSourceItem,
  InvoiceTimeSource,
  JobEvidence,
  LaborEntryRef,
  MonthEvidence,
} from "./types";

/** How many jobs are gathered at once. Each job costs ~5 Pave calls plus one
 *  Apps Script round trip, so this trades the route's wall clock against
 *  JobTread's patience. Matches the digest's own per-job sweep. */
const CONCURRENCY = 4;

/** Guard on every cursor loop, so a pagination bug can't spin forever. */
const PAGE_GUARD = 100;

/**
 * How far back the wide duplicate check looks for an earlier copy of a bill.
 * Two months: Dirt Doctors #1289 was billed in October and again in November,
 * and a vendor's revised invoice (NS1866 → NS1866-R) arrives within weeks.
 */
export const PRIOR_BILL_DAYS = 62;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Bounded-concurrency map, preserving input order. (The digest's costVsInvoice
 *  check carries its own private copy; this one is scoped to the review.) */
async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * The Drive folder a billing month's backup is filed in.
 *
 * The FOLDER month is the billing month + 1 (June's costs are billed in July),
 * and December billing rolls the year root forward. Mirrors `_civFolderNames`
 * in ascent-appscript/ClientInvoiceReview.js and `resolveBillingFolder` in
 * Ingestion.js — all three must agree, so change them together.
 */
export function billingFolderRoot(year: number, month: number): string {
  const billIdx = month - 1;
  const folderIdx = (billIdx + 1) % 12;
  const folderYear = billIdx === 11 ? year + 1 : year;
  const mm = String(folderIdx + 1).padStart(2, "0");
  const yy = String(folderYear).slice(-2);
  return `/${folderYear} Invoicing/${mm} ${MONTH_NAMES[folderIdx]} ${yy} (${MONTH_NAMES[billIdx]} Billing)/`;
}

/** "2026-07" → { year: 2026, month: 7 }, or null when it isn't a month. */
export function parseYm(ym: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return { year, month };
}

/**
 * Every finalized vendor bill a job issued in the billing month, with the
 * client invoices it sits on.
 *
 * `invoiced` follows the convention the rest of the app already uses (see
 * getMonthlyInvoiceJobs): a bill is "billed to the client" when it references
 * ANY customerInvoice, whatever that invoice's status. `invoiceIds` is narrower
 * — only the LIVE invoices the bill points at directly. JobTread's re-issue
 * pattern means a bill can sit on a live invoice while only referencing the
 * denied original it replaced, so `invoiceIds` can be empty for a bill that is
 * genuinely invoiced. That is deliberate: the duplicate-billing check reads
 * `invoiceIds`, and under-reporting a duplicate is far safer than inventing one.
 */
async function loadMonthBills(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
  liveInvoiceIds: Set<string>,
  /** Non-denied invoice ids whose status is NOT "draft" — see
   *  BillRef.sentInvoiceIds. A subset of liveInvoiceIds. */
  sentInvoiceIds: Set<string>,
  statuses: string[] = ["pending", "approved"],
  /** Issue-date window, inclusive. Defaults to the billing month. */
  range?: { first: string; last: string },
): Promise<BillRef[]> {
  const mm = String(month).padStart(2, "0");
  const first = range?.first ?? `${year}-${mm}-01`;
  const last =
    range?.last ?? `${year}-${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;

  const bills: BillRef[] = [];
  await pageEach<any>(
    cfg,
    {
      label: "job.documents (review: the month's bills)",
      // 25, not 100: referencedDocuments nested in a paged documents
      // connection answers 413 at larger sizes (confirmed behavior).
      size: 25,
      maxPages: PAGE_GUARD,
      query: (args) => ({
        job: {
          $: { id: jobId },
          documents: {
            $: {
              where: {
                and: [
                  ["type", "vendorBill"],
                  ["status", "in", statuses],
                ],
              },
              ...args,
            },
            nextPage: {},
            nodes: {
              id: {},
              cost: {},
              issueDate: {},
              status: {},
              externalId: {},
              number: {},
              fromName: {},
              // The bill's sales tax. `cost` includes it either way — as the
              // 88 80 00 LINE now, or spread across the lines on a bill pushed
              // before 2026-09-05 — while the Drive filename carries the sheet's
              // PRE-TAX amounts, so the backup pairing needs it to compare like
              // with like. See BillRef.taxAmount.
              //
              // The line is read as a FILTERED AGGREGATE, not as nodes: nesting
              // cost-item nodes inside this paged connection returns 413, but an
              // aliased connection with a `where` and a `sum` rides along the same
              // way `costItems { count }` does. Probed live 2026-09-05 against
              // document 22Pd4uDiixE2 (count 1, costSum 54.04).
              nonRecoverableTax: {},
              // The lines JobTread will NOT tax on a client invoice. Read as a
              // filtered aggregate for the same reason the tax line below is:
              // cost-item NODES nested in this paged connection answer 413, an
              // aliased connection with a `where` plus aggregates rides along.
              untaxedLines: {
                _: "costItems",
                $: { where: [["isTaxable"], "=", false] },
                count: {},
                costSum: { _: "sum", $: "cost" },
              },
              salesTaxLines: {
                _: "costItems",
                $: { where: [["costCode", "number"], "=", SALES_TAX_CSI] },
                costSum: { _: "sum", $: "cost" },
              },
              // QuickBooks is the general ledger, and this flag decides whether
              // the cost ever reaches it. Read here so the qbo-push check has it.
              qboIsIgnored: {},
              // The document name and vendor id tell a historical-cost or
              // opening-balance document (kept out of QuickBooks on purpose).
              name: {},
              account: { id: {}, name: {} },
              // A count, not the lines themselves: the backup pairing needs only
              // how MANY lines there are, to size its rounding tolerance. Probed
              // 2026-09-03 — the aggregate rides along at size 25 beside
              // referencedDocuments without tipping the connection into a 413.
              costItems: { count: {} },
              referencedDocuments: { nodes: { id: {}, type: {} } },
            },
          },
        },
      }),
      pick: (r) => r?.job?.documents,
    },
    (rows) => {
      for (const b of rows) {
        const issued = String(b.issueDate ?? "").slice(0, 10);
        if (!issued || issued < first || issued > last) continue;
        const refs = (b.referencedDocuments?.nodes ?? []) as any[];
        const invoiceRefs = refs.filter((n) => n?.type === "customerInvoice" && n?.id);
        bills.push({
          id: b.id,
          vendor: b.account?.name ?? b.fromName ?? "",
          label: String(b.externalId || b.number || b.account?.name || b.fromName || b.id),
          cost: b.cost ?? 0,
          lineCount: b.costItems?.count ?? 0,
          // Line plus legacy field, summed rather than one preferred, so a bill
          // halfway through the migration reports all of its tax.
          taxAmount: (Number(b.salesTaxLines?.costSum) || 0) + (Number(b.nonRecoverableTax) || 0),
          untaxedLineCount: b.untaxedLines?.count ?? 0,
          untaxedCost: Number(b.untaxedLines?.costSum) || 0,
          status: b.status ?? "",
          invoiced: invoiceRefs.length > 0,
          invoiceIds: Array.from(
            new Set(invoiceRefs.map((n) => n.id as string).filter((id) => liveInvoiceIds.has(id))),
          ),
          sentInvoiceIds: Array.from(
            new Set(invoiceRefs.map((n) => n.id as string).filter((id) => sentInvoiceIds.has(id))),
          ),
          issueDate: issued,
          // null, not false, when the field is absent: a bill whose flag could
          // not be read must not be reported as one that WILL push.
          qboIsIgnored: typeof b.qboIsIgnored === "boolean" ? b.qboIsIgnored : null,
          externalId: String(b.externalId ?? "").trim(),
          docName: String(b.name ?? "").trim(),
          accountId: String(b.account?.id ?? "").trim(),
        });
      }
    },
  );

  return bills;
}

/** One client invoice's header and every line on it. */
async function loadInvoice(
  cfg: PaveConfig,
  jobId: string,
  invoiceId: string,
): Promise<InvoiceEvidence> {
  const h: any = await pave(cfg, {
    document: {
      $: { id: invoiceId },
      id: {},
      number: {},
      name: {},
      status: {},
      issueDate: {},
      dueDate: {},
      cost: {},
      price: {},
      priceWithTax: {},
      tax: {},
      taxRate: {},
      amountPaid: {},
      balance: {},
      referencedDocuments: { $: { size: 100 }, nodes: { id: {}, type: {} } },
    },
  });
  const d = h?.document ?? {};

  // Phase 2 — the lines. Nesting this inside the header query above would be
  // fine (the header isn't paged), but keeping it separate means a job with a
  // 300-line invoice pages cleanly instead of hitting the 100-node cap.
  const lines: InvoiceLine[] = [];
  await pageEach<any>(
    cfg,
    {
      label: "document.costItems (review: invoice lines)",
      maxPages: PAGE_GUARD,
      query: (args) => ({
        document: {
          $: { id: invoiceId },
          costItems: {
            $: args,
            nextPage: {},
            nodes: {
              id: {},
              name: {},
              description: {},
              quantity: {},
              unitCost: {},
              unitPrice: {},
              cost: {},
              price: {},
              isTaxable: {},
              costCode: { number: {}, name: {} },
            },
          },
        },
      }),
      pick: (r) => r?.document?.costItems,
    },
    (rows) => {
      for (const l of rows) {
        lines.push({
          id: l.id,
          name: l.name ?? "",
          description: l.description ?? "",
          code: l.costCode?.number ?? "",
          codeName: l.costCode?.name ?? "",
          quantity: l.quantity ?? 0,
          unitCost: l.unitCost ?? 0,
          unitPrice: l.unitPrice ?? 0,
          // The markup basis. Null/absent becomes 0, and every margin check
          // treats 0 as "no cost recorded, say nothing" rather than as free.
          //
          // `cost`/`unitCost` are documented costItem scalars (JT_API_REFERENCE),
          // but this is the first place the review reads them off a
          // customerInvoice line specifically. If they come back empty in
          // production, the margin checks go quiet rather than wrong — the
          // cost>0 guard sees to that — so the symptom to look for is silence,
          // not noise. Worth confirming against a live invoice once.
          cost: l.cost ?? 0,
          price: l.price ?? 0,
          isTaxable: l.isTaxable !== false,
        });
      }
    },
  );

  return {
    id: invoiceId,
    number: d.number == null ? "" : String(d.number),
    name: d.name ?? "",
    status: d.status ?? "",
    issueDate: String(d.issueDate ?? "").slice(0, 10),
    dueDate: String(d.dueDate ?? "").slice(0, 10),
    cost: d.cost ?? 0,
    price: d.price ?? 0,
    priceWithTax: d.priceWithTax ?? 0,
    tax: d.tax ?? 0,
    taxRate: d.taxRate ?? 0,
    amountPaid: d.amountPaid ?? 0,
    balance: d.balance ?? 0,
    lines,
    billIds: ((d.referencedDocuments?.nodes ?? []) as any[])
      .filter((n) => n?.type === "vendorBill" && n?.id)
      .map((n) => n.id as string),
    jtUrl: `https://app.jobtread.com/jobs/${encodeURIComponent(jobId)}/documents/${encodeURIComponent(invoiceId)}`,
  };
}

/**
 * The vendor-bill lines behind one client invoice, for the line reconciliation.
 *
 * One `job.costItems` walk filtered to the invoice's bills, not one query per
 * bill: an invoice can reference 50+ Sunset tickets. Probed live 2026-10-19 on
 * Berger Bunkhouse #379 — 55 bills, 148 lines, two pages. `costCode` nested in
 * this connection does not 413; it is a reference, not a heavy connection.
 *
 * Sales-tax lines are left out: they never belong on a client invoice, and the
 * sales-tax-line check owns the case where one does.
 */
async function loadBillSources(
  cfg: PaveConfig,
  jobId: string,
  billIds: string[],
): Promise<InvoiceSourceItem[]> {
  const out: InvoiceSourceItem[] = [];
  // Chunks keep the `in` list a sane size on a job with hundreds of tickets.
  for (let i = 0; i < billIds.length; i += 50) {
    const ids = billIds.slice(i, i + 50);
    await pageEach<any>(
      cfg,
      {
        label: "job.costItems (review: bill lines behind an invoice)",
        maxPages: PAGE_GUARD,
        query: (args) => ({
          job: {
            $: { id: jobId },
            costItems: {
              $: { where: [["document", "id"], "in", ids], ...args },
              nextPage: {},
              nodes: {
                name: {},
                description: {},
                cost: {},
                costCode: { number: {} },
                document: { id: {} },
              },
            },
          },
        }),
        pick: (r) => r?.job?.costItems,
      },
      (rows) => {
        for (const n of rows) {
          if (isSalesTaxLine(n)) continue;
          out.push({
            kind: "bill",
            sourceId: n?.document?.id ?? "",
            code: String(n?.costCode?.number ?? "").trim(),
            costs: [Number(n?.cost) || 0],
          });
        }
      },
    );
  }
  return out;
}

/**
 * The time entries on one client invoice, whatever month they were worked in.
 * `document.referencedTimeEntries` — probed live 2026-10-19 on Berger Main
 * House #25: a paged connection, 20 entries, the same set the job's own
 * entries reference back.
 */
async function loadTimeSources(cfg: PaveConfig, invoiceId: string): Promise<InvoiceTimeSource[]> {
  const out: InvoiceTimeSource[] = [];
  await pageEach<any>(
    cfg,
    {
      label: "document.referencedTimeEntries (review: time behind an invoice)",
      maxPages: PAGE_GUARD,
      query: (args) => ({
        document: {
          $: { id: invoiceId },
          referencedTimeEntries: {
            $: args,
            nextPage: {},
            nodes: {
              id: {},
              cost: {},
              minutes: {},
              startedAt: {},
              type: {},
              user: { name: {} },
              costItem: { costCode: { number: {} } },
            },
          },
        },
      }),
      pick: (r) => r?.document?.referencedTimeEntries,
    },
    (rows) => {
      for (const t of rows) {
        out.push({
          id: t.id,
          employee: t?.user?.name ?? "Unknown",
          payType: String(t?.type ?? "").trim(),
          code: String(t?.costItem?.costCode?.number ?? "").trim(),
          day: jtIsoToOrgLocal(t?.startedAt ?? "").slice(0, 10),
          hours: (Number(t?.minutes) || 0) / 60,
          cost: Number(t?.cost) || 0,
        });
      }
    },
  );
  return out;
}

/** "YYYY-MM-DD" of a day `days` before the 1st of a month. */
function daysBeforeMonth(year: number, month: number, days: number): string {
  const d = new Date(Date.UTC(year, month - 1, 1 - days));
  return d.toISOString().slice(0, 10);
}

/** The backup PDFs filed for one job in one billing month, via Apps Script. */
async function loadFolder(
  year: number,
  month: number,
  customer: string,
  job: string,
): Promise<{ folder: JobEvidence["folder"]; warning?: string }> {
  const r = await callAppsScript<{
    ok?: boolean;
    error?: string;
    path?: string;
    found?: boolean;
    folderId?: string;
    files?: BackupFile[];
    truncated?: boolean;
    missingAt?: string;
  }>({ action: "listBillingFolder", month, year, customer, job });

  if (r.error) return { folder: null, warning: `Drive listing failed for ${customer}: ${r.error}` };
  const d = r.data ?? {};
  if (d.ok === false) {
    return {
      folder: null,
      warning: `Drive listing failed for ${customer}: ${d.error ?? "unknown"}`,
    };
  }
  return {
    folder: {
      path: d.path ?? "",
      found: d.found === true,
      folderId: d.folderId ?? "",
      files: Array.isArray(d.files) ? d.files : [],
      truncated: d.truncated === true,
      missingAt: d.missingAt,
    },
  };
}

/** Most distinct vendors whose bill lists are pulled to match the mail against.
 *  Mirrors the digest's own cap — one JobTread read each, and a month rarely
 *  touches more than this many. */
const MAX_VENDOR_LOOKUPS = 40;

/** How close a bill's date must be to the email's arrival to be "the same
 *  invoice", and how close the amounts. Same values the Daily Digest's
 *  uncaptured-bills check has been running on. */
const MAIL_MATCH = { matchWindowDays: 21, amountTolerance: 0.12 };

/**
 * Senders whose mail intentionally never becomes a JobTread bill of its own.
 *
 * Sunset Builders Supply bills on a monthly STATEMENT, and its per-ticket mail
 * is handled by a dedicated OCR path — matching each ticket email to a bill
 * one-for-one would report dozens of false misses every month. Same reasoning
 * (and same list) as the digest's `excludeVendors`.
 */
const MAIL_EXCLUDE_SENDERS = ["sunsetbuilderssupply.com"];

interface RawEmail {
  threadId?: string;
  subject?: string;
  from?: string;
  fromAddress?: string;
  fromName?: string;
  fromDomain?: string;
  date?: string;
  attachmentCount?: number;
  subjectAmount?: number | null;
  threadUrl?: string;
  labels?: string[];
}

/**
 * Every vendor invoice that arrived in the billing period, joined to the
 * JobTread bill it became.
 *
 * Three phases: pull the mail (one Apps Script call), resolve each sender to a
 * JobTread vendor account (one cached org-wide read), then pull each matched
 * vendor's bills once and look for the invoice among them.
 *
 * `checked: false` on an email means its vendor's bills could not be read, so
 * the absence of a match proves nothing — checks.ts must not flag it. Losing one
 * vendor to a failed read must never turn into a false accusation.
 */
async function loadPeriodMail(
  cfg: PaveConfig,
  year: number,
  month: number,
): Promise<{
  emails: BillEmail[];
  window: { first: string; last: string } | null;
  truncated: boolean;
  warning?: string;
}> {
  const r = await callAppsScript<{
    ok?: boolean;
    error?: string;
    window?: { first: string; last: string };
    truncated?: boolean;
    emails?: RawEmail[];
  }>(
    { action: "listPeriodBillEmails", month, year },
    // A month of All Mail is a few hundred threads. 120s was not enough for a
    // full month (2026-10-19: "Apps Script timed out after 120000ms"), so the
    // sweep now starts alongside the JobTread reads (see loadMonthEvidence) and
    // may use most of the route's 300s. The Apps Script side was sped up at
    // the same time — batched reads, no attachment downloads.
    { timeoutMs: 240_000 },
  );

  if (r.error) {
    return {
      emails: [],
      window: null,
      truncated: false,
      warning: `The office mailbox could not be searched: ${r.error}`,
    };
  }
  const d = r.data ?? {};
  if (d.ok === false) {
    return {
      emails: [],
      window: null,
      truncated: false,
      warning: `The office mailbox could not be searched: ${d.error ?? "unknown"}`,
    };
  }

  const raw = (d.emails ?? []).filter((e) => {
    const hay = `${e.fromName ?? ""} ${e.fromAddress ?? ""} ${e.fromDomain ?? ""}`.toLowerCase();
    return !MAIL_EXCLUDE_SENDERS.some((x) => hay.includes(x));
  });

  const base = (e: RawEmail): BillEmail => ({
    threadId: e.threadId ?? "",
    subject: e.subject ?? "(no subject)",
    from: e.from ?? "",
    fromAddress: e.fromAddress ?? "",
    fromName: e.fromName ?? "",
    fromDomain: e.fromDomain ?? "",
    date: e.date ?? "",
    attachmentCount: e.attachmentCount ?? 0,
    subjectAmount: typeof e.subjectAmount === "number" ? e.subjectAmount : null,
    threadUrl: e.threadUrl ?? "",
    labels: Array.isArray(e.labels) ? e.labels : [],
    vendorId: "",
    vendorName: "",
    matchedBillId: "",
    nearBillId: "",
    nearBillCost: 0,
    checked: false,
  });

  if (!raw.length) {
    return { emails: [], window: d.window ?? null, truncated: d.truncated === true };
  }

  // Phase 2 — sender → JobTread vendor account: the address on file first
  // (the vendor Email field), then the name and domain.
  let vendors: VendorRef[] = [];
  let byAddress: ReturnType<typeof buildAddressIndex>["byAddress"] | undefined;
  try {
    try {
      const rows = await getVendorEmails(cfg);
      vendors = rows;
      byAddress = buildAddressIndex(
        rows.flatMap((v) => v.addresses.map((address) => ({ vendorId: v.id, vendorName: v.name, address }))),
      ).byAddress;
    } catch {
      vendors = await getVendors(cfg); // the Email field could not be read: name and domain only
    }
  } catch (e) {
    return {
      emails: raw.map(base),
      window: d.window ?? null,
      truncated: d.truncated === true,
      warning:
        `Vendors could not be read, so arriving invoices could not be matched to bills — ` +
        `${e instanceof Error ? e.message : "unknown error"}`,
    };
  }

  const out: BillEmail[] = [];
  const byVendor = new Map<string, { vendor: VendorRef; emails: BillEmail[] }>();
  for (const e of raw) {
    const row = base(e);
    const v = matchVendor(row, vendors, byAddress);
    if (v) {
      row.vendorId = v.id;
      row.vendorName = v.name;
      const slot = byVendor.get(v.id) ?? { vendor: v, emails: [] };
      slot.emails.push(row);
      byVendor.set(v.id, slot);
    }
    out.push(row);
  }

  // Phase 3 — one bill list per distinct vendor, then match.
  let looked = 0;
  for (const { vendor, emails: mine } of byVendor.values()) {
    if (looked >= MAX_VENDOR_LOOKUPS) break;
    looked++;
    let bills: VendorBillRow[] = [];
    try {
      bills = await getVendorBills(cfg, vendor.id);
    } catch {
      continue; // `checked` stays false — see the doc note above.
    }
    for (const row of mine) {
      row.checked = true;
      const hit = bills.find((b) => billMatchesEmail(b, row.date, row.subjectAmount, MAIL_MATCH));
      if (hit) {
        row.matchedBillId = hit.id;
        continue;
      }
      // No match, and the email printed an amount — so the amount is what
      // rejected it. Re-run the match on the DATE WINDOW ALONE (passing a null
      // amount is exactly that predicate). One bill in the window and it is
      // unambiguous which invoice this is; the amounts simply disagree. Two or
      // more and we cannot say which, so we say nothing and let the ordinary
      // "never captured" finding stand.
      if (row.subjectAmount == null || row.subjectAmount <= 0) continue;
      const inWindow = bills.filter((b) => billMatchesEmail(b, row.date, null, MAIL_MATCH));
      if (inWindow.length === 1 && inWindow[0].cost > 0) {
        row.nearBillId = inWindow[0].id;
        row.nearBillCost = inWindow[0].cost;
      }
    }
  }

  return { emails: out, window: d.window ?? null, truncated: d.truncated === true };
}

/**
 * Everything the review needs for one billing month.
 *
 * Per-job failures are collected as warnings rather than thrown: one job whose
 * reconciliation errors out must not cost the office the other eleven.
 */
/**
 * The org's CURRENT rate card: employee name → pay-type name → hourly rate.
 *
 * This is the reference the labor-rate check measures each entry against. It
 * comes from the memberships, which is where a rate actually lives — JobTread
 * has no central pay-type catalog (see the labor-rates page), so every person
 * carries their own copy and two people can hold the same pay-type name at
 * different rates.
 *
 * Returns null when the grant cannot read per-member pay types (it needs the
 * `createTimeEntryForMembership` action). Null means the check is SKIPPED, and
 * the caller says so — a rate check that silently passes because it had no
 * reference is worse than no check.
 */
async function loadLaborRates(
  cfg: PaveConfig,
): Promise<{ rates: Map<string, Map<string, number>> | null; warning?: string }> {
  try {
    const users = await getOrgUsers(cfg);
    const rates = new Map<string, Map<string, number>>();
    let sawTypes = false;
    for (const u of users) {
      if (!u.types) continue;
      sawTypes = true;
      const byName = new Map<string, number>();
      for (const t of u.types) {
        if (typeof t.hourlyRate === "number") byName.set(t.name.trim(), t.hourlyRate);
      }
      rates.set(u.name.trim(), byName);
    }
    // Every member came back without types ⇒ the grant can't read them.
    if (!sawTypes) {
      return {
        rates: null,
        warning: "Labor rates were not checked — this grant cannot read per-member pay types.",
      };
    }
    return { rates };
  } catch (e) {
    return {
      rates: null,
      warning: `Labor rates were not checked — ${e instanceof Error ? e.message : "unknown error"}.`,
    };
  }
}

/**
 * One job's month of time entries, reduced to what the rate check reads.
 *
 * The CALENDAR month, deliberately, not the 10th-to-10th billing window every
 * other loader here uses. This is the same window Labor Review and the monthly
 * Labor Report use, and those are what the office reconciles the sheet against
 * — a rate anomaly reported over a different window than the one they are
 * looking at is a rate anomaly they cannot find.
 */
async function loadMonthLabor(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
  /** Non-denied invoice ids (draft included) — see LaborEntryRef.invoiceIds. */
  liveInvoiceIds: Set<string>,
): Promise<LaborEntryRef[]> {
  const entries = await getJobTimeEntriesForMonth(cfg, jobId, year, month);
  return entries.map((t) => ({
    id: t.id,
    employee: t.employee,
    payType: String(t.type ?? "").trim(),
    rate: t.hourlyRate,
    hours: t.hours,
    cost: t.cost,
    code: t.code,
    day: jtIsoToOrgLocal(t.startedAt ?? "").slice(0, 10),
    invoiceIds: t.invoiceIds.filter((id) => liveInvoiceIds.has(id)),
  }));
}

export async function loadMonthEvidence(
  cfg: PaveConfig,
  year: number,
  month: number,
  opts: {
    email?: boolean;
    /**
     * Load only these jobs. Used by the pre-send gate, which checks ONE job
     * before its invoice goes out and has no reason to sweep the other eleven.
     *
     * The roster query still runs — it is one call and it is how a job's name
     * and customer are resolved — but the expensive per-job work (bills,
     * invoices, the Drive folder listing) is skipped for everything else.
     *
     * ⚠️ Evidence loaded this way is NOT a month. Any check that reasons about
     * the whole month is wrong against it — see the `scopes` option on
     * `runChecks`, which is how the pre-send gate leaves those out.
     */
    onlyJobIds?: string[];
  } = {},
): Promise<MonthEvidence> {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const monthLabel = `${MONTH_NAMES[month - 1]} ${year}`;
  const warnings: string[] = [];
  /** Jobs with a failed read — see MonthEvidence.unreadJobIds. */
  const unread = new Set<string>();

  // The roster: every job with bills in the billing month, invoiced or not,
  // drafts included — a job whose whole month is still in draft is precisely
  // the one the review needs to shout about.
  // The mailbox sweep is the slowest single read and needs nothing from the
  // jobs, so it starts now and runs alongside them instead of after them.
  // Awaited at the end; it never rejects (failures come back as `warning`).
  const mailPending =
    opts.email !== false
      ? loadPeriodMail(cfg, year, month).catch((e) => ({
          emails: [] as BillEmail[],
          window: null,
          truncated: false,
          warning: `The office mailbox could not be searched: ${e instanceof Error ? e.message : "unknown error"}`,
        }))
      : null;

  // The Tracking Sheets, for the whole month only: a one-job check has no use
  // for the other sheets. Starts now for the same reason the mailbox does.
  const sheetsPending = opts.onlyJobIds?.length
    ? null
    : loadSheetEvidence(cfg, year, month).catch((e) => ({
        sheets: [] as SheetEvidence[],
        failedJobIds: [] as string[],
        listFailed: true,
        warnings: [`Tracking Sheets were not checked — ${e instanceof Error ? e.message : "unknown error"}`],
      }));

  const fullRoster = await getMonthlyInvoiceJobs(cfg, year, month, true, true);
  const only = opts.onlyJobIds?.length ? new Set(opts.onlyJobIds) : null;
  const roster = only ? fullRoster.filter((r) => only.has(r.jobId)) : fullRoster;

  // The roster is built from BILLS, so a job whose month is labor-only is not
  // in it. That is right for a monthly review — a job with no bills has no
  // invoice to review — but wrong for the pre-send gate, which was ASKED about
  // one job by name and must not answer "nothing to check" when that job has a
  // month of time entries on it. So a named job missing from the roster gets a
  // shell built from its own header.
  if (only) {
    const have = new Set(roster.map((r) => r.jobId));
    const missing = [...only].filter((id) => !have.has(id));
    for (const jobId of missing) {
      try {
        const header = await getJobHeaderInfo(cfg, jobId);
        roster.push({
          jobId,
          jobName: header.name,
          customerName: header.customer,
        } as (typeof roster)[number]);
      } catch (e) {
        unread.add(jobId);
        warnings.push(
          `${jobId}: could not read the job — ${e instanceof Error ? e.message : "unknown error"}`,
        );
      }
    }
  }

  const jobs = await mapWithLimit(roster, CONCURRENCY, async (row): Promise<JobEvidence> => {
    const fail = (msg: string) => {
      unread.add(row.jobId);
      warnings.push(msg);
    };
    const shell: JobEvidence = {
      jobId: row.jobId,
      jobName: row.jobName,
      customerName: row.customerName,
      neverInvoiced: isNeverInvoiced(row.jobId, row.jobName),
      invoices: [],
      bills: [],
      folder: null,
      uninvoicedBillsCost: 0,
      uninvoicedTimeCost: 0,
      draftBillsCost: 0,
      draftBillCount: 0,
      draftBills: [],
      labor: [],
    };

    let liveIds = new Set<string>();
    // Non-denied AND non-draft — has the client actually been billed. A subset
    // of liveIds. See BillRef.sentInvoiceIds / LaborEntryRef.invoiceIds.
    let sentIds = new Set<string>();
    try {
      const recon = await getInvoiceReconciliation(cfg, row.jobId, year, month);
      liveIds = new Set(recon.invoices.map((i) => i.id));
      sentIds = new Set(recon.invoices.filter((i) => i.status !== "draft").map((i) => i.id));
      shell.uninvoicedBillsCost = recon.uninvoicedBillsCost;
      shell.draftBillsCost = recon.draftBillsCost;
      shell.draftBillCount = recon.draftBillCount;
      // uninvoicedTimeCost is NOT set from recon: recon's own figure excludes
      // a draft's time from "invoiced" (right for the tracking sheet, whose
      // total should stay live until an invoice is actually sent), but this
      // check asks a different question — was this time captured onto
      // anything at all, matching bill.invoiced's any-status semantics. Set
      // below once `labor` has real per-entry invoice references to answer it
      // from, so a draft-only invoice does not read as "labor never billed"
      // when the labor is sitting right there on the draft.
    } catch (e) {
      fail(
        `${row.jobName || row.jobId}: could not reconcile the month — ` +
          `${e instanceof Error ? e.message : "unknown error"}`,
      );
    }

    const [bills, drafts, voided, invoices, folder, labor, priorBills] = await Promise.all([
      loadMonthBills(cfg, row.jobId, year, month, liveIds, sentIds).catch((e) => {
        fail(
          `${row.jobName || row.jobId}: could not read the month's bills — ` +
            `${e instanceof Error ? e.message : "unknown error"}`,
        );
        return [] as BillRef[];
      }),
      // The month's drafts, in full. `draftBillCount` from the reconciliation
      // says how many there are; the duplicate-draft check needs to see them.
      loadMonthBills(cfg, row.jobId, year, month, liveIds, sentIds, ["draft"]).catch((e) => {
        fail(
          `${row.jobName || row.jobId}: could not read the month's draft bills — ` +
            `${e instanceof Error ? e.message : "unknown error"}`,
        );
        return [] as BillRef[];
      }),
      // The month's voided bills — so a PDF still filed for one reads as "void,
      // delete the PDF" rather than "filed but not billed". Quiet on failure:
      // without them the backup check falls back to its plain finding.
      loadMonthBills(cfg, row.jobId, year, month, liveIds, sentIds, ["denied"]).catch(
        () => [] as BillRef[],
      ),
      mapWithLimit(Array.from(liveIds), 2, (id) =>
        loadInvoice(cfg, row.jobId, id).catch((e) => {
          fail(
            `${row.jobName || row.jobId}: could not read invoice ${id} — ` +
              `${e instanceof Error ? e.message : "unknown error"}`,
          );
          return null;
        }),
      ),
      loadFolder(year, month, row.customerName, row.jobName),
      loadMonthLabor(cfg, row.jobId, year, month, liveIds).catch((e) => {
        fail(
          `${row.jobName || row.jobId}: could not read the month's time entries — ` +
            `${e instanceof Error ? e.message : "unknown error"}`,
        );
        return [] as LaborEntryRef[];
      }),
      // The bills before the month, for the wide duplicate check. Undefined on
      // failure, so that check says nothing rather than "no duplicates".
      loadMonthBills(cfg, row.jobId, year, month, liveIds, sentIds, ["pending", "approved", "draft"], {
        first: daysBeforeMonth(year, month, PRIOR_BILL_DAYS),
        last: daysBeforeMonth(year, month, 1),
      }).catch((e) => {
        fail(
          `${row.jobName || row.jobId}: could not read earlier bills for the duplicate check — ` +
            `${e instanceof Error ? e.message : "unknown error"}`,
        );
        return undefined;
      }),
    ]);

    if (folder.warning) fail(folder.warning);
    shell.bills = bills;
    shell.draftBills = drafts;
    shell.voidedBills = voided;
    shell.invoices = invoices.filter((i): i is InvoiceEvidence => i !== null);
    shell.folder = folder.folder;
    shell.labor = labor;
    shell.priorBills = priorBills;
    // The bill lines and time entries behind each invoice. Per invoice, after
    // the invoices are read, because the sources come from the invoice itself.
    // A failure leaves them undefined, which the reconciliation skips.
    await mapWithLimit(shell.invoices, 2, async (inv) => {
      try {
        [inv.billSources, inv.timeSources] = await Promise.all([
          inv.billIds.length ? loadBillSources(cfg, row.jobId, inv.billIds) : Promise.resolve([]),
          loadTimeSources(cfg, inv.id),
        ]);
      } catch (e) {
        inv.billSources = undefined;
        inv.timeSources = undefined;
        fail(
          `${row.jobName || row.jobId}: could not read the bills and time behind invoice ` +
            `#${inv.number || inv.id} (line check skipped) — ${e instanceof Error ? e.message : "unknown error"}`,
        );
      }
    });
    // The deposit ledger, only for a job whose month draws or bills a deposit.
    // A dynamic import keeps the companion database out of this module's load.
    if (shell.invoices.some((inv) => inv.lines.some(isDepositLine))) {
      try {
        const { readDeposits } = await import("@/lib/depositRead");
        shell.deposit = (await readDeposits(row.jobId)).ledger;
      } catch (e) {
        fail(
          `${row.jobName || row.jobId}: could not read the deposit (deposit check skipped) — ` +
            `${e instanceof Error ? e.message : "unknown error"}`,
        );
      }
    }
    // Was this time captured on ANYTHING, draft included — bill.invoiced's
    // exact semantics, applied to time. See the comment where sentIds/liveIds
    // are built above for why this isn't recon.uninvoicedTimeCost.
    shell.uninvoicedTimeCost = cents(
      labor.reduce((s, t) => (t.invoiceIds.length === 0 ? s + t.cost : s), 0),
    );
    return shell;
  });

  // The mailbox sweep. One call for the whole period, not one per invoice: the
  // question is about the period's ARRIVING vendor invoices, which have nothing
  // to do with which job they eventually landed on.
  // The rate card the labor-rate check measures each entry against. One cached
  // call for the whole org, not one per job.
  const laborRateCard = await loadLaborRates(cfg);
  if (laborRateCard.warning) warnings.push(laborRateCard.warning);

  let emailChecked = false;
  let emails: BillEmail[] = [];
  let mailWindow: { first: string; last: string } | null = null;
  let mailTruncated = false;
  if (mailPending) {
    const mail = await mailPending;
    mailWindow = mail.window;
    mailTruncated = mail.truncated;
    if (mail.warning) {
      warnings.push(mail.warning);
    } else {
      emailChecked = true;
      emails = mail.emails;
    }
  }

  const sheetRead = sheetsPending ? await sheetsPending : null;
  if (sheetRead) {
    warnings.push(...sheetRead.warnings);
    for (const id of sheetRead.failedJobIds) unread.add(id);
  }

  return {
    ym,
    year,
    month,
    monthLabel,
    ...(sheetRead?.sheets.length ? { sheets: sheetRead.sheets } : {}),
    folderRoot: billingFolderRoot(year, month),
    laborRates: laborRateCard.rates,
    emailChecked,
    emails,
    mailWindow,
    mailTruncated,
    // Customer first, so the review reads the way the office works through it.
    jobs: jobs.sort((a, b) =>
      (a.customerName || a.jobName).localeCompare(b.customerName || b.jobName, undefined, {
        sensitivity: "base",
      }),
    ),
    warnings,
    unreadJobIds: [...unread],
    sheetsUnread: sheetRead?.listFailed === true,
  };
}
