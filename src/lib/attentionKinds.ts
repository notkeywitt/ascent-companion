/**
 * THE KINDS OF WARNING — one plain name per findings source, who may see it,
 * and where its Needs attention row opens (owner, 2026-12-09).
 *
 * Needs attention shows ONE row per kind with a count, never one row per item.
 * The items, with Later, ✕ and the inline fixes, are on the page the row opens:
 * the page where the work is done when one lists them, otherwise the warnings
 * page filtered to that kind (/attention?source=…).
 *
 * `view` gates the kind: a reader sees a kind only with that view (admin sees
 * every kind). That is what keeps the office's list to the pages they can open.
 * A source not listed here is shown to admin only, under its id.
 *
 * Pure: read by the server (homeAttention, /api/findings) and the browser
 * (the warnings page's headings).
 */

export interface WarningKind {
  /** The row's name: what there is to do. */
  label: string;
  /** One item, for the row's line under the name: "5 problems". */
  noun: [one: string, many: string];
  view: string;
  /** Where the row opens. Omit for the warnings page filtered to the kind. */
  href?: (scopes: string[]) => string;
  /** Money first. Shared with the work queues in homeAttention. */
  order: number;
}

export const WARNING_KINDS: Record<string, WarningKind> = {
  "invoice-review": {
    label: "Invoice problems",
    noun: ["problem", "problems"],
    view: "invoice-review",
    // Rows are scoped by billing month; open the newest.
    href: (scopes) => {
      const ym = [...scopes].sort().pop() ?? "";
      return ym ? `/invoice-review?ym=${ym}` : "/invoice-review";
    },
    order: 10,
  },
  // A draft client invoice that no longer holds what its bills and labor say
  // (src/lib/invoiceDrift.ts). One row per bill or time entry that is off.
  "invoice-drift": {
    label: "Draft invoices that don't match their bills and labor",
    noun: ["change", "changes"],
    view: "bill-manage",
    order: 15,
  },
  "flagged-bills": {
    label: "Bills flagged for a correction",
    noun: ["bill", "bills"],
    view: "bill-review",
    order: 40,
  },
  // A tracked vendor's bill paid without its lien waivers (src/lib/lienWaivers.ts).
  "lien-waivers": {
    label: "Lien waivers missing",
    noun: ["waiver", "waivers"],
    view: "lien-waivers",
    href: () => "/lien-waivers",
    order: 45,
  },
  "draft-bills": {
    label: "Draft bills past the cutoff",
    noun: ["bill", "bills"],
    view: "bill-approve",
    order: 50,
  },
  "time-sync": {
    label: "Time that doesn't match JobTread",
    noun: ["entry", "entries"],
    view: "time-sync",
    href: () => "/payroll?section=sync",
    order: 60,
  },
  "sunset-unreconciled": {
    label: "Sunset statements to reconcile",
    noun: ["statement", "statements"],
    view: "payments",
    href: () => "/payments",
    order: 100,
  },
  "sunset-duplicates": {
    label: "Sunset bills entered twice",
    noun: ["bill", "bills"],
    view: "payments",
    href: () => "/payments",
    order: 101,
  },
  // Sunset credits approved but not in QuickBooks, or left pending (src/lib/findingSources.ts).
  "sunset-credits": {
    label: "Sunset credits missing from QuickBooks",
    noun: ["credit", "credits"],
    view: "bill-approve",
    order: 102,
  },
  "tracking-sheet-risks": {
    label: "Tracking sheet columns to fix",
    noun: ["code", "codes"],
    view: "recode",
    order: 105,
  },
  supplies: {
    label: "Supplies running low",
    noun: ["item", "items"],
    view: "supplies",
    order: 110,
  },
  // A certificate filed this year, no "COI Expires" date (src/lib/vendorCoi.ts).
  "coi-no-expiry": {
    label: "Certificates missing an expiry date",
    noun: ["certificate", "certificates"],
    view: "vendors",
    href: () => "/vendors",
    order: 117,
  },
  // First aid / CPR cards 30 days from expiry or past it (src/lib/safetyCardRules.ts).
  "safety-cards": {
    label: "First aid and CPR cards to renew",
    noun: ["card", "cards"],
    view: "safety-cards",
    href: () => "/safety-cards",
    order: 115,
  },
  // Feb 1 to Feb 7: post last year's 300A (src/lib/incidentRules.ts).
  "injury-summary": {
    label: "Injury summary to post",
    noun: ["summary", "summaries"],
    view: "injury-log",
    href: () => `/injury-log/summary?year=${new Date().getFullYear() - 1}`,
    order: 116,
  },
};

/**
 * Sources that are not warnings and never make a row: reminders (their own
 * card and pop-up) and announcement dismissals.
 */
export const NOT_WARNINGS = new Set(["reminders", "notices"]);

/** The heading for a source on the warnings page. */
export const kindLabel = (source: string) => WARNING_KINDS[source]?.label ?? source;

/** Whether a reader with these views and role may see a source's rows. */
export function canSeeKind(source: string, can: (view: string) => boolean, admin: boolean): boolean {
  if (NOT_WARNINGS.has(source)) return false;
  const k = WARNING_KINDS[source];
  return admin || (!!k && can(k.view));
}

/** Where a kind's row opens. */
export function kindHref(source: string, scopes: string[]): string {
  return WARNING_KINDS[source]?.href?.(scopes) ?? `/attention?source=${encodeURIComponent(source)}`;
}
