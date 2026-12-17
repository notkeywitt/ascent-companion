/**
 * The iPhone Home Screen widget's numbers (GET /api/widget-summary).
 *
 * Pure shaping only: the route reads each count, this file turns what came back
 * into one small, fixed-shape answer. A count that could not be read is `null`
 * (the widget shows a dash), never a wrong 0 and never a missing field, so the
 * widget cannot break on a partial answer. Counts only: no names, amounts or
 * ids ever leave the app through this.
 */
import { companyDateParts } from "@/lib/billing";

export interface WidgetSummary {
  /** Bills sitting as drafts in JobTread, waiting to be coded. */
  billsToReview: number | null;
  /** Bills coded and waiting for approval. */
  billsToApprove: number | null;
  /** Bills the app has but JobTread does not. */
  billsMissingFromJobTread: number | null;
  /** SOPs with no review date, or one over a year old. */
  sopsToReview: number | null;
  /** SOPs whose Google Doc was changed in Drive since the app last synced. */
  sopsEditedInDrive: number | null;
  /** Whole days until the next billing cutoff (the 10th). 0 = today. */
  daysToCutoff: number;
  /** Whole days until the next invoice send day (the 15th). 0 = today. */
  daysToInvoiceSend: number;
  /** True when any count above could not be read. */
  partial: boolean;
  /** ISO time the numbers were read. */
  updatedAt: string;
}

/** A count, or null for anything that is not a whole number of zero or more. */
export function cleanCount(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Whole days from today (company time) to the next `day` of a month. Today counts as 0. A short month uses its last day. */
export function daysUntilDayOfMonth(now: Date, day: number): number {
  const { year, month, day: today } = companyDateParts(now);
  const at = (y: number, m: number) => Date.UTC(y, m - 1, Math.min(day, daysInMonth(y, m)));
  const todayMs = Date.UTC(year, month - 1, today);
  let target = at(year, month);
  if (target < todayMs) target = month === 12 ? at(year + 1, 1) : at(year, month + 1);
  return Math.round((target - todayMs) / 864e5);
}

export interface WidgetInputs {
  billsToReview?: unknown;
  billsToApprove?: unknown;
  billsMissingFromJobTread?: unknown;
  sopsToReview?: unknown;
  sopsEditedInDrive?: unknown;
}

/** Turn whatever the reads returned into the fixed-shape summary. */
export function shapeWidgetSummary(raw: WidgetInputs, now: Date, cutoffDay: number, sendDay: number): WidgetSummary {
  const counts = {
    billsToReview: cleanCount(raw.billsToReview),
    billsToApprove: cleanCount(raw.billsToApprove),
    billsMissingFromJobTread: cleanCount(raw.billsMissingFromJobTread),
    sopsToReview: cleanCount(raw.sopsToReview),
    sopsEditedInDrive: cleanCount(raw.sopsEditedInDrive),
  };
  return {
    ...counts,
    daysToCutoff: daysUntilDayOfMonth(now, cutoffDay),
    daysToInvoiceSend: daysUntilDayOfMonth(now, sendDay),
    partial: Object.values(counts).some((v) => v === null),
    updatedAt: now.toISOString(),
  };
}

/** A value from a read that may have failed: its number, or undefined so the shape falls back to null. */
export function settledValue<T>(r: PromiseSettledResult<T>): T | undefined {
  return r.status === "fulfilled" ? r.value : undefined;
}
