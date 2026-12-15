// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { DEPOSIT_CSI } from "@/lib/deposits";
import { pave, type PaveConfig } from "./core";
import {
  buildInvoiceDraft,
  dayLabel,
  dayOf,
  readInvoiceDraftSource,
  readInvoiceRefs,
  type InvoiceDraftJournal,
  type InvoiceDraftPlan,
  type InvoiceDraftSource,
  type RefNode,
} from "./invoiceDraft";
import { draftFingerprint, readDraftInvoice, type DraftInvoiceState } from "./invoiceDraftUpdate";

// ---------------------------------------------------------------------------
// CONNECT BILLS AND LABOR — "Connect bills and labor to #N" (owner, 2026-12-13).
//
// An invoice cloned in JobTread (the office's way to change one already in
// QuickBooks: clone, void the old one, fix the clone, approve it) carries the
// lines but not the billed list: no bill or time entry points at it. The void
// can stay for the record: a bill on a void invoice only still reads as open
// (`_isOnLiveInvoice`), so it connects to the clone. The app then reads the month as never invoiced, the invoice check says
// the labor is missing, and Create draft invoice would bill it all again.
//
// This only ADDS references (createDocumentReference), one per bill and time
// entry whose lines the invoice already carries. It never touches a line, a
// total, the status or QuickBooks, and never removes a reference.
//
// Matching: the month's open bills and time are built into lines exactly as
// Create draft invoice builds them (buildInvoiceDraft), and each built line is
// paired with an invoice line on the same cost code and cost. A bill connects
// when ALL its lines are on the invoice; a day's time on one budget item
// connects when its line is. With two invoices in a month, each connects only
// what it carries.
// ---------------------------------------------------------------------------

const cents = (n: number) => Math.round(n * 100);

export interface ConnectPlan {
  invoiceId: string;
  number: number | null;
  status: string;
  fingerprint: string;
  bills: { id: string; label: string; cost: number }[];
  time: { id: string; who: string; day: string; cost: number }[];
  /** Bills or days of time only part of which is on the invoice: left alone. */
  partly: string[];
  /** Invoice lines nothing open explains (the deposit is left out of this). */
  unexplained: { name: string; code: string; cost: number }[];
}

/**
 * PURE — what one invoice can connect. `taken` is the bill and time-entry ids
 * another live invoice already holds: never connected twice.
 */
export function planInvoiceConnect(
  state: DraftInvoiceState,
  src: InvoiceDraftSource,
  built: InvoiceDraftPlan,
  taken: Set<string>,
): ConnectPlan {
  const lines = state.lines.filter((l) => l.code !== DEPOSIT_CSI);
  // Invoice lines still free, by cost code and cost.
  const free = new Map<string, number>();
  const keyOf = (costCodeId: string | null, cost: number) => `${costCodeId ?? ""}|${cents(cost)}`;
  for (const l of lines) free.set(keyOf(l.costCodeId, l.cost), (free.get(keyOf(l.costCodeId, l.cost)) ?? 0) + 1);

  // Built lines grouped by what they came from.
  const byOrigin = new Map<string, InvoiceDraftPlan["lines"]>();
  for (const l of built.lines) byOrigin.set(l.origin, [...(byOrigin.get(l.origin) ?? []), l]);

  const entries = src.uninvoiced.lines.find((l) => l.key === "time")?.timeEntries ?? [];
  const billInfo = new Map(
    src.uninvoiced.lines.flatMap((l) =>
      (l.bills ?? []).map((b) => [b.id, { label: `${l.isSunset ? "Sunset Builders Supply" : l.label} ${b.label}`.trim(), cost: b.cost }] as const),
    ),
  );
  const have = new Set([...state.bills.map((b) => b.id), ...state.time.map((t) => t.id)]);

  const plan: ConnectPlan = {
    invoiceId: state.id,
    number: state.number,
    status: state.status,
    fingerprint: draftFingerprint(state),
    bills: [],
    time: [],
    partly: [],
    unexplained: [],
  };
  // ponytail: first come, first paired. Two origins with the same code and cost
  // are interchangeable, so the order only matters when one is partly on.
  for (const [origin, mine] of byOrigin) {
    const need = new Map<string, number>();
    for (const l of mine) need.set(keyOf(l.costCodeId, l.cost), (need.get(keyOf(l.costCodeId, l.cost)) ?? 0) + 1);
    const on = Array.from(need).filter(([k, n]) => (free.get(k) ?? 0) >= n).length;
    const ids =
      origin.startsWith("bill:")
        ? [origin.slice(5)]
        : entries
            .filter((t) => `time:${dayOf(t.startedAt ?? "")}|${t.costItemId}` === origin)
            .map((t) => t.id);
    const open = ids.filter((id) => !have.has(id) && !taken.has(id));
    if (on === 0) continue;
    const [day, leafId] = origin.slice(5).split("|");
    const label = origin.startsWith("bill:")
      ? billInfo.get(ids[0])?.label ?? "A bill"
      : `${src.leaves[leafId]?.name || "Time"} on ${dayLabel(day)}`;
    if (on < need.size) {
      plan.partly.push(label);
      continue;
    }
    for (const [k, n] of need) free.set(k, (free.get(k) ?? 0) - n);
    if (origin.startsWith("bill:")) {
      for (const id of open) plan.bills.push({ id, label, cost: billInfo.get(id)?.cost ?? 0 });
    } else {
      for (const t of entries.filter((e) => open.includes(e.id))) {
        plan.time.push({ id: t.id, who: t.employee, day: dayOf(t.startedAt ?? ""), cost: t.cost });
      }
    }
  }
  // Invoice lines nothing paired with: typed by hand, or changed after the clone.
  // Only on an invoice holding nothing yet: once some is connected, the lines
  // of what it already holds are not open and would read as unexplained.
  if (!have.size) for (const l of lines) {
    const k = keyOf(l.costCodeId, l.cost);
    if ((free.get(k) ?? 0) > 0) {
      free.set(k, free.get(k)! - 1);
      plan.unexplained.push({ name: l.name, code: l.code, cost: l.cost });
    }
  }
  return plan;
}

/** Why an invoice cannot be connected, or null. PURE. */
export function connectRefusal(state: DraftInvoiceState, jobId: string, ym: string): string | null {
  const n = state.number != null ? `#${state.number}` : "This invoice";
  if (state.type !== "customerInvoice") return "That document is not a client invoice.";
  if (state.jobId !== jobId) return `${n} is on another job.`;
  if (state.status === "denied") return `${n} is void.`;
  if (!String(state.issueDate ?? "").startsWith(ym)) return `${n} is not dated in this billing month.`;
  return null;
}

/** The job's client invoices dated in the billing month, void ones left out. */
async function monthInvoiceIds(cfg: PaveConfig, jobId: string, ym: string): Promise<string[]> {
  const r = await pave(cfg, {
    job: {
      $: { id: jobId },
      documents: {
        $: { size: 50, where: ["type", "=", "customerInvoice"], sortBy: [{ field: "createdAt", order: "desc" }] },
        nodes: { id: {}, status: {}, issueDate: {} },
      },
    },
  });
  const nodes: { id: string; status?: string; issueDate?: string | null }[] = r?.job?.documents?.nodes ?? [];
  return nodes.filter((d) => d.status !== "denied" && String(d.issueDate ?? "").startsWith(ym)).map((d) => String(d.id));
}

/**
 * Every read, then the pure plan for each of the month's invoices (or the one
 * named). Returns only invoices with something to connect. Writes nothing.
 */
export async function prepareInvoiceConnect(
  cfg: PaveConfig,
  jobId: string,
  year: number,
  month: number,
  invoiceId?: string,
): Promise<ConnectPlan[]> {
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const ids = invoiceId ? [invoiceId] : await monthInvoiceIds(cfg, jobId, ym);
  if (!ids.length) return [];
  const src = await readInvoiceDraftSource(cfg, jobId, year, month);
  let built: InvoiceDraftPlan;
  try {
    built = buildInvoiceDraft(src);
  } catch (e) {
    // "Nothing to invoice" means nothing is open, so nothing to connect.
    if (/^Nothing to invoice/.test(e instanceof Error ? e.message : "")) return [];
    throw e;
  }
  const on = await readInvoiceRefs(cfg, jobId, built.billIds, built.timeEntryIds);
  const plans: ConnectPlan[] = [];
  for (const id of ids) {
    const state = await readDraftInvoice(cfg, id);
    const refusal = connectRefusal(state, jobId, ym);
    if (refusal) {
      if (invoiceId) throw new Error(refusal);
      continue;
    }
    // Held by another invoice that is not void: never connect it twice.
    const taken = new Set(
      Array.from(on).flatMap(([x, ns]: [string, RefNode[]]) => (ns.some((n) => n.status !== "denied" && n.id !== id) ? [x] : [])),
    );
    const plan = planInvoiceConnect(state, src, built, taken);
    if (invoiceId || plan.bills.length || plan.time.length) plans.push(plan);
  }
  return plans;
}

export interface ConnectResult {
  id: string;
  number: number | null;
  url: string;
  added: number;
  /** Small things that are off, in plain words. */
  notes: string[];
}

/**
 * WRITE — add the plan's references, one at a time, then read them back.
 * Refuses if the invoice changed since the preview. Never removes one.
 */
export async function sendInvoiceConnect(
  cfg: PaveConfig,
  jobId: string,
  ym: string,
  plan: ConnectPlan,
  opts: { journal?: InvoiceDraftJournal } = {},
): Promise<ConnectResult> {
  const id = plan.invoiceId;
  const url = `https://app.jobtread.com/jobs/${jobId}/documents/${id}`;
  const name = plan.number != null ? `#${plan.number}` : "The invoice";
  const now = await readDraftInvoice(cfg, id);
  const refusal = connectRefusal(now, jobId, ym);
  if (refusal) throw new Error(refusal);
  if (draftFingerprint(now) !== plan.fingerprint) {
    throw new Error(`${name} changed in JobTread since you opened this. Nothing was changed. Close and try again.`);
  }

  const base = { entity: "invoice", entityId: id, docId: id, jobId };
  const adds = [
    ...plan.bills.map((b) => ({ ref: { _type: "document" as const, id: b.id }, label: b.label })),
    ...plan.time.map((t) => ({ ref: { _type: "timeEntry" as const, id: t.id }, label: `${t.who}'s time on ${t.day}` })),
  ];
  let added = 0;
  let firstError = "";
  for (const a of adds) {
    let error: string | undefined;
    try {
      await pave(cfg, { createDocumentReference: { $: { documentId: id, reference: a.ref } } });
      added++;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      firstError ||= error;
    }
    await opts.journal?.record([
      {
        ...base,
        action: "invoice.reference.add",
        field: "reference",
        after: a.ref.id,
        outcome: error ? "error" : "ok",
        error,
        meta: { type: a.ref._type, label: a.label, via: "connect", status: now.status, inQbo: now.inQbo },
      },
    ]);
    // The first one refused: JobTread will refuse the rest the same way.
    if (error && added === 0) break;
  }

  const end = await readDraftInvoice(cfg, id);
  const held = new Set([...end.bills.map((b) => b.id), ...end.time.map((t) => t.id)]);
  const missing = adds.filter((a) => !held.has(a.ref.id)).length;
  const notes: string[] = [];
  if (missing) {
    notes.push(
      `${missing} of ${adds.length} did not connect` + (firstError ? ` (JobTread said: ${firstError})` : "") + ". Nothing else was changed.",
    );
  }
  if (Math.abs(end.price - now.price) > 0.005) notes.push(`${name}'s total moved from ${now.price.toFixed(2)} to ${end.price.toFixed(2)}. Check it in JobTread.`);
  return { id, number: end.number, url, added: adds.length - missing, notes };
}
