// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { COMPANY_TZ, billingMonthEnd } from "@/lib/billing";
import { DEPOSIT_CSI } from "@/lib/deposits";
import { isSalesTaxLine } from "@/lib/salesTax";
import type { JournalEventInput } from "@/lib/financialJournal";
import { pageAll, pave, type PaveConfig } from "./core";
import type { UninvoicedBills } from "./invoiceStaging";
import { getUninvoicedBills } from "./sunsetStatements";

// ---------------------------------------------------------------------------
// DRAFT CUSTOMER INVOICE — "Create draft invoice" on Tracking Sheets. Builds
// the month's client invoice from the SAME data the invoice preview reads
// (getUninvoicedBills), in the shape JobTread's own builder leaves: division →
// code → one group per bill (or per day of time) → lines, priced at cost ×
// markup and referencing every bill and time entry it pulls. The live shape is
// scripts/probe-invoice-create.mjs (2026-11-13). It stays a draft: the office
// reviews and sends it in JobTread.
// ---------------------------------------------------------------------------

/** One of the org's template names — JobTread refuses any other name. */
export const INVOICE_DRAFT_NAME = "Monthly Invoice";
/** What the "Monthly Invoice" template gives a draft JobTread builds. */
export const INVOICE_DRAFT_DUE_DAYS = 15;

/** One line of an open vendor bill, as JobTread holds it. */
export interface DraftBillLine {
  billId: string;
  name: string;
  description: string | null;
  quantity: number;
  unitCost: number;
  cost: number;
  isTaxable: boolean;
  /** The budget leaf. A line without one is refused, never guessed. */
  jobCostItemId: string | null;
  costCodeId: string | null;
  code: string;
  codeName: string;
  costTypeId: string | null;
  unitId: string | null;
}
/** A budget leaf a time entry is coded to. */
export interface DraftLeaf {
  id: string;
  name: string;
  costCodeId: string | null;
  code: string;
  codeName: string;
  costTypeId: string | null;
  unitId: string | null;
}
export interface InvoiceDraftSource {
  jobId: string;
  year: number;
  month: number;
  uninvoiced: UninvoicedBills;
  billLines: DraftBillLine[];
  leaves: Record<string, DraftLeaf>;
  header: {
    fromName: string;
    fromAddress: string | null;
    toName: string;
    toAddress: string | null;
    jobLocationName: string;
    jobLocationAddress: string;
    taxRate: number;
  };
}
export interface InvoiceDraftPlan {
  input: Record<string, any>;
  billIds: string[];
  timeEntryIds: string[];
  /** The draft's price before tax — equals the preview's total + fee. */
  price: number;
  /**
   * Every line the draft builds, with what it came from: `bill:<billId>` or
   * `time:<day>|<budget leaf id>`. Not sent to JobTread; the invoice check
   * (invoiceDrift.ts) uses it to say WHICH bill or time entry is off.
   */
  lines: { origin: string; group: string; costCodeId: string | null; cost: number; price: number }[];
}

// The same rounding as the preview's fee (getUninvoicedBills).
const r2 = (n: number) => Math.round(n * 100 + 1e-6) / 100;
/** Pave refuses an "in" list longer than 100 ids, so split it. */
const by100 = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, i * 100 + 100));
const isCsi = (code: string) => /^\d{2} \d{2} \d{2}$/.test(code);
/** The company day a time entry is billed on, "2026-11-14". */
export const dayOf = (startedAt: string) => new Date(startedAt).toLocaleDateString("en-CA", { timeZone: COMPANY_TZ });
/** "Sat, Nov 14, 2026": the day in a "Time Cost for …" group's name. */
export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/**
 * PURE — the `createDocument` input for one job and billing month. Throws, with
 * a message for the office, when there is nothing to invoice, when a line has
 * no budget leaf, or when the draft would not total what the preview shows.
 */
export function buildInvoiceDraft(src: InvoiceDraftSource): InvoiceDraftPlan {
  const { uninvoiced: u, header } = src;
  const markup = u.invoice?.markup ?? 1;
  const divisions = u.invoice?.divisions ?? {};
  const jobName = u.job?.name ?? "";
  const bills = u.lines.flatMap((l) =>
    (l.bills ?? []).map((b) => ({ ...b, vendor: l.isSunset ? "Sunset Builders Supply" : l.label })),
  );
  const entries = u.lines.find((l) => l.key === "time")?.timeEntries ?? [];
  if (!bills.length && !entries.length) {
    throw new Error("Nothing to invoice: this month has no approved bill or time entry that is not already on an invoice.");
  }

  // division label → code label → group key → group. "" skips a level.
  const tree = new Map<string, Map<string, Map<string, { name: string; description?: string; lineItems: any[] }>>>();
  const groupFor = (code: string, codeName: string, key: string, name: string, description?: string) => {
    const div = isCsi(code) ? `${code.slice(0, 2)} 00 00` : "";
    const divLabel = div ? `${div} ${divisions[div] ?? ""}`.trim() : "";
    const codeLabel = code ? `${code} ${codeName}`.trim() : "";
    if (!tree.has(divLabel)) tree.set(divLabel, new Map());
    const codes = tree.get(divLabel)!;
    if (!codes.has(codeLabel)) codes.set(codeLabel, new Map());
    const groups = codes.get(codeLabel)!;
    if (!groups.has(key)) groups.set(key, { name, ...(description ? { description } : {}), lineItems: [] });
    return groups.get(key)!;
  };
  const costItem = (
    name: string,
    leaf: { costCodeId: string | null; costTypeId: string | null; unitId: string | null },
    jobCostItemId: string,
    quantity: number,
    cost: number,
    price: number,
    isTaxable: boolean,
    description?: string | null,
  ) => {
    // A bill line may hold no quantity (cost only). JobTread prices a line at
    // quantity × unit, so a 0 here would land the line at $0: send 1 instead.
    const q = quantity || 1;
    return {
      _type: "costItem",
      name: name.slice(0, 250),
      ...(description ? { description } : {}),
      jobCostItemId,
      ...(leaf.costCodeId ? { costCodeId: leaf.costCodeId } : {}),
      ...(leaf.costTypeId ? { costTypeId: leaf.costTypeId } : {}),
      ...(leaf.unitId ? { unitId: leaf.unitId } : {}),
      quantity: q,
      unitCost: cost / q,
      // JobTread keeps the unitPrice sent; price = quantity × unitPrice lands on
      // the cent worked out here.
      unitPrice: price / q,
      isTaxable,
    };
  };

  let price = 0;
  const unleafed: string[] = [];
  const lines: InvoiceDraftPlan["lines"] = [];
  const noteLine = (origin: string, group: string, item: ReturnType<typeof costItem>) =>
    lines.push({
      origin,
      group,
      costCodeId: item.costCodeId ?? null,
      cost: item.quantity * item.unitCost,
      price: item.quantity * item.unitPrice,
    });

  // Bills: one group per bill under each code its lines carry. A bill's 88 80 00
  // sales-tax line is never put on a client invoice (owner, 2026-12-11): it is
  // there only so QuickBooks gets the tax figure. The preview's total and fee
  // already leave it out (getUninvoicedBills), so the totals still agree.
  for (const b of bills) {
    for (const l of src.billLines.filter((x) => x.billId === b.id && !isSalesTaxLine(x))) {
      if (!l.jobCostItemId) {
        unleafed.push(`${b.vendor} ${b.label}: "${l.name}"`);
        continue;
      }
      const p = r2(l.cost * markup);
      price += p;
      const name = `${b.vendor} Bill ${b.label}`;
      // A deposit is not a sale: a CD line is never taxed, whatever the bill says.
      const taxable = l.isTaxable && l.code !== DEPOSIT_CSI;
      const item = costItem(l.name, l, l.jobCostItemId, l.quantity, l.cost, p, taxable, l.description);
      groupFor(l.code, l.codeName, b.id, name, `${jobName} - ${b.vendor}`).lineItems.push(item);
      noteLine(`bill:${b.id}`, name, item);
    }
  }

  // Time: one line per day per budget leaf, the unit the preview's fee is
  // rounded on, under a "Time Cost for <day>" group in the leaf's code.
  const byDayLeaf = new Map<string, { day: string; leafId: string; hours: number; cost: number }>();
  for (const t of entries) {
    if (!t.costItemId || !src.leaves[t.costItemId]) {
      unleafed.push(`${t.employee}'s time on ${t.startedAt ? dayOf(t.startedAt) : "an unknown day"}`);
      continue;
    }
    const day = dayOf(t.startedAt ?? "");
    const k = `${day}|${t.costItemId}`;
    const g = byDayLeaf.get(k) ?? { day, leafId: t.costItemId, hours: 0, cost: 0 };
    g.hours += t.hours;
    g.cost += t.cost;
    byDayLeaf.set(k, g);
  }
  if (unleafed.length) {
    throw new Error(`These have no budget item to attach to. Code them first: ${unleafed.join("; ")}.`);
  }
  const days = Array.from(byDayLeaf.values()).sort((a, b) => b.day.localeCompare(a.day));
  for (const g of days) {
    const leaf = src.leaves[g.leafId];
    const p = r2(g.cost * markup);
    price += p;
    const hours = Math.round(g.hours * 100) / 100;
    const name = `Time Cost for ${dayLabel(g.day)}`;
    const item = costItem(leaf.name, leaf, leaf.id, hours, r2(g.cost), p, true);
    groupFor(leaf.code, leaf.codeName, `time|${g.day}`, name).lineItems.push(item);
    noteLine(`time:${g.day}|${g.leafId}`, name, item);
  }
  price = r2(price);

  const expected = r2(u.total + (u.invoice?.fee ?? 0));
  if (Math.abs(price - expected) > 0.005) {
    throw new Error(`The draft would total ${price.toFixed(2)} but the preview shows ${expected.toFixed(2)}. Nothing was created.`);
  }

  const group = (name: string, lineItems: any[], description?: string) => ({
    _type: "costGroup",
    name: name.slice(0, 250),
    ...(description ? { description } : {}),
    lineItems,
  });
  const byName = <T,>(m: Map<string, T>) => Array.from(m.entries()).sort(([a], [b]) => a.localeCompare(b));
  const lineItems = byName(tree).flatMap(([divLabel, codes]) => {
    const children = byName(codes).flatMap(([codeLabel, groups]) => {
      const gs = Array.from(groups.values()).map((g) => group(g.name, g.lineItems, g.description));
      return codeLabel ? [group(codeLabel, gs)] : gs;
    });
    return divLabel ? [group(divLabel, children)] : children;
  });

  const billIds = bills.map((b) => b.id);
  const timeEntryIds = entries.map((t) => t.id);
  if (billIds.length + timeEntryIds.length > 1000) {
    throw new Error("More than 1000 bills and time entries: JobTread takes at most 1000 references on one invoice.");
  }

  return {
    input: {
      type: "customerInvoice",
      jobId: src.jobId,
      name: INVOICE_DRAFT_NAME,
      fromName: header.fromName,
      ...(header.fromAddress ? { fromAddress: header.fromAddress } : {}),
      toName: header.toName,
      ...(header.toAddress ? { toAddress: header.toAddress } : {}),
      jobLocationName: header.jobLocationName,
      jobLocationAddress: header.jobLocationAddress,
      issueDate: billingMonthEnd({ billingYear: src.year, billingMonthNum: src.month }),
      dueDays: INVOICE_DRAFT_DUE_DAYS,
      taxRate: header.taxRate,
      references: [
        ...billIds.map((id) => ({ _type: "document", id })),
        ...timeEntryIds.map((id) => ({ _type: "timeEntry", id })),
      ],
      lineItems,
    },
    billIds,
    timeEntryIds,
    price,
    lines,
  };
}

export type RefNode = { id: string; type: string; status: string };

/** The customer invoices each bill and time entry is on, by id. */
export async function readInvoiceRefs(
  cfg: PaveConfig,
  jobId: string,
  billIds: string[],
  timeEntryIds: string[],
): Promise<Map<string, RefNode[]>> {
  const refs = { referencedDocuments: { nodes: { id: {}, type: {}, status: {} } } };
  const read = async (conn: "documents" | "timeEntries", ids: string[], size: number) => {
    const pages = await Promise.all(
      by100(ids).map((chunk) =>
        pageAll<any>(cfg, {
          label: `job.${conn} (invoice references)`,
          size,
          query: (args) => ({
            job: { $: { id: jobId }, [conn]: { $: { where: ["id", "in", chunk], ...args }, nextPage: {}, nodes: { id: {}, ...refs } } },
          }),
          pick: (r) => r?.job?.[conn],
        }),
      ),
    );
    return pages.flat();
  };
  // referencedDocuments nested in a paged connection 413s above 50 (invoiceStaging.ts).
  const rows = [...(await read("documents", billIds, 25)), ...(await read("timeEntries", timeEntryIds, 50))];
  return new Map(
    rows.map((n) => [n.id, ((n.referencedDocuments?.nodes ?? []) as RefNode[]).filter((d) => d.type === "customerInvoice")]),
  );
}

/**
 * Every read a draft needs: the month's open bills and time, their lines, the
 * budget leaves and the header. Shared by "Create draft invoice" and "Update
 * draft invoice" (invoiceDraftUpdate.ts). Writes nothing.
 */
export async function readInvoiceDraftSource(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
): Promise<InvoiceDraftSource> {
  // A bill on a void invoice only is open again: the void can stay for the record.
  const uninvoiced = await getUninvoicedBills(cfg, jobId, year, month, false, false, true);
  const billIds = uninvoiced.lines.flatMap((l) => (l.bills ?? []).map((b) => b.id));
  const leafIds = Array.from(
    new Set((uninvoiced.lines.find((l) => l.key === "time")?.timeEntries ?? []).flatMap((t) => (t.costItemId ? [t.costItemId] : []))),
  );
  const lineNodes = { id: {}, name: {}, description: {}, quantity: {}, unitCost: {}, cost: {}, isTaxable: {}, costCode: { id: {}, number: {}, name: {} }, costType: { id: {} }, unit: { id: {} } };
  const linesOf = async (field: unknown, ids: string[], extra: Record<string, unknown>) => {
    const pages = await Promise.all(
      by100(ids).map((chunk) =>
        pageAll<any>(cfg, {
          label: "job.costItems (draft invoice lines)",
          query: (args) => ({
            job: { $: { id: jobId }, costItems: { $: { where: [field, "in", chunk], ...args }, nextPage: {}, nodes: { ...lineNodes, ...extra } } },
          }),
          pick: (r) => r?.job?.costItems,
        }),
      ),
    );
    return pages.flat();
  };
  const [rawLines, rawLeaves, head] = await Promise.all([
    billIds.length ? linesOf(["document", "id"], billIds, { jobCostItem: { id: {} }, document: { id: {} } }) : [],
    leafIds.length ? linesOf("id", leafIds, {}) : [],
    pave(cfg, {
      organization: { $: { id: cfg.orgId }, name: {}, address: {} },
      job: {
        $: { id: jobId },
        priceType: {},
        location: { name: {}, address: {}, taxRate: {}, customTaxRate: {}, account: { primaryContact: { name: {} } } },
      },
    }),
  ]);
  const ref = (n: any) => ({
    costCodeId: n.costCode?.id ?? null,
    code: String(n.costCode?.number ?? "").trim(),
    codeName: String(n.costCode?.name ?? ""),
    costTypeId: n.costType?.id ?? null,
    unitId: n.unit?.id ?? null,
  });

  const job = head?.job;
  if (!["costPlus", "fixed"].includes(job?.priceType)) {
    throw new Error("JobTread only takes an invoice on a cost-plus or fixed-price job. Set this job's price type first.");
  }
  const loc = job?.location;
  if (!loc?.name || !loc?.address) throw new Error("This job has no location address, which JobTread needs on an invoice.");

  return {
    jobId,
    year,
    month,
    uninvoiced,
    billLines: rawLines.map((n) => ({
      billId: n.document?.id,
      name: String(n.name ?? ""),
      description: n.description ?? null,
      quantity: Number(n.quantity) || 0,
      unitCost: Number(n.unitCost) || 0,
      cost: Number(n.cost) || 0,
      isTaxable: n.isTaxable !== false, // Create Invoice copies the bill line's flag
      jobCostItemId: n.jobCostItem?.id ?? null,
      ...ref(n),
    })),
    leaves: Object.fromEntries(rawLeaves.map((n) => [n.id, { id: n.id, name: String(n.name ?? ""), ...ref(n) }])),
    header: {
      fromName: head?.organization?.name || "Ascent Building Co.",
      fromAddress: head?.organization?.address ?? null,
      toName: loc.account?.primaryContact?.name || uninvoiced.customer?.name || "Customer",
      toAddress: loc.address,
      jobLocationName: loc.name,
      jobLocationAddress: loc.address,
      taxRate: loc.customTaxRate ?? loc.taxRate ?? 0,
    },
  };
}

/**
 * Every read the draft needs, then the pure build, then the double-create
 * guard. Writes nothing.
 */
export async function prepareInvoiceDraft(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
): Promise<InvoiceDraftPlan> {
  const plan = buildInvoiceDraft(await readInvoiceDraftSource(cfg, jobId, year, month));

  // A bill already on a draft would be billed twice once both drafts go out.
  const onDraft = await readInvoiceRefs(cfg, jobId, plan.billIds, plan.timeEntryIds);
  const drafts = new Set(Array.from(onDraft.values()).flatMap((ns) => ns.filter((n) => n.status === "draft").map((n) => n.id)));
  if (drafts.size) {
    throw new Error(
      `This job already has a draft invoice holding some of these bills or time entries (${Array.from(drafts).join(", ")}). ` +
        "Open it in JobTread, or delete it there (a draft never reached QuickBooks), before creating another.",
    );
  }
  return plan;
}

/**
 * JobTread sometimes saves a new draft invoice with no issue date, though
 * createDocument sent one (Car Barn and Studio, 2026-12-10). The issue date IS
 * the billing month, so read it back and set it once when it is missing.
 * Returns a message for the office when it still does not hold.
 */
async function ensureIssueDate(
  cfg: PaveConfig,
  id: string,
  want: string,
  journal: InvoiceDraftJournal | undefined,
  base: { entity: string; jobId: string },
): Promise<string | undefined> {
  if (!want) return undefined;
  const stillMissing = `JobTread did not keep the issue date on this draft. Set it to ${want} in JobTread before you send it.`;
  try {
    const r = await pave(cfg, { document: { $: { id }, issueDate: {} } });
    if (r?.document?.issueDate === want) return undefined;
    const before = r?.document?.issueDate ?? null;
    const u = await pave(cfg, { updateDocument: { $: { id, issueDate: want }, document: { $: { id }, issueDate: {} } } });
    const now = u?.updateDocument?.document?.issueDate ?? null;
    await journal?.record([
      { ...base, action: "invoice.issueDate.set", entityId: id, docId: id, field: "issueDate", before, beforeSource: "read", after: want, ...(now === want ? {} : { outcome: "error", error: `read back ${now}` }) },
    ]);
    return now === want ? undefined : stillMissing;
  } catch {
    return stillMissing;
  }
}

/**
 * The journal rows the draft write produces. Kept to the minimum shape of
 * `Journal.record` (src/lib/financialJournal.ts) so this file needs no DB.
 */
export interface InvoiceDraftJournal {
  record(events: JournalEventInput[]): Promise<void>;
}

/** Bill and time-entry ids the new draft `id` does NOT reference. */
export function missingInvoiceRefs(
  plan: Pick<InvoiceDraftPlan, "billIds" | "timeEntryIds">,
  after: Map<string, RefNode[]>,
  id: string,
): string[] {
  return [...plan.billIds, ...plan.timeEntryIds].filter((x) => !(after.get(x) ?? []).some((n) => n.id === id));
}

/** The message when the failed draft was deleted, so nothing is left behind. Pure. */
export function deletedDraftMessage(why: string): string {
  return `${why} The new draft was deleted (it never reached QuickBooks), so nothing is left behind. Try again, or create the invoice in JobTread.`;
}

/** The message the office reads when a new draft is left behind. Pure. */
export function strandedDraftMessage(args: {
  why: string;
  url: string;
  ignoredSet: boolean;
  ignoreError?: string;
  /** Why the delete through Apps Script did not happen, when it was tried. */
  deleteError?: string;
}): string {
  const head =
    `${args.why} The draft was NOT voided: voiding a draft sends it to QuickBooks.` +
    (args.deleteError ? ` Deleting it failed (${args.deleteError}).` : "");
  return args.ignoredSet
    ? `${head} It was set not to push to QuickBooks and left as a draft. Delete it in JobTread, then create the invoice again: ${args.url}`
    : `${head} Setting it not to push to QuickBooks failed (${args.ignoreError ?? "unknown error"}). ` +
        `It is still a draft, so nothing has gone to QuickBooks. Delete it in JobTread before anyone sends it: ${args.url}`;
}

/**
 * WRITE — create the draft, then re-read every bill and time entry it
 * references. JobTread drops a reference it will not take without an error, and
 * a cost whose reference did not set would be billed again next month.
 *
 * A draft missing any reference is NEVER walked through pending to void it:
 * leaving draft is what sends a document to QuickBooks (QBO_MONEY_AUDIT 2.3).
 * It is DELETED through Apps Script (`deleteDraftInvoice` → the one delete,
 * `_jtDeleteDocument`), so nothing blocks the next try. If that fails, the
 * draft is set "don't push to QuickBooks" — proven to keep a document out of
 * QuickBooks while it is still draft — read back, and left for the office to
 * delete in JobTread. The create and every clean-up step are journalled.
 */
export async function sendInvoiceDraft(
  cfg: PaveConfig,
  jobId: string,
  plan: InvoiceDraftPlan,
  opts: {
    journal?: InvoiceDraftJournal;
    /** Delete the failed draft (appscript `deleteDraftInvoice`, the one delete
     *  path). Tried first; "don't push" + left as draft only if it fails. */
    deleteDraft?: (id: string) => Promise<{ ok: boolean; error?: string }>;
  } = {},
): Promise<{ id: string; url: string; price: number; warning?: string }> {
  const journal = opts.journal;
  const base = { entity: "invoice", jobId };
  let id: string | undefined;
  try {
    const r = await pave(cfg, { createDocument: { $: plan.input, createdDocument: { id: {} } } });
    id = r?.createDocument?.createdDocument?.id;
  } catch (e) {
    // Never retried (a write). It may still have landed — say so.
    const message = e instanceof Error ? e.message : String(e);
    await journal?.record([
      { ...base, action: "invoice.create", field: "", after: { price: plan.price }, amount: plan.price, outcome: "error", error: message },
    ]);
    throw new Error(`Creating the draft invoice failed: ${message}. Check JobTread for a new draft before you try again.`);
  }
  if (!id) {
    await journal?.record([
      { ...base, action: "invoice.create", field: "", after: { price: plan.price }, amount: plan.price, outcome: "error", error: "no id returned" },
    ]);
    throw new Error("JobTread created no invoice.");
  }
  const url = `https://app.jobtread.com/jobs/${jobId}/documents/${id}`;
  await journal?.record([
    {
      ...base,
      action: "invoice.create",
      entityId: id,
      docId: id,
      field: "",
      after: { status: "draft", price: plan.price, bills: plan.billIds.length, timeEntries: plan.timeEntryIds.length },
      amount: plan.price,
      meta: { url },
    },
  ]);

  let why = "";
  try {
    const after = await readInvoiceRefs(cfg, jobId, plan.billIds, plan.timeEntryIds);
    const missing = missingInvoiceRefs(plan, after, id);
    if (missing.length) {
      why = `The draft invoice did not take ${missing.length} reference(s) (${missing.join(", ")}).`;
    }
  } catch (e) {
    why = `The draft invoice was created, but its references could not be checked (${e instanceof Error ? e.message : e}).`;
  }
  if (!why) {
    const warning = await ensureIssueDate(cfg, id, String(plan.input.issueDate ?? ""), journal, base);
    return { id, url, price: plan.price, ...(warning ? { warning } : {}) };
  }

  // 1. Delete it (Batch 2, owner 2026-12-02): a leftover draft would block the
  //    next try, because the double-create guard refuses while it holds the bills.
  let deleteError: string | undefined;
  if (opts.deleteDraft) {
    let deleted = false;
    try {
      const d = await opts.deleteDraft(id);
      deleted = d.ok;
      if (!d.ok) deleteError = d.error || "the delete did not complete";
    } catch (e) {
      deleteError = e instanceof Error ? e.message : String(e);
    }
    await journal?.record([
      {
        ...base,
        action: "invoice.delete",
        entityId: id,
        docId: id,
        field: "",
        before: "draft",
        beforeSource: "read",
        after: "deleted",
        amount: plan.price,
        outcome: deleted ? "ok" : "error",
        error: deleted ? undefined : deleteError,
        meta: { reason: why, url },
      },
    ]);
    if (deleted) throw new Error(deletedDraftMessage(why));
  }

  // 2. The delete was not possible: keep it out of QuickBooks, never walk it.
  //    Read back to be sure it stuck.
  let ignoredSet = false;
  let ignoreError: string | undefined;
  try {
    const r = await pave(cfg, {
      updateDocument: { $: { id, qboIsIgnored: true }, document: { $: { id }, id: {}, status: {}, qboIsIgnored: {} } },
    });
    const d = r?.updateDocument?.document;
    ignoredSet = d?.qboIsIgnored === true && (d?.status ?? "draft") === "draft";
    if (!ignoredSet) ignoreError = `JobTread reads it back as ${d?.status ?? "?"}, don't push ${String(d?.qboIsIgnored)}`;
  } catch (e) {
    ignoreError = e instanceof Error ? e.message : String(e);
  }
  await journal?.record([
    {
      ...base,
      action: "invoice.fields.set",
      entityId: id,
      docId: id,
      field: "qboIsIgnored",
      beforeSource: "none",
      after: true,
      outcome: ignoredSet ? "ok" : "error",
      error: ignoredSet ? undefined : ignoreError,
      meta: { reason: why, url, cleanup: "left as draft for the office to delete" },
    },
  ]);
  throw new Error(strandedDraftMessage({ why, url, ignoredSet, ignoreError, deleteError }));
}
