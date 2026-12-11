// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { DEPOSIT_CSI } from "@/lib/deposits";
import { pageAll, type PaveConfig } from "./core";
import {
  buildInvoiceDraft,
  dayLabel,
  dayOf,
  readInvoiceDraftSource,
  type InvoiceDraftPlan,
  type InvoiceDraftSource,
} from "./invoiceDraft";
import { findJobDraftInvoices, readDraftInvoice, type DraftInvoiceState } from "./invoiceDraftUpdate";

// ---------------------------------------------------------------------------
// DRAFT INVOICE CHECK — does a job's draft client invoice still hold what its
// bills and labor say? (owner, 2026-12-11: "the app and JobTread can never
// drift from the invoice without alerting me").
//
// The draft is a snapshot: it was built from the month's bills and time on the
// day someone pressed Create (or Update) draft invoice. A bill re-coded or
// re-priced, a time entry fixed, added or moved, a bill voided, or a line
// changed on the invoice itself in JobTread, all leave the draft saying
// something the records no longer do. This check rebuilds the draft the way
// "Update draft invoice" would (buildInvoiceDraft) and compares it with the
// draft as JobTread holds it now, line by line and reference by reference. It
// is off exactly when Update draft invoice would change something.
//
// READ ONLY. It never writes JobTread. What it finds goes to the warnings
// inbox (src/lib/invoiceDrift.ts) and marks the rows on Tracking Sheets,
// Labor and Bills.
// ---------------------------------------------------------------------------

const cents = (n: number) => Math.round(n * 100);
const lineKey = (costCodeId: string | null | undefined, cost: number, price: number) =>
  `${costCodeId ?? ""}|${cents(cost)}|${cents(price)}`;

/** One bill or time entry that does not match the draft, and why, in plain words. */
export interface DriftMark {
  id: string;
  /** "Dirt Doctors INV-f29" or "Ty, Nov 14": what the office calls it. */
  label: string;
  /** new: not on the draft yet · changed: on it at an old amount or code ·
   *  gone: on it, but no longer belongs to the month. */
  reason: DriftReason;
  why: string;
}
export type DriftReason = "new" | "changed" | "gone";

export interface InvoiceDrift {
  jobId: string;
  /** "Customer - Job". */
  jobLabel: string;
  /** The billing month checked, "2026-11". */
  ym: string;
  invoiceId: string;
  number: number | null;
  /** True when the draft holds exactly what Update draft invoice would build. */
  inSync: boolean;
  bills: DriftMark[];
  time: DriftMark[];
  /** Lines on the draft that no bill or time entry explains: changed in JobTread. */
  lines: { id: string; name: string; price: number }[];
  /** Why the amounts could not be compared (the rebuild was refused), or null. */
  unchecked: string | null;
}

const NOT_ON = "Not on the draft invoice yet.";
const CHANGED_BILL = "Changed since the draft invoice was built (amount, cost code or lines).";
const CHANGED_TIME = "Changed since the draft invoice was built (hours, rate or cost code).";

/**
 * PURE — the draft as JobTread holds it, against the month as it is now.
 * `built` is the rebuild, or null with `refused` when buildInvoiceDraft threw
 * (then only the billed lists are compared).
 */
export function compareDraft(
  state: DraftInvoiceState,
  src: InvoiceDraftSource,
  built: InvoiceDraftPlan | null,
  refused: string | null = null,
): InvoiceDrift {
  const u = src.uninvoiced;
  const ym = `${src.year}-${String(src.month).padStart(2, "0")}`;
  const jobName = u.job?.name ?? "";
  const jobLabel = u.customer?.name ? `${u.customer.name} - ${jobName}` : jobName;

  // The month as it is now: its bills and time, by id.
  const bills = new Map(
    u.lines.flatMap((l) =>
      (l.bills ?? []).map((b) => {
        const vendor = l.isSunset ? "Sunset Builders Supply" : l.label;
        return [b.id, { label: `${vendor} ${b.label}`.trim(), group: `${vendor} Bill ${b.label}` }] as const;
      }),
    ),
  );
  const entries = u.lines.find((l) => l.key === "time")?.timeEntries ?? [];
  const short = (iso: string | null | undefined) =>
    iso
      ? new Date(`${dayOf(iso)}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })
      : "";
  const timeLabel = (who: string, startedAt: string | null | undefined) =>
    [who, short(startedAt)].filter(Boolean).join(", ");

  const billMarks = new Map<string, DriftMark>();
  const timeMarks = new Map<string, DriftMark>();
  const markBill = (id: string, reason: DriftReason, why: string) => {
    if (!billMarks.has(id)) billMarks.set(id, { id, label: bills.get(id)?.label ?? "Bill", reason, why });
  };
  const markTime = (id: string, reason: DriftReason, why: string) => {
    const t = entries.find((e) => e.id === id);
    if (!timeMarks.has(id)) timeMarks.set(id, { id, label: timeLabel(t?.employee ?? "Someone", t?.startedAt), reason, why });
  };

  // 1. The billed lists (references): what the draft says it bills.
  const haveBills = new Set(state.bills.map((b) => b.id));
  const haveTime = new Set(state.time.map((t) => t.id));
  for (const id of bills.keys()) if (!haveBills.has(id)) markBill(id, "new", NOT_ON);
  for (const t of entries) if (!haveTime.has(t.id)) markTime(t.id, "new", NOT_ON);
  for (const b of state.bills) {
    if (bills.has(b.id)) continue;
    const why =
      b.status === "denied"
        ? "On the draft invoice, but the bill was voided."
        : b.status === "draft"
          ? "On the draft invoice, but the bill is back in coding."
          : "On the draft invoice, but it is no longer one of this month's bills for this job.";
    billMarks.set(b.id, { id: b.id, label: b.label, reason: "gone", why });
  }
  for (const t of state.time) {
    if (entries.some((e) => e.id === t.id)) continue;
    timeMarks.set(t.id, {
      id: t.id,
      label: timeLabel(t.who, t.startedAt),
      reason: "gone",
      why: "On the draft invoice, but it is no longer in this month's labor for this job.",
    });
  }

  // 2. The lines: pair each draft line with a rebuilt one on the same code,
  //    cost and price — the same pairing Update draft invoice makes
  //    (planDraftUpdate), so the two never disagree on what is off.
  const lines: InvoiceDrift["lines"] = [];
  if (built) {
    const groupName = new Map(state.groups.map((g) => [g.id, g.name]));
    // A "Time Cost for <day>" group back to its day.
    const days = new Map<string, string>();
    for (const iso of [...entries.map((e) => e.startedAt), ...state.time.map((t) => t.startedAt)]) {
      if (iso) days.set(`Time Cost for ${dayLabel(dayOf(iso))}`, dayOf(iso));
    }
    const billByGroup = new Map<string, string>();
    for (const [id, b] of bills) billByGroup.set(b.group, id);
    const originOf = (l: DraftInvoiceState["lines"][number]): string | null => {
      const g = l.groupId ? groupName.get(l.groupId) : undefined;
      if (!g) return null;
      const bill = billByGroup.get(g);
      if (bill) return `bill:${bill}`;
      const day = days.get(g);
      return day && l.jobCostItemId ? `time:${day}|${l.jobCostItemId}` : null;
    };

    const fresh = built.lines.map((l) => ({ key: lineKey(l.costCodeId, l.cost, l.price), origin: l.origin, used: false }));
    const mine = state.lines
      .filter((l) => l.code !== DEPOSIT_CSI)
      .map((l) => ({ line: l, key: lineKey(l.costCodeId, l.cost, l.price), origin: originOf(l), used: false }));
    // Same origin first, so a match is credited to the right bill or day.
    for (const sameOrigin of [true, false]) {
      for (const d of mine) {
        if (d.used) continue;
        const hit = fresh.find((f) => !f.used && f.key === d.key && (!sameOrigin || f.origin === d.origin));
        if (hit) hit.used = d.used = true;
      }
    }

    const changedOrigins = new Set<string>();
    for (const f of fresh) if (!f.used) changedOrigins.add(f.origin);
    for (const d of mine) {
      if (d.used) continue;
      // No cost behind it: typed by hand in JobTread. Update keeps it.
      if (Math.abs(d.line.cost) < 0.005 && Math.abs(d.line.price) >= 0.005) continue;
      if (d.origin) changedOrigins.add(d.origin);
      else lines.push({ id: d.line.id, name: d.line.name || "Line", price: d.line.price });
    }
    for (const o of changedOrigins) {
      if (o.startsWith("bill:")) {
        const id = o.slice(5);
        if (bills.has(id)) markBill(id, "changed", CHANGED_BILL);
      } else {
        const [day, leaf] = o.slice(5).split("|");
        for (const t of entries) {
          if (t.costItemId === leaf && t.startedAt && dayOf(t.startedAt) === day) markTime(t.id, "changed", CHANGED_TIME);
        }
      }
    }
    // A changed line whose bill or day has nothing left this month: the
    // references above already name what went. Nothing else to mark.
  }

  const out = {
    jobId: src.jobId,
    jobLabel,
    ym,
    invoiceId: state.id,
    number: state.number,
    bills: [...billMarks.values()],
    time: [...timeMarks.values()],
    lines,
    unchecked: refused,
  };
  return { ...out, inSync: !refused && !out.bills.length && !out.time.length && !lines.length };
}

/**
 * Read the job's draft for the month and compare it. Writes nothing. Null when
 * the job has no draft invoice for the month (nothing to compare). Throws when
 * a read fails, so the caller reports nothing.
 *
 * Which draft: `invoiceId` when the caller knows it (the board's reconcile
 * does), else the job's draft dated in the month.
 */
export async function checkDraftInvoice(
  cfg: PaveConfig,
  jobId: string,
  ym: string,
  invoiceId?: string,
): Promise<InvoiceDrift | null> {
  const [year, month] = ym.split("-").map(Number);
  let id = invoiceId;
  if (!id) {
    const all = await findJobDraftInvoices(cfg, jobId);
    const mine = all.filter((d) => (d.issueDate ?? "").slice(0, 7) === ym);
    // A draft with no issue date could be this month's: the job's Tracking
    // sheet names it (invoiceId). Say nothing rather than close its rows.
    if (!mine.length && all.some((d) => !d.issueDate)) {
      throw new Error("A draft invoice on this job has no issue date, so its month is not known.");
    }
    if (!mine.length) return null;
    if (mine.length > 1) {
      const head = await readDraftInvoice(cfg, mine[0].id);
      const list = mine.map((d) => (d.number != null ? `#${d.number}` : d.id)).join(", ");
      return {
        jobId,
        jobLabel: "",
        ym,
        invoiceId: head.id,
        number: head.number,
        inSync: false,
        bills: [],
        time: [],
        lines: [],
        unchecked: `This job has ${mine.length} draft invoices for the month (${list}). Delete the extra one in JobTread.`,
      };
    }
    id = mine[0].id;
  }
  const [state, src] = await Promise.all([readDraftInvoice(cfg, id), readInvoiceDraftSource(cfg, jobId, year, month)]);
  if (state.status !== "draft" || state.type !== "customerInvoice" || state.jobId !== jobId) return null;
  let built: InvoiceDraftPlan | null = null;
  let refused: string | null = null;
  try {
    built = buildInvoiceDraft(src);
  } catch (e) {
    refused = e instanceof Error ? e.message : String(e);
  }
  return compareDraft(state, src, built, refused);
}

/** Every draft client invoice in the company: which job, and its billing month. */
export async function listDraftInvoices(
  cfg: PaveConfig,
): Promise<{ id: string; jobId: string; number: number | null; ym: string | null }[]> {
  type Row = { id: string; number?: number | null; issueDate?: string | null; job?: { id?: string | null } | null };
  const rows = await pageAll<Row>(cfg, {
    label: "organization.documents (draft client invoices)",
    query: (args) => ({
      organization: {
        $: { id: cfg.orgId },
        documents: {
          $: {
            ...args,
            where: {
              and: [
                { "=": [{ field: "type" }, { value: "customerInvoice" }] },
                { "=": [{ field: "status" }, { value: "draft" }] },
              ],
            },
          },
          nextPage: {},
          nodes: { id: {}, number: {}, issueDate: {}, job: { id: {} } },
        },
      },
    }),
    pick: (r) => r?.organization?.documents,
  });
  return rows
    .filter((r) => r.job?.id)
    .map((r) => ({
      id: String(r.id),
      jobId: String(r.job!.id),
      number: typeof r.number === "number" ? r.number : null,
      ym: r.issueDate ? String(r.issueDate).slice(0, 7) : null,
    }));
}
