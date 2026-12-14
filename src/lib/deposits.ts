/**
 * JOB DEPOSITS — one deposit amount and a list of draws (owner, 2026-12-13).
 * The rules and nothing else: no fetch, no database, no React, so
 * `deposits.test.ts` can pin every rule.
 *
 *   Deposit   what the client paid up front, entered on the deposit card. It
 *             can be attached to the JobTread / QuickBooks payments that paid it.
 *   Draws     each amount taken off the deposit. A draw can be attached to the
 *             Deposit (CD) line on a client invoice that took it; an attached
 *             draw shows the line's amount as JobTread holds it now.
 *   Left      Deposit − the draws.
 *
 * Both live in the companion database (src/lib/depositLinks.ts). A draw whose
 * line was removed in JobTread, or whose invoice was voided, stays on the list
 * and stops counting.
 */

/** The org's Contract Deposit cost code number. */
export const DEPOSIT_CSI = "CD";

/** Half a cent: below this, two dollar figures are the same figure. */
const CENT = 0.005;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A typed dollar figure: "$128,842.00" and "128842" both read 128842. Blank reads 0. */
export function parseDollars(v: unknown): number {
  return Number(String(v ?? "").replace(/[$,\s]/g, "") || 0);
}

// ── inputs ───────────────────────────────────────────────────────────────────

/** The customer invoice a deposit line sits on. */
export interface DepositInvoice {
  id: string;
  number: number | null;
  name: string;
  /** draft | pending | approved | denied. `denied` is the void. */
  status: string;
  /** YYYY-MM-DD. */
  issueDate: string | null;
  priceWithTax: number;
  amountPaid: number;
  jobId: string | null;
}

/** A CD-coded line on a customer invoice, as JobTread holds it now. */
export interface DepositLine {
  id: string;
  price: number;
  isTaxable: boolean;
  invoice: DepositInvoice;
}

/** One draw as the companion database holds it. */
export interface StoredDraw {
  id: number;
  /** Positive dollars. For an attached draw, what the line held when last saved. */
  amount: number;
  /** YYYY-MM-DD, or "" when not known. */
  date: string;
  note: string;
  /** The JobTread CD line this draw is attached to. */
  lineId: string | null;
}

export interface StoredDeposit {
  /** Null: no deposit entered yet. */
  amount: number | null;
  /** The JobTread payment ids that paid the deposit. */
  paymentIds: string[];
  draws: StoredDraw[];
}

// ── the deposit ──────────────────────────────────────────────────────────────

export interface Draw extends StoredDraw {
  invoiceId: string | null;
  invoiceNumber: number | null;
  invoiceStatus: string | null;
  /** ok counts; voided (its invoice was voided) and removed (its line is gone) do not. */
  state: "ok" | "voided" | "removed";
}

export interface Deposit {
  amount: number | null;
  paymentIds: string[];
  /** Oldest first. */
  draws: Draw[];
  /** The sum of the draws that count. */
  applied: number;
  /** Deposit − applied. Null when no deposit is entered. */
  left: number | null;
  /** Negative CD lines in JobTread on no draw, on invoices that are not voided. */
  unlisted: DepositLine[];
}

export function buildDeposit(stored: StoredDeposit, lines: DepositLine[]): Deposit {
  const byLine = new Map(lines.map((l) => [l.id, l]));
  const draws: Draw[] = stored.draws.map((d) => {
    if (!d.lineId) return { ...d, invoiceId: null, invoiceNumber: null, invoiceStatus: null, state: "ok" };
    const l = byLine.get(d.lineId);
    if (!l) return { ...d, invoiceId: null, invoiceNumber: null, invoiceStatus: null, state: "removed" };
    return {
      ...d,
      amount: round2(-l.price),
      date: l.invoice.issueDate ?? d.date,
      invoiceId: l.invoice.id,
      invoiceNumber: l.invoice.number,
      invoiceStatus: l.invoice.status,
      state: l.invoice.status === "denied" ? "voided" : "ok",
    };
  });
  draws.sort((a, b) => (a.date || "0000").localeCompare(b.date || "0000") || a.id - b.id);
  const listed = new Set(stored.draws.map((d) => d.lineId).filter(Boolean));
  const applied = round2(draws.filter((d) => d.state === "ok").reduce((s, d) => s + d.amount, 0));
  return {
    amount: stored.amount,
    paymentIds: stored.paymentIds,
    draws,
    applied,
    left: stored.amount == null ? null : round2(stored.amount - applied),
    unlisted: lines.filter((l) => l.price < -CENT && l.invoice.status !== "denied" && !listed.has(l.id)),
  };
}

/**
 * The one-time move of a job's deposit from the 2026-10 model: Previously
 * applied becomes one draw, each JobTread draw line becomes an attached draw,
 * and a deposit read from a paid deposit invoice (Gormley Studio #8) becomes
 * the entered amount, attached to the payments that paid it.
 */
export function importOldDeposit(
  old: { amount: number | null; previouslyApplied: number },
  lines: DepositLine[],
  payments: { invoiceId: string; paymentId: string }[],
): { amount: number | null; paymentIds: string[]; draws: Omit<StoredDraw, "id">[] } {
  const live = lines.filter((l) => l.invoice.status !== "denied" && Math.abs(l.price) >= CENT);
  const draws: Omit<StoredDraw, "id">[] = [];
  if (old.previouslyApplied >= CENT) {
    draws.push({ amount: round2(old.previouslyApplied), date: "", note: "Before JobTread", lineId: null });
  }
  for (const l of live) {
    if (l.price < 0) draws.push({ amount: round2(-l.price), date: l.invoice.issueDate ?? "", note: "", lineId: l.id });
  }
  if (old.amount != null) return { amount: round2(old.amount), paymentIds: [], draws };
  const depositInvoices = live.filter((l) => l.price > 0 && l.invoice.status !== "draft");
  if (!depositInvoices.length) return { amount: null, paymentIds: [], draws };
  // A deposit invoice pays down in proportion: the share of its total paid is
  // the share of the deposit line received.
  const amount = depositInvoices.reduce((s, l) => {
    const inv = l.invoice;
    const share = inv.priceWithTax > CENT ? Math.min(1, Math.max(0, inv.amountPaid / inv.priceWithTax)) : 0;
    return s + l.price * share;
  }, 0);
  const ids = new Set(depositInvoices.map((l) => l.invoice.id));
  const paymentIds = [...new Set(payments.filter((p) => ids.has(p.invoiceId)).map((p) => p.paymentId))];
  return { amount: round2(amount), paymentIds, draws };
}

// ── the tracking sheet's Deposits tab ────────────────────────────────────────

/** What appscript `writeTrackingDeposits` writes to the sheet's "Deposits" tab. */
export interface DepositSheetPayload {
  rows: {
    date: string | null;
    kind: "drawn" | "draft";
    invoiceNumber: number | null;
    invoiceName: string;
    status: string;
    amount: number;
  }[];
  summary: {
    deposit: number;
    previouslyApplied: number;
    /** Drawn in months before `ym`. */
    drawnBefore: number;
    /** Drawn in `ym`, drafts included. */
    drawnThis: number;
    /** Null when no deposit is entered. */
    left: number | null;
    ym: string;
  };
}

/** The deposit as the sheet's Deposits tab shows it for billing month `ym` (YYYY-MM). */
export function depositSheetPayload(dep: Deposit, ym: string): DepositSheetPayload {
  const counted = dep.draws.filter((d) => d.state === "ok");
  const sum = (ds: Draw[]) => round2(ds.reduce((s, d) => s + d.amount, 0));
  // An undated draw (Before JobTread) is earlier than any month.
  const drawnBefore = sum(counted.filter((d) => d.date.slice(0, 7) < ym));
  const drawnThis = sum(counted.filter((d) => d.date.slice(0, 7) === ym));
  return {
    rows: counted.map((d) => ({
      date: d.date || null,
      kind: d.invoiceStatus === "draft" ? "draft" : "drawn",
      invoiceNumber: d.invoiceNumber,
      invoiceName: d.note,
      status: d.invoiceStatus ?? "",
      amount: d.amount,
    })),
    summary: {
      deposit: dep.amount ?? 0,
      previouslyApplied: 0,
      drawnBefore,
      drawnThis,
      left: dep.amount == null ? null : round2(dep.amount - drawnBefore - drawnThis),
      ym,
    },
  };
}

// ── applying the deposit to a draft invoice ──────────────────────────────────

/** The draft invoice a draw is about to land on, as JobTread holds it now. */
export interface DrawInvoice {
  id: string;
  number: number | null;
  status: string;
  /** The invoice total as it stands, after any draw it already carries. */
  priceWithTax: number;
  /** Already pushed to QuickBooks (`qboId` set). */
  inQbo: boolean;
  /** The CD lines on THIS invoice. */
  depositLines: { id: string; price: number }[];
}

export type DrawPlan =
  | {
      ok: true;
      mode: "create" | "update" | "delete" | "noop";
      /** The existing draw line, for update and delete. */
      lineId: string | null;
      /** The draw before and after, as positive dollars. */
      from: number;
      to: number;
    }
  | { ok: false; error: string };

/**
 * Whether applying `amount` of the deposit to this invoice is allowed, and how:
 * add its one Deposit line, change it, or remove it (amount 0). The route runs
 * this on a deposit it has JUST read, never on what the browser sent.
 */
export function planDepositDraw(dep: Deposit, inv: DrawInvoice, amount: number): DrawPlan {
  const num = inv.number != null ? `#${inv.number}` : "This invoice";
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, error: "Enter the amount as dollars." };
  const to = round2(amount);
  if (inv.status !== "draft") {
    return { ok: false, error: `${num} is ${inv.status}, not a draft. Change a sent invoice in JobTread.` };
  }
  if (inv.inQbo) return { ok: false, error: `${num} is already in QuickBooks. Change it in JobTread.` };
  if (inv.depositLines.some((l) => l.price > 0)) {
    return { ok: false, error: `${num} is a deposit invoice. A deposit is applied to the invoices after it.` };
  }
  const lines = inv.depositLines.filter((l) => l.price < 0);
  if (lines.length > 1) {
    return { ok: false, error: `${num} carries ${lines.length} Deposit lines. Leave one in JobTread, then try again.` };
  }
  const line = lines[0] ?? null;
  const from = line ? round2(-line.price) : 0;
  if (to === from) return { ok: true, mode: "noop", lineId: line?.id ?? null, from, to };
  if (to > 0 && dep.left == null) return { ok: false, error: "Enter the deposit first." };
  // What this invoice already takes counts toward the balance only when it is on the list.
  const counted = dep.draws.some((d) => d.state === "ok" && line && d.lineId === line.id) ? from : 0;
  const available = round2((dep.left ?? 0) + counted);
  if (to > available + CENT) return { ok: false, error: `Only ${usd(available)} of the deposit is left.` };
  const invoiceMax = round2(inv.priceWithTax + from);
  if (to > invoiceMax + CENT) return { ok: false, error: `That is more than ${num}'s total of ${usd(invoiceMax)}.` };
  return { ok: true, mode: !line ? "create" : to === 0 ? "delete" : "update", lineId: line?.id ?? null, from, to };
}

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
