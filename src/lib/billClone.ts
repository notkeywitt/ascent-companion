/**
 * BILL CLONES — the pure rules behind the Bill Clones page (/bill-clone).
 *
 * The owner re-files a vendor's month of Expenses as Bills (2026-11-16): each
 * Expense is copied to a new draft document, the copy becomes a Bill, the copy
 * is approved (which pushes it to QuickBooks as a Bill), and the old Expense is
 * voided. The old Expense is deleted or voided in QuickBooks by hand.
 *
 * A clone is found by its externalId: the original's plus "-B". The appscript
 * mirror keys on externalId, so two live bills must never share one.
 */

import { externalIdWithSuffix } from "@/lib/externalId";

export const CLONE_SUFFIX = "-B";

/** The externalId a clone of this document carries. Inside JobTread's 32. */
export function cloneExternalId(original: { id: string; externalId?: string | null }): string {
  return externalIdWithSuffix((original.externalId ?? "").trim() || original.id, CLONE_SUFFIX);
}

export const isCloneExternalId = (externalId?: string | null) =>
  (externalId ?? "").trim().endsWith(CLONE_SUFFIX);

/** A vendor document as the page lists it. */
export interface CloneDoc {
  id: string;
  jobId: string;
  jobName: string;
  number: string;
  externalId: string;
  issueDate: string;
  cost: number;
  name: string;
  status: string;
  qboDocumentType: string;
  qboId: string;
}

/** An Expense to re-file: a live, positive Push-as-Expense document. */
export function isCloneSource(d: CloneDoc): boolean {
  return (
    d.status !== "denied" &&
    !isCloneExternalId(d.externalId) &&
    !/^STMT-/i.test(d.externalId) &&
    d.cost >= 0 &&
    (d.qboDocumentType === "purchase" || (d.name === "Expense" && d.qboDocumentType !== "creditCardCredit"))
  );
}

/** Where a pair stands, in the order the four buttons move it. */
export type PairStage = "no clone" | "cloned" | "bill" | "approved" | "done";

export interface ClonePair {
  original: CloneDoc;
  clone: CloneDoc | null;
  stage: PairStage;
  /** What differs between the two, besides the Bill/Expense type. Empty = a match. */
  differences: string[];
}

export interface ClonePlan {
  pairs: ClonePair[];
  /** Clones with no live original in the month — extras, to look at. */
  extraClones: CloneDoc[];
  /** Live documents left alone: credits, statement bills, anything not an Expense. */
  skipped: CloneDoc[];
}

const money = (n: number) => Math.round(n * 100) / 100;

export const isBillDoc = (d: CloneDoc) => d.name === "Bill" && d.qboDocumentType === "bill";

export function pairStage(original: CloneDoc, clone: CloneDoc | null): PairStage {
  if (!clone) return "no clone";
  if (!isBillDoc(clone)) return "cloned";
  if (clone.status === "draft") return "bill";
  if (original.status !== "denied") return "approved";
  return "done";
}

export function compareClone(original: CloneDoc, clone: CloneDoc): string[] {
  const out: string[] = [];
  if (money(original.cost) !== money(clone.cost)) out.push(`amount ${original.cost} vs ${clone.cost}`);
  if (original.jobId !== clone.jobId) out.push("job");
  if (original.issueDate !== clone.issueDate) out.push("issue date");
  return out;
}

/**
 * Pair each Expense with its clone. A clone pairs with the original whose
 * cloneExternalId it carries, and prefers one on its own job.
 *
 * LIVE originals pair first. A bill voided and re-made on another job shares
 * its externalId with the live re-make, so pairing in document order handed the
 * clone to the void and left the live bill looking un-cloned — and a second
 * Clone would then have made a duplicate. A voided original pairs only with a
 * clone no live original took: that is a finished pair, voided by step 4.
 */
export function planClones(docs: CloneDoc[]): ClonePlan {
  const clones = docs.filter((d) => isCloneExternalId(d.externalId) && d.status !== "denied");
  const used = new Set<string>();
  const pairs: ClonePair[] = [];
  const skipped: CloneDoc[] = [];

  const take = (d: CloneDoc): CloneDoc | null => {
    const key = cloneExternalId(d);
    const candidates = clones.filter((c) => !used.has(c.id) && c.externalId.trim() === key);
    const clone = candidates.find((c) => c.jobId === d.jobId) ?? candidates[0] ?? null;
    if (clone) used.add(clone.id);
    return clone;
  };
  const push = (d: CloneDoc, clone: CloneDoc | null) =>
    pairs.push({ original: d, clone, stage: pairStage(d, clone), differences: clone ? compareClone(d, clone) : [] });

  const originals = docs.filter((d) => !isCloneExternalId(d.externalId));
  for (const d of originals) {
    if (d.status === "denied") continue;
    if (!isCloneSource(d)) {
      skipped.push(d);
      continue;
    }
    push(d, take(d));
  }
  for (const d of originals) {
    if (d.status !== "denied" || !isCloneSource({ ...d, status: "approved" })) continue;
    const clone = take(d);
    if (clone) push(d, clone);
  }
  pairs.sort(
    (a, b) =>
      a.original.issueDate.localeCompare(b.original.issueDate) ||
      a.original.externalId.localeCompare(b.original.externalId),
  );
  return { pairs, extraClones: clones.filter((c) => !used.has(c.id)), skipped };
}

/** A deleted original, as the app's deletion history keeps it (bill_deletions). */
export interface DeletedOriginal {
  docId: string;
  jobId: string;
  jobName: string;
  number: string;
  externalId: string;
  issueDate: string;
  amount: number;
}

/**
 * Put back the originals step 4 DELETED (owner, 2026-12-01: a draft Expense is
 * deleted, not voided, because a void would push it to QuickBooks). JobTread no
 * longer lists them, so without this the clone would read as an extra with no
 * original. Each comes back as a voided ("denied") Expense, which is how
 * planClones already reads a finished pair. Only a deleted original whose clone
 * is still live and unmatched is added.
 */
export function withDeletedOriginals(docs: CloneDoc[], deleted: DeletedOriginal[]): CloneDoc[] {
  const liveIds = new Set(docs.map((d) => d.id));
  const cloneKeys = new Set(
    docs.filter((d) => isCloneExternalId(d.externalId) && d.status !== "denied").map((d) => d.externalId.trim()),
  );
  const originalKeys = new Set(
    docs.filter((d) => !isCloneExternalId(d.externalId) && d.status !== "denied").map((d) => cloneExternalId(d)),
  );
  const extra: CloneDoc[] = [];
  for (const g of deleted) {
    if (liveIds.has(g.docId)) continue;
    const key = cloneExternalId({ id: g.docId, externalId: g.externalId });
    if (!cloneKeys.has(key) || originalKeys.has(key)) continue;
    liveIds.add(g.docId);
    extra.push({
      id: g.docId,
      jobId: g.jobId,
      jobName: g.jobName,
      number: g.number,
      externalId: g.externalId,
      issueDate: g.issueDate,
      cost: g.amount,
      name: "Expense",
      status: "denied",
      qboDocumentType: "purchase",
      qboId: "",
    });
  }
  return extra.length ? [...docs, ...extra] : docs;
}

/** True when a live (not voided) document already carries this clone's externalId. */
export function hasLiveClone(docs: CloneDoc[], original: { id: string; externalId?: string | null }): boolean {
  const key = cloneExternalId(original);
  return docs.some((d) => d.status !== "denied" && d.externalId.trim() === key);
}

/** A draft clone on the wrong job can be voided and cloned again from its original. */
export const canReclone = (p: ClonePair) =>
  !!p.clone &&
  p.original.status !== "denied" &&
  p.clone.jobId !== p.original.jobId &&
  p.clone.status === "draft" &&
  !p.clone.qboId;

/** "2026-10" → its first and last day. */
export function monthRange(ym: string): { first: string; last: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { first: `${ym}-01`, last: `${ym}-${String(days).padStart(2, "0")}` };
}

/** One printed line of a vendor statement, for the double-check. */
export interface StatementLine {
  number: string;
  amount: number;
  statement: string;
}

export type StatementVerdict = "match" | "amount differs" | "not on statement";

/** Normalise an invoice number the way statements and externalIds can both print it. */
export const invoiceKey = (s: string) => s.trim().replace(/^0+/, "").toUpperCase();

/**
 * Check each clone against the month's statement lines, by invoice number (the
 * original's externalId) and amount. Returns the verdict per clone id, and the
 * statement lines no clone accounts for.
 */
export function checkAgainstStatements(
  pairs: ClonePair[],
  lines: StatementLine[],
): { byCloneId: Record<string, { verdict: StatementVerdict; statementAmount?: number }>; unmatched: StatementLine[] } {
  const byKey = new Map<string, StatementLine[]>();
  for (const l of lines) {
    const k = invoiceKey(l.number);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(l);
  }
  const usedLines = new Set<StatementLine>();
  const byCloneId: Record<string, { verdict: StatementVerdict; statementAmount?: number }> = {};
  for (const p of pairs) {
    if (!p.clone) continue;
    const found = (byKey.get(invoiceKey(p.original.externalId)) ?? []).filter((l) => !usedLines.has(l));
    if (found.length === 0) {
      byCloneId[p.clone.id] = { verdict: "not on statement" };
      continue;
    }
    const exact = found.find((l) => money(l.amount) === money(p.clone!.cost)) ?? found[0];
    usedLines.add(exact);
    byCloneId[p.clone.id] = {
      verdict: money(exact.amount) === money(p.clone.cost) ? "match" : "amount differs",
      statementAmount: exact.amount,
    };
  }
  return { byCloneId, unmatched: lines.filter((l) => !usedLines.has(l)) };
}

// ── QBO_MONEY_AUDIT 2.10 (2026-12-02) ────────────────────────────────────────

/**
 * May step 4 remove this pair's original? "" when it may, else the reason.
 * Pure.
 *
 * - The copy must be in QuickBooks, and must MATCH the original (amount, job,
 *   issue date). The pairing trusts the "-B" suffix, so a real vendor invoice
 *   number ending in -B could pair with the wrong "original"; a match is the
 *   proof it is the same bill.
 * - A DRAFT original with a QuickBooks id goes to review, never removed here:
 *   it cannot be deleted (it is in QuickBooks) and voiding a draft walks it
 *   through "pending", which sends it to QuickBooks again.
 */
export function removeOriginalRefusal(p: ClonePair): string {
  if (!p.clone) return "there is no copy";
  if (!p.clone.qboId) return "the copy is not in QuickBooks yet — try again in a minute";
  if (p.differences.length) return `the copy does not match the original (${p.differences.join(", ")}) — check both by hand`;
  if (p.original.status === "draft" && p.original.qboId) {
    return `the original is a draft but already in QuickBooks (${p.original.qboId}) — send it to the bookkeeper; it was not removed`;
  }
  return "";
}

/** One original the bookkeeper still has to delete in QuickBooks. */
export interface QboDeleteRow {
  docId: string;
  number: string;
  issueDate: string;
  amount: number;
  jobName: string;
  /** The original's QuickBooks id — what to delete. */
  qboId: string;
  /** The live copy's QuickBooks id — what stays. */
  copyQboId: string;
}

/**
 * The originals voided in JobTread that QuickBooks still holds: each pair whose
 * original is voided with a QuickBooks id, beside a live copy. Voiding in
 * JobTread does not remove the QuickBooks copy (1.1, 1.5), so until the
 * bookkeeper deletes these, QuickBooks counts the cost twice. A deleted
 * original never reached QuickBooks and is not listed. Pure.
 */
export function qboDeleteList(pairs: ClonePair[]): QboDeleteRow[] {
  return pairs
    .filter((p) => p.original.status === "denied" && p.original.qboId && p.clone && p.clone.status !== "denied")
    .map((p) => ({
      docId: p.original.id,
      number: p.original.externalId || p.original.number,
      issueDate: p.original.issueDate,
      amount: p.original.cost,
      jobName: p.original.jobName,
      qboId: p.original.qboId,
      copyQboId: p.clone!.qboId,
    }));
}

/** The list as text to paste into an email or a sheet: a header row, then one row per original, tab-separated. Pure. */
export function qboDeleteText(rows: QboDeleteRow[]): string {
  const head = ["QuickBooks id to delete", "Invoice #", "Date", "Amount", "Job", "Keep (copy's QuickBooks id)"].join("\t");
  return [head, ...rows.map((r) => [r.qboId, r.number, r.issueDate, r.amount.toFixed(2), r.jobName, r.copyQboId].join("\t"))].join("\n");
}
