/**
 * Which list a review finding is on. The ONE rule: the Checks page sorts its
 * findings with it, and Needs attention and the Warnings page tier invoice
 * problems with it (lib/invoiceReview/current.ts), so their counts agree.
 *
 * Claude's verdict decides when there is a current one; the check's own
 * severity decides when there is none, or when the finding moved after the
 * verdict.
 */
import type { Finding } from "./types";

export type ReviewLens = "fix" | "look" | "fine" | "set-aside";

export function lensOf(f: Finding): ReviewLens {
  if (f.suppressedBy) return "set-aside";
  const v = f.disposition && !f.disposition.stale ? f.disposition.verdict : null;
  if (v === "confirmed") return "fix";
  if (v === "probably-fine") return "fine";
  if (v === "needs-human") return "look";
  return f.severity === "error" ? "fix" : "look";
}

/** The Needs attention tier each list lands in. Set aside is not counted. */
export const LENS_TIER = {
  fix: "urgent",
  look: "review",
  fine: "housekeeping",
} as const;
