/**
 * IS EVERY LINE ON A CLIENT INVOICE PRICED AT THE JOB'S P&O?
 *
 * The job's P&O is a markup the office types on the Job Details card: the
 * JobTread job custom field "P&O", a number such as 18 (meaning cost × 1.18).
 *
 * JobTread stores a margin, not a markup. An 18% markup is a 15.2542…% margin,
 * and a line where someone typed 15.25 comes out at cost × 1.179941: a cent or
 * a few short on each line. Probed 2026-12-18 on November 2026's invoices: Main
 * House Pre-Construction #41 and Beach Shack #61 had nearly every line on that
 * ratio; Patio Repair #26 and Main House #70 had none.
 *
 * A line is on its P&O when its total, OR its unit price, is within half a cent
 * of cost × markup. JobTread prices some lines by the total (round the price)
 * and time lines by the rate (round the rate, then × hours), so either is right.
 * Deposit, warranty and sales tax lines, and lines with no cost, are not judged.
 */
import { DEPOSIT_CSI } from "@/lib/deposits";
import { SALES_TAX_CSI } from "@/lib/salesTax";
import { WARRANTY_CSI } from "@/lib/warranty";

export interface PnoLine {
  name: string;
  code: string;
  quantity: number;
  unitCost: number;
  unitPrice: number;
  cost: number;
  price: number;
}

export interface PnoResult {
  /** The job's P&O as a percent (18), or null when the job has none set. */
  pno: number | null;
  /** Lines the check looked at. */
  judged: number;
  /** Every judged line priced at cost: a materials invoice billed at cost. */
  atCost: boolean;
  /** Lines not at the job's P&O, each with the P&O it does carry. */
  off: { name: string; code: string; cost: number; price: number; pno: number }[];
}

const SKIP = new Set([DEPOSIT_CSI, WARRANTY_CSI, SALES_TAX_CSI]);
const HALF_CENT = 0.0051;

/** The "P&O" job custom field's value as a percent, or null. Accepts "18" or "18%". */
export function pnoFromFields(fields: { name: string; value: unknown }[]): number | null {
  const f = fields.find((x) => /^p\s*(&|and|n)\s*o\b/i.test(x.name.trim()));
  const n = parseFloat(String(f?.value ?? "").replace("%", ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function checkPno(lines: PnoLine[], pno: number | null): PnoResult {
  const judged = lines.filter((l) => !SKIP.has(l.code.trim()) && Math.abs(l.cost) >= 0.005);
  const atCost = judged.length > 0 && judged.every((l) => Math.abs(l.price - l.cost) < 0.011);
  if (pno == null || atCost) return { pno, judged: judged.length, atCost, off: [] };
  const m = 1 + pno / 100;
  const off = judged
    .filter((l) => Math.abs(l.price - l.cost * m) > HALF_CENT && Math.abs(l.unitPrice - l.unitCost * m) > HALF_CENT)
    .map((l) => ({
      name: l.name,
      code: l.code,
      cost: l.cost,
      price: l.price,
      pno: Math.round((l.price / l.cost - 1) * 10000) / 100,
    }));
  return { pno, judged: judged.length, atCost, off };
}
