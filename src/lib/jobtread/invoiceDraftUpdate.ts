// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { DEPOSIT_CSI } from "@/lib/deposits";
import { pageAll, pave, type PaveConfig } from "./core";
import {
  buildInvoiceDraft,
  readInvoiceDraftSource,
  readInvoiceRefs,
  type InvoiceDraftJournal,
  type InvoiceDraftPlan,
  type InvoiceDraftSource,
} from "./invoiceDraft";

// ---------------------------------------------------------------------------
// UPDATE DRAFT INVOICE — "Update draft invoice" on Tracking Sheets (owner,
// 2026-12-10). Deleting a draft and creating it again uses up an invoice
// number, so the month's draft is rebuilt IN PLACE: the same document, the
// same number and date.
//
//   1. The lines are rebuilt from the month's bills and time exactly the way
//      "Create draft invoice" builds them (buildInvoiceDraft), and the draft's
//      lines are replaced in one `updateDocument { lineItems }`. Sending
//      lineItems replaces EVERY line (JT_API_REFERENCE.md: "never send
//      lineItems on updateDocument" unless that is the point — here it is).
//   2. The deposit line (cost code CD) is carried over as it is, and any line
//      the office ticks Keep on (a line typed by hand in JobTread).
//   3. The invoice's billed list (its references) is brought in line with the
//      new lines: createDocumentReference / deleteDocumentReference, the two
//      calls scripts/probe-invoice-create.mjs asked about. A reference left
//      behind is what bills a cost twice or never.
//   4. Everything is re-read. A total that did not land is put back; anything
//      else that is off is said plainly.
//
// Only a DRAFT that has never reached QuickBooks and holds no payment: a draft
// never goes to QuickBooks (QBO_MONEY_AUDIT 2.3), so nothing here touches the
// books. Status and "don't push" are never written.
//
// Not yet run against the live API (2026-12-10: the connector's grant is
// read-only and this session had no app key), which is why every step is
// re-read and checked rather than trusted.
// ---------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100 + 1e-6) / 100;
const cents = (n: number) => Math.round(n * 100);

/** One line on the draft, as JobTread holds it. */
export interface DraftInvoiceLine {
  id: string;
  name: string;
  description: string | null;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  cost: number;
  price: number;
  isTaxable: boolean;
  code: string;
  costCodeId: string | null;
  costTypeId: string | null;
  unitId: string | null;
  jobCostItemId: string | null;
  groupId: string | null;
}
export interface DraftInvoiceGroup {
  id: string;
  name: string;
  description: string | null;
  parentId: string | null;
  /** false = the group is collapsed in JobTread. */
  showChildren: boolean;
}
/** A bill the draft references. */
export interface DraftRefBill {
  id: string;
  label: string;
  cost: number;
  status: string;
}
/** A time entry the draft references. */
export interface DraftRefTime {
  id: string;
  who: string;
  startedAt: string | null;
}
export interface DraftInvoiceState {
  id: string;
  jobId: string;
  type: string;
  number: number | null;
  status: string;
  issueDate: string | null;
  inQbo: boolean;
  amountPaid: number;
  price: number;
  cost: number;
  tax: number;
  taxRate: number;
  lines: DraftInvoiceLine[];
  groups: DraftInvoiceGroup[];
  bills: DraftRefBill[];
  time: DraftRefTime[];
}

/** The job's draft client invoices. */
export async function findJobDraftInvoices(
  cfg: PaveConfig,
  jobId: string,
): Promise<{ id: string; number: number | null; issueDate: string | null; price: number }[]> {
  const r = await pave(cfg, {
    job: {
      $: { id: jobId },
      documents: {
        $: { size: 25, where: { and: [["type", "customerInvoice"], ["status", "draft"]] } },
        nodes: { id: {}, number: {}, issueDate: {}, price: {} },
      },
    },
  });
  const nodes: { id: string; number?: number | null; issueDate?: string | null; price?: number }[] = r?.job?.documents?.nodes ?? [];
  return nodes.map((d) => ({
    id: String(d.id),
    number: typeof d.number === "number" ? d.number : null,
    issueDate: d.issueDate ?? null,
    price: Number(d.price) || 0,
  }));
}

/** The draft as it is now: header, lines, groups and what it references. */
export async function readDraftInvoice(cfg: PaveConfig, id: string): Promise<DraftInvoiceState> {
  const head = await pave(cfg, {
    document: {
      $: { id },
      id: {},
      type: {},
      number: {},
      status: {},
      issueDate: {},
      qboId: {},
      amountPaid: {},
      price: {},
      cost: {},
      tax: {},
      taxRate: {},
      job: { id: {} },
    },
  });
  const d = head?.document;
  if (!d?.id) throw new Error("That invoice does not exist in JobTread.");
  // The four lists hang off the document itself, not a paged list of documents,
  // so the 413 rule on nested referencedDocuments does not bite (PAVE_GOTCHAS.md).
  type Ref = { id?: string | null } | null;
  type ItemRow = {
    id: string;
    name?: string | null;
    description?: string | null;
    quantity?: number;
    unitCost?: number;
    unitPrice?: number;
    cost?: number;
    price?: number;
    isTaxable?: boolean;
    costCode?: { id?: string | null; number?: string | null } | null;
    costType?: Ref;
    unit?: Ref;
    jobCostItem?: Ref;
    costGroup?: Ref;
  };
  type GroupRow = { id: string; name?: string | null; description?: string | null; showChildren?: boolean | null; parentCostGroup?: Ref };
  type DocRow = { id: string; type?: string; status?: string; number?: number | null; cost?: number; account?: { name?: string | null } | null };
  type TimeRow = { id: string; startedAt?: string | null; user?: { name?: string | null } | null };
  const walk = <T,>(conn: string, nodes: Record<string, unknown>) =>
    pageAll<T>(cfg, {
      label: `document.${conn} (update draft invoice)`,
      query: (args) => ({ document: { $: { id }, [conn]: { $: args, nextPage: {}, nodes } } }),
      pick: (r) => r?.document?.[conn],
    });
  const [items, groups, docs, entries] = await Promise.all([
    walk<ItemRow>("costItems", {
      id: {},
      name: {},
      description: {},
      quantity: {},
      unitCost: {},
      unitPrice: {},
      cost: {},
      price: {},
      isTaxable: {},
      costCode: { id: {}, number: {} },
      costType: { id: {} },
      unit: { id: {} },
      jobCostItem: { id: {} },
      costGroup: { id: {} },
    }),
    walk<GroupRow>("costGroups", { id: {}, name: {}, description: {}, showChildren: {}, parentCostGroup: { id: {} } }),
    walk<DocRow>("referencedDocuments", { id: {}, type: {}, status: {}, number: {}, cost: {}, account: { name: {} } }),
    walk<TimeRow>("referencedTimeEntries", { id: {}, startedAt: {}, user: { name: {} } }),
  ]);
  return {
    id: String(d.id),
    jobId: String(d.job?.id ?? ""),
    type: String(d.type ?? ""),
    number: typeof d.number === "number" ? d.number : null,
    status: String(d.status ?? ""),
    issueDate: d.issueDate ?? null,
    inQbo: d.qboId != null,
    amountPaid: Number(d.amountPaid) || 0,
    price: Number(d.price) || 0,
    cost: Number(d.cost) || 0,
    tax: Number(d.tax) || 0,
    taxRate: Number(d.taxRate) || 0,
    lines: items.map((n) => ({
      id: String(n.id),
      name: String(n.name ?? ""),
      description: n.description ?? null,
      quantity: Number(n.quantity) || 0,
      unitCost: Number(n.unitCost) || 0,
      unitPrice: Number(n.unitPrice) || 0,
      cost: Number(n.cost) || 0,
      price: Number(n.price) || 0,
      isTaxable: n.isTaxable !== false,
      code: String(n.costCode?.number ?? "").trim(),
      costCodeId: n.costCode?.id ?? null,
      costTypeId: n.costType?.id ?? null,
      unitId: n.unit?.id ?? null,
      jobCostItemId: n.jobCostItem?.id ?? null,
      groupId: n.costGroup?.id ?? null,
    })),
    groups: groups.map((g) => ({
      id: String(g.id),
      name: String(g.name ?? ""),
      description: g.description ?? null,
      parentId: g.parentCostGroup?.id ?? null,
      showChildren: g.showChildren !== false,
    })),
    bills: docs
      .filter((x) => x.type === "vendorBill")
      .map((x) => ({
        id: String(x.id),
        label: `${x.account?.name ?? "Bill"}${x.number != null ? ` #${x.number}` : ""}`,
        cost: Number(x.cost) || 0,
        status: String(x.status ?? ""),
      })),
    time: entries.map((t) => ({ id: String(t.id), who: String(t.user?.name ?? "Someone"), startedAt: t.startedAt ?? null })),
  };
}

/** Why a draft cannot be updated, or null. PURE. */
export function draftUpdateRefusal(state: DraftInvoiceState, jobId: string): string | null {
  const n = state.number != null ? `#${state.number}` : "This invoice";
  if (state.type !== "customerInvoice") return "That document is not a client invoice.";
  if (state.jobId !== jobId) return `${n} is on another job.`;
  if (state.status !== "draft") return `${n} has already been sent, so it cannot be rebuilt. Change it in JobTread.`;
  if (state.inQbo) return `${n} is already in QuickBooks, so it cannot be rebuilt. Change it in JobTread.`;
  if (state.amountPaid > 0.005) return `${n} has a payment on it, so it cannot be rebuilt. Change it in JobTread.`;
  return null;
}

/**
 * A short stamp of the draft as read. The preview carries it and the write
 * refuses if the draft changed in between (someone edited it in JobTread). PURE.
 */
export function draftFingerprint(state: DraftInvoiceState): string {
  const text = [
    cents(state.price),
    cents(state.cost),
    state.taxRate,
    state.lines.map((l) => `${l.id}:${cents(l.price)}:${cents(l.cost)}`).sort().join(","),
    state.bills.map((b) => b.id).sort().join(","),
    state.time.map((t) => t.id).sort().join(","),
  ].join("|");
  // FNV-1a, 32-bit: a stamp, not security.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** A draft line copied as a NEW line (no id): kept lines, the deposit, a restore. */
function copyLine(l: DraftInvoiceLine): Record<string, unknown> {
  return {
    _type: "costItem",
    name: (l.name || "Line").slice(0, 250),
    ...(l.description ? { description: l.description } : {}),
    ...(l.jobCostItemId ? { jobCostItemId: l.jobCostItemId } : {}),
    ...(l.costCodeId ? { costCodeId: l.costCodeId } : {}),
    ...(l.costTypeId ? { costTypeId: l.costTypeId } : {}),
    ...(l.unitId ? { unitId: l.unitId } : {}),
    quantity: l.quantity,
    unitCost: l.unitCost,
    unitPrice: l.unitPrice,
    // A deposit is not a sale: a CD line is never taxed, even if it was flagged.
    isTaxable: l.isTaxable && l.code !== DEPOSIT_CSI,
  };
}

/** The new lines the plan builds, flattened out of their groups. */
interface PlanItem {
  _type?: string;
  lineItems?: PlanItem[];
  costCodeId?: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
}
function planCostItems(items: PlanItem[]): PlanItem[] {
  return items.flatMap((i) => (i?._type === "costGroup" ? planCostItems(i.lineItems ?? []) : [i]));
}

/** The draft's own line tree, as NEW lines — what a failed update puts back. PURE. */
export function restoreLineItems(state: DraftInvoiceState): Record<string, unknown>[] {
  const known = new Set(state.groups.map((g) => g.id));
  const under = (parentId: string | null): Record<string, unknown>[] => [
    ...state.groups
      .filter((g) => (g.parentId && known.has(g.parentId) ? g.parentId : null) === parentId)
      .map((g) => ({
        _type: "costGroup",
        name: (g.name || "Group").slice(0, 250),
        ...(g.description ? { description: g.description } : {}),
        ...(g.showChildren ? {} : { showChildren: false }),
        lineItems: under(g.id),
      })),
    ...state.lines
      .filter((l) => (l.groupId && known.has(l.groupId) ? l.groupId : null) === parentId)
      .map(copyLine),
  ];
  return under(null);
}

/**
 * PURE — close the rebuilt groups the draft had closed in JobTread. A group
 * matches by its name path (division > code > group); new groups stay open.
 */
export function carryCollapsed<T extends { _type?: string; name?: string; lineItems?: unknown[] }>(
  state: DraftInvoiceState,
  items: T[],
): T[] {
  const byId = new Map(state.groups.map((g) => [g.id, g] as const));
  const pathOf = (g: DraftInvoiceGroup): string => (g.parentId && byId.has(g.parentId) ? pathOf(byId.get(g.parentId)!) + "|" : "") + g.name;
  const closed = new Set(state.groups.filter((g) => !g.showChildren).map(pathOf));
  if (!closed.size) return items;
  const walkItems = (list: T[], prefix: string): T[] =>
    list.map((i) => {
      if (i?._type !== "costGroup") return i;
      const path = prefix + (i.name ?? "");
      return { ...i, ...(closed.has(path) ? { showChildren: false } : {}), lineItems: walkItems((i.lineItems ?? []) as T[], path + "|") };
    });
  return walkItems(items, "");
}

/** A line on the draft that the rebuilt invoice will not have as it is. */
export interface OffLine {
  id: string;
  name: string;
  code: string;
  cost: number;
  price: number;
  /** No cost behind it, so it was typed by hand: kept unless the office unticks it. */
  keepByDefault: boolean;
}

export interface DraftUpdatePlan {
  invoiceId: string;
  number: number | null;
  issueDate: string | null;
  fingerprint: string;
  taxRate: number;
  /** The whole new line list, sent as `lineItems`. */
  lineItems: Record<string, unknown>[];
  before: { price: number; lines: number };
  after: { price: number; lines: number };
  /** Lines already on the draft exactly as the rebuild makes them. */
  unchanged: number;
  /** Lines the rebuild adds, or changes. */
  added: { count: number; price: number };
  /** Draft lines the rebuild does not make; `kept` were ticked Keep. */
  offLines: OffLine[];
  kept: string[];
  deposit: { count: number; price: number };
  refs: {
    addBills: { id: string; label: string; cost: number }[];
    removeBills: (DraftRefBill & { why: string })[];
    addTime: { id: string; who: string; day: string; cost: number }[];
    removeTime: DraftRefTime[];
  };
  /** The plan's bill and time-entry ids: the references the draft must end with. */
  billIds: string[];
  timeEntryIds: string[];
}

/**
 * PURE — the update, from the draft as read and the rebuild of the month.
 * `keep` is the line ids the office ticked Keep; undefined means the defaults.
 */
export function planDraftUpdate(
  state: DraftInvoiceState,
  src: InvoiceDraftSource,
  built: InvoiceDraftPlan,
  keep?: string[],
): DraftUpdatePlan {
  const isDeposit = (l: DraftInvoiceLine) => l.code === DEPOSIT_CSI;
  const deposits = state.lines.filter(isDeposit);

  // Pair each draft line with a rebuilt one on the same code, cost and price.
  const fresh = planCostItems(built.input.lineItems).map((i) => ({
    key: `${i.costCodeId ?? ""}|${cents(i.quantity * i.unitCost)}|${cents(i.quantity * i.unitPrice)}`,
    price: r2(i.quantity * i.unitPrice),
    used: false,
  }));
  const offLines: OffLine[] = [];
  let unchanged = 0;
  for (const l of state.lines) {
    if (isDeposit(l)) continue;
    const key = `${l.costCodeId ?? ""}|${cents(l.cost)}|${cents(l.price)}`;
    const hit = fresh.find((f) => !f.used && f.key === key);
    if (hit) {
      hit.used = true;
      unchanged++;
    } else {
      offLines.push({
        id: l.id,
        name: l.name,
        code: l.code,
        cost: l.cost,
        price: l.price,
        keepByDefault: Math.abs(l.cost) < 0.005 && Math.abs(l.price) >= 0.005,
      });
    }
  }
  const addedLines = fresh.filter((f) => !f.used);
  const kept = keep ?? offLines.filter((o) => o.keepByDefault).map((o) => o.id);
  const keptLines = state.lines.filter((l) => kept.includes(l.id) && offLines.some((o) => o.id === l.id));

  const lineItems = [...carryCollapsed(state, built.input.lineItems), ...keptLines.map(copyLine), ...deposits.map(copyLine)];
  const depositPrice = r2(deposits.reduce((s, l) => s + l.price, 0));
  const afterPrice = r2(built.price + keptLines.reduce((s, l) => s + l.price, 0) + depositPrice);

  // What the references must become.
  const billInfo = new Map(
    src.uninvoiced.lines.flatMap((l) =>
      (l.bills ?? []).map((b) => [b.id, { label: `${l.isSunset ? "Sunset Builders Supply" : l.label} ${b.label}`.trim(), cost: b.cost }] as const),
    ),
  );
  const timeInfo = new Map(
    (src.uninvoiced.lines.find((l) => l.key === "time")?.timeEntries ?? []).map((t) => [t.id, t] as const),
  );
  const haveBills = new Set(state.bills.map((b) => b.id));
  const haveTime = new Set(state.time.map((t) => t.id));
  const wantBills = new Set(built.billIds);
  const wantTime = new Set(built.timeEntryIds);
  const monthName = new Date(Date.UTC(src.year, src.month - 1, 15)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
  });
  const why = (b: DraftRefBill) =>
    b.status === "denied" ? "voided" : b.status === "draft" ? "back in coding" : `not one of ${monthName}'s bills`;

  return {
    invoiceId: state.id,
    number: state.number,
    issueDate: state.issueDate,
    fingerprint: draftFingerprint(state),
    taxRate: state.taxRate,
    lineItems,
    before: { price: r2(state.price), lines: state.lines.length },
    after: { price: afterPrice, lines: fresh.length + keptLines.length + deposits.length },
    unchanged,
    added: { count: addedLines.length, price: r2(addedLines.reduce((s, f) => s + f.price, 0)) },
    offLines,
    kept: keptLines.map((l) => l.id),
    deposit: { count: deposits.length, price: depositPrice },
    refs: {
      addBills: built.billIds
        .filter((id) => !haveBills.has(id))
        .map((id) => ({ id, label: billInfo.get(id)?.label ?? "Bill", cost: billInfo.get(id)?.cost ?? 0 })),
      removeBills: state.bills.filter((b) => !wantBills.has(b.id)).map((b) => ({ ...b, why: why(b) })),
      addTime: built.timeEntryIds
        .filter((id) => !haveTime.has(id))
        .map((id) => {
          const t = timeInfo.get(id);
          return { id, who: t?.employee ?? "Someone", day: t?.startedAt ?? "", cost: t?.cost ?? 0 };
        }),
      removeTime: state.time.filter((t) => !wantTime.has(t.id)),
    },
    billIds: built.billIds,
    timeEntryIds: built.timeEntryIds,
  };
}

/**
 * Every read the update needs, then the pure plan. Writes nothing. Picks the
 * job's one draft when `invoiceId` is not given.
 */
export async function prepareDraftUpdate(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
  opts: { invoiceId?: string; keep?: string[] } = {},
): Promise<{ plan: DraftUpdatePlan; state: DraftInvoiceState }> {
  let invoiceId = opts.invoiceId;
  if (!invoiceId) {
    const drafts = await findJobDraftInvoices(cfg, jobId);
    if (!drafts.length) {
      throw new Error("This job has no draft invoice to update. Use Create draft invoice first.");
    }
    if (drafts.length > 1) {
      const list = drafts.map((d) => (d.number != null ? `#${d.number}` : d.id)).join(", ");
      throw new Error(`This job has ${drafts.length} draft invoices (${list}). Delete the extra one in JobTread first.`);
    }
    invoiceId = drafts[0].id;
  }
  const [state, src] = await Promise.all([
    readDraftInvoice(cfg, invoiceId),
    readInvoiceDraftSource(cfg, jobId, year, month),
  ]);
  const refusal = draftUpdateRefusal(state, jobId);
  if (refusal) throw new Error(refusal);
  const built = buildInvoiceDraft(src);

  // A cost on ANOTHER draft would be billed twice once both go out.
  const on = await readInvoiceRefs(cfg, jobId, built.billIds, built.timeEntryIds);
  const others = new Set(
    Array.from(on.values()).flatMap((ns) => ns.filter((n) => n.status === "draft" && n.id !== state.id).map((n) => n.id)),
  );
  if (others.size) {
    throw new Error(
      `Another draft invoice on this job holds some of these bills or time entries (${Array.from(others).join(", ")}). ` +
        "Delete that draft in JobTread first.",
    );
  }
  return { plan: planDraftUpdate(state, src, built, opts.keep), state };
}

export interface DraftUpdateResult {
  id: string;
  number: number | null;
  url: string;
  before: number;
  after: number;
  tax: number;
  refsAdded: number;
  refsRemoved: number;
  /** Small things that are off but did not stop the update, in plain words. */
  notes: string[];
}

/**
 * WRITE — replace the draft's lines, then bring its references in line, then
 * re-read and check. Refuses if the draft changed since the preview.
 */
export async function sendDraftUpdate(
  cfg: PaveConfig,
  jobId: string,
  plan: DraftUpdatePlan,
  opts: { journal?: InvoiceDraftJournal } = {},
): Promise<DraftUpdateResult> {
  const journal = opts.journal;
  const id = plan.invoiceId;
  const url = `https://app.jobtread.com/jobs/${jobId}/documents/${id}`;
  const name = plan.number != null ? `#${plan.number}` : "The draft";
  const base = { entity: "invoice", entityId: id, docId: id, jobId };

  // 1. Read it again: still a draft, never in QuickBooks, and as previewed.
  const now = await readDraftInvoice(cfg, id);
  const refusal = draftUpdateRefusal(now, jobId);
  if (refusal) throw new Error(refusal);
  if (draftFingerprint(now) !== plan.fingerprint) {
    throw new Error(`${name} changed in JobTread since you opened this. Nothing was changed. Close and try again.`);
  }

  // 2. Replace the lines. taxRate is sent with them so it cannot drift.
  const readBack = { id: {}, number: {}, status: {}, qboId: {}, price: {}, tax: {}, taxRate: {} };
  try {
    await pave(cfg, { updateDocument: { $: { id, taxRate: now.taxRate, lineItems: plan.lineItems }, document: { $: { id }, ...readBack } } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await journal?.record([
      { ...base, action: "invoice.lines.replace", field: "lines", before: { price: now.price }, beforeSource: "read", outcome: "error", error: message, meta: { url } },
    ]);
    // Never retried (a write). It may still have landed — say so.
    throw new Error(`Updating ${name} failed: ${message}. Open it in JobTread and check its lines before you try again: ${url}`);
  }
  const after = (await pave(cfg, { document: { $: { id }, ...readBack } }))?.document ?? {};
  const afterPrice = Number(after.price) || 0;
  const gap = r2(Math.abs(afterPrice - plan.after.price));
  await journal?.record([
    {
      ...base,
      action: "invoice.lines.replace",
      field: "lines",
      before: { price: now.price, lines: now.lines.length },
      beforeSource: "read",
      after: { price: afterPrice, lines: plan.after.lines },
      amount: r2(afterPrice - now.price),
      outcome: gap > 0.05 ? "error" : "ok",
      error: gap > 0.05 ? `JobTread totals ${afterPrice}, the app expected ${plan.after.price}` : undefined,
      meta: { url, kept: plan.kept.length, deposit: plan.deposit.count },
    },
  ]);

  // A total that did not land: put the old lines back.
  if (gap > 0.05) {
    let restored = false;
    try {
      await pave(cfg, {
        updateDocument: { $: { id, taxRate: now.taxRate, lineItems: restoreLineItems(now) }, document: { $: { id }, id: {} } },
      });
      const back = (await pave(cfg, { document: { $: { id }, price: {} } }))?.document;
      restored = Math.abs((Number(back?.price) || 0) - now.price) <= 0.05;
    } catch {
      /* reported below */
    }
    await journal?.record([
      { ...base, action: "invoice.lines.restore", field: "lines", after: { price: now.price }, outcome: restored ? "ok" : "error", meta: { url } },
    ]);
    throw new Error(
      `JobTread totaled ${name} at ${afterPrice.toFixed(2)}, not the ${plan.after.price.toFixed(2)} the app worked out. ` +
        (restored
          ? "Its old lines were put back, so nothing changed."
          : `Putting the old lines back did not work either. Check it in JobTread before anyone sends it: ${url}`),
    );
  }

  const notes: string[] = [];
  if (gap >= 0.01) notes.push(`JobTread's total is ${gap.toFixed(2)} off the app's (rounding).`);
  if (after.number !== now.number) notes.push(`JobTread changed the invoice number from ${now.number} to ${after.number}.`);
  if (after.status !== "draft" || after.qboId != null) {
    notes.push(`JobTread now shows ${name} as ${after.status}${after.qboId != null ? ", in QuickBooks" : ""}. Check it before anyone sends it.`);
  }
  if (Math.abs((Number(after.taxRate) || 0) - now.taxRate) > 1e-6) {
    // Put the rate back; the lines are right.
    try {
      await pave(cfg, { updateDocument: { $: { id, taxRate: now.taxRate }, document: { $: { id }, id: {} } } });
    } catch {
      notes.push(`The sales tax rate changed and could not be put back. Set it to ${(now.taxRate * 100).toFixed(2)}% in JobTread.`);
    }
  }

  // 3. The references. Remove first, then add. Each is its own write.
  const changes: { kind: "remove" | "add"; ref: { _type: "document" | "timeEntry"; id: string }; label: string }[] = [
    ...plan.refs.removeBills.map((b) => ({ kind: "remove" as const, ref: { _type: "document" as const, id: b.id }, label: b.label })),
    ...plan.refs.removeTime.map((t) => ({ kind: "remove" as const, ref: { _type: "timeEntry" as const, id: t.id }, label: `${t.who}'s time` })),
    ...plan.refs.addBills.map((b) => ({ kind: "add" as const, ref: { _type: "document" as const, id: b.id }, label: b.label })),
    ...plan.refs.addTime.map((t) => ({ kind: "add" as const, ref: { _type: "timeEntry" as const, id: t.id }, label: `${t.who}'s time` })),
  ];
  let refsAdded = 0;
  let refsRemoved = 0;
  for (const c of changes) {
    const mutation = c.kind === "add" ? "createDocumentReference" : "deleteDocumentReference";
    let error: string | undefined;
    try {
      await pave(cfg, { [mutation]: { $: { documentId: id, reference: c.ref } } });
      if (c.kind === "add") refsAdded++;
      else refsRemoved++;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await journal?.record([
      {
        ...base,
        action: c.kind === "add" ? "invoice.reference.add" : "invoice.reference.remove",
        field: "reference",
        ...(c.kind === "add" ? { after: c.ref.id } : { before: c.ref.id, beforeSource: "read" as const }),
        outcome: error ? "error" : "ok",
        error,
        meta: { type: c.ref._type, label: c.label },
      },
    ]);
  }

  // 4. Read the billed list back: it must hold exactly the plan's bills and time.
  const end = await readDraftInvoice(cfg, id);
  const endBills = new Set(end.bills.map((b) => b.id));
  const endTime = new Set(end.time.map((t) => t.id));
  const missing = [...plan.billIds.filter((x) => !endBills.has(x)), ...plan.timeEntryIds.filter((x) => !endTime.has(x))];
  const extra = [
    ...end.bills.filter((b) => !plan.billIds.includes(b.id)).map((b) => b.id),
    ...end.time.filter((t) => !plan.timeEntryIds.includes(t.id)).map((t) => t.id),
  ];
  if (missing.length) {
    notes.push(
      `${missing.length} bill or time entr${missing.length === 1 ? "y is" : "ies are"} on the invoice but not marked billed by it, ` +
        "so they could be billed again next month. Press Update draft invoice again.",
    );
  }
  if (extra.length) {
    notes.push(
      `${extra.length} bill or time entr${extra.length === 1 ? "y is" : "ies are"} still marked billed by this invoice but not on it, ` +
        "so they would never be billed. Press Update draft invoice again.",
    );
  }
  return { id, number: end.number, url, before: r2(now.price), after: r2(end.price), tax: r2(end.tax), refsAdded, refsRemoved, notes };
}
