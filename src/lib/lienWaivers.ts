/**
 * Lien waivers (owner, 2026-12-13) — which vendors give them, what each bill
 * of theirs has received, and what goes to the warnings inbox. Pure: the route,
 * the warnings source and the page share it.
 *
 * Who is tracked: a vendor set to "Needs lien waivers: Yes" on the Vendors page,
 * or, left on "Auto", one whose JobTread Type field says Subcontractor. "No"
 * overrides the type. Suppliers are tracked only when the office says Yes.
 *
 * Per bill the office records a conditional waiver and an unconditional waiver,
 * each with the date it came in and, optionally, the file (companion table
 * `lien_waivers`). Nothing here is written to JobTread.
 *
 * Warnings, for bills issued on or after `WARN_FROM` only (the history before
 * it would flood the inbox):
 *   • a payment went out and no conditional waiver is recorded;
 *   • 30 days after the bill was paid in full, no unconditional waiver.
 */
import { billPaidState, type PaidState } from "@/lib/billPaid";
import { money } from "@/lib/money";

export type WaiverKind = "conditional" | "unconditional";
export const WAIVER_KINDS: WaiverKind[] = ["conditional", "unconditional"];

/** Bills issued before this date never warn. */
export const WARN_FROM = "2026-12-01";

/** Days after the last payment that an unconditional waiver is due. */
export const UNCONDITIONAL_DAYS = 30;

/** Does this vendor give lien waivers? `override`: true = yes, false = no, null = Auto. */
export function lienWaiversNeeded(vendorType: string, override: boolean | null): boolean {
  if (override !== null) return override;
  return vendorType.trim().toLowerCase() === "subcontractor";
}

/** One received waiver. */
export interface WaiverMark {
  /** "YYYY-MM-DD" it came in. */
  on: string;
  /** The uploaded file's name, or "" when none was kept. */
  fileName: string;
  by: string;
}

/** One bill of a tracked vendor, with its waivers. */
export interface WaiverRow {
  billId: string;
  number: number | null;
  vendorId: string;
  vendorName: string;
  jobId: string;
  jobName: string;
  issueDate: string;
  cost: number;
  paid: PaidState;
  /** The newest payment's date, "YYYY-MM-DD", or "". */
  paidOn: string;
  conditional: WaiverMark | null;
  unconditional: WaiverMark | null;
}

/** A JobTread bill as the rules need it. */
export interface WaiverBillInput {
  id: string;
  number: number | null;
  vendorId: string;
  vendorName: string;
  jobId: string;
  jobName: string;
  issueDate: string;
  cost: number;
  amountPaid: number;
  balance: number;
  paidOn: string;
}

/**
 * Bills joined to their waivers. A credit (cost at or under zero) needs no
 * waiver and is left out.
 */
export function waiverRows(
  bills: WaiverBillInput[],
  marks: Record<string, Partial<Record<WaiverKind, WaiverMark>>>,
): WaiverRow[] {
  return bills
    .filter((b) => b.cost > 0)
    .map((b) => ({
      billId: b.id,
      number: b.number,
      vendorId: b.vendorId,
      vendorName: b.vendorName,
      jobId: b.jobId,
      jobName: b.jobName,
      issueDate: b.issueDate,
      cost: b.cost,
      paid: billPaidState(b),
      paidOn: b.paidOn,
      conditional: marks[b.id]?.conditional ?? null,
      unconditional: marks[b.id]?.unconditional ?? null,
    }));
}

/** The date `days` after `iso` ("YYYY-MM-DD"). */
export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The waivers this bill is overdue for on `todayIso`. */
export function overdueWaivers(r: WaiverRow, todayIso: string): WaiverKind[] {
  if (!r.issueDate || r.issueDate < WARN_FROM) return [];
  const out: WaiverKind[] = [];
  if (!r.conditional && r.paid !== "unpaid") out.push("conditional");
  if (!r.unconditional && r.paid === "paid" && r.paidOn && addDays(r.paidOn, UNCONDITIONAL_DAYS) <= todayIso)
    out.push("unconditional");
  return out;
}

/** "Oct 19, 2026". */
export function dayLabel(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A finding as `report` takes it (lib/findings FindingInput). */
export interface WaiverFinding {
  key: string;
  kind: string;
  subject: string;
  title: string;
  link: string;
}

/** The warnings for every overdue waiver. Keyed by bill and kind. */
export function waiverFindings(rows: WaiverRow[], todayIso: string): WaiverFinding[] {
  const out: WaiverFinding[] = [];
  for (const r of rows) {
    const bill = `${r.vendorName} bill${r.number != null ? ` #${r.number}` : ""} (${money(r.cost)})${r.jobName ? ` on ${r.jobName}` : ""}`;
    for (const kind of overdueWaivers(r, todayIso)) {
      out.push({
        key: `${r.billId}:${kind}`,
        kind: `lien-${kind}`,
        subject: r.vendorName,
        title:
          kind === "conditional"
            ? `${bill} was paid with no conditional lien waiver`
            : `${bill} was paid ${dayLabel(r.paidOn)} and still has no unconditional lien waiver`,
        link: `/lien-waivers?job=${encodeURIComponent(r.jobId)}`,
      });
    }
  }
  return out;
}

export interface WaiverVendorGroup {
  vendorId: string;
  vendorName: string;
  rows: WaiverRow[];
}
export interface WaiverJobGroup {
  jobId: string;
  jobName: string;
  vendors: WaiverVendorGroup[];
}

/** By job (A–Z), then vendor (A–Z), then bill (newest first). */
export function groupWaivers(rows: WaiverRow[]): WaiverJobGroup[] {
  const jobs = new Map<string, WaiverJobGroup>();
  for (const r of rows) {
    let job = jobs.get(r.jobId);
    if (!job) jobs.set(r.jobId, (job = { jobId: r.jobId, jobName: r.jobName || "No job", vendors: [] }));
    let vendor = job.vendors.find((v) => v.vendorId === r.vendorId);
    if (!vendor) job.vendors.push((vendor = { vendorId: r.vendorId, vendorName: r.vendorName, rows: [] }));
    vendor.rows.push(r);
  }
  const out = [...jobs.values()].sort((a, b) => a.jobName.localeCompare(b.jobName));
  for (const j of out) {
    j.vendors.sort((a, b) => a.vendorName.localeCompare(b.vendorName));
    for (const v of j.vendors) v.rows.sort((a, b) => b.issueDate.localeCompare(a.issueDate));
  }
  return out;
}

/** A row missing either waiver. */
export const missingWaiver = (r: WaiverRow): boolean => !r.conditional || !r.unconditional;

/**
 * A job's final waivers: each tracked vendor's LAST bill on the job (newest
 * issue date) needs an unconditional waiver. `missing` names the vendors whose
 * last bill has none.
 */
export function finalWaivers(rows: WaiverRow[]): { vendors: number; missing: string[] } {
  const last = new Map<string, WaiverRow>();
  for (const r of rows) {
    const had = last.get(r.vendorId);
    if (!had || r.issueDate > had.issueDate) last.set(r.vendorId, r);
  }
  const missing = [...last.values()]
    .filter((r) => !r.unconditional)
    .map((r) => r.vendorName)
    .sort((a, b) => a.localeCompare(b));
  return { vendors: last.size, missing };
}

/** The four blank forms the office links (owner adds them later). */
export const WAIVER_FORMS = [
  { key: "conditional-progress", label: "Conditional, progress payment" },
  { key: "unconditional-progress", label: "Unconditional, progress payment" },
  { key: "conditional-final", label: "Conditional, final payment" },
  { key: "unconditional-final", label: "Unconditional, final payment" },
] as const;
export type WaiverFormKey = (typeof WAIVER_FORMS)[number]["key"];
export const WAIVER_FORM_KEYS = new Set<string>(WAIVER_FORMS.map((f) => f.key));

/** A pasted form link, checked: an http(s) URL or "". Null when it is neither. */
export function cleanFormUrl(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (s.length > 1000 || !/^https?:\/\/\S+$/i.test(s)) return null;
  return s;
}
