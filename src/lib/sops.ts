/** Company SOPs — a title, an intro and named sections, each a list of steps. Stored as JSON under the "sops" key of company_details. */
export interface SopStep {
  text: string;
  /** Shown in a highlighted box above the step. Say what goes wrong if it is skipped. Empty for most steps. */
  warning: string;
}
export interface SopSection {
  id: string;
  title: string;
  /** One action per step. Numbers are not stored: they come from the order, so adding or removing a step renumbers. */
  steps: SopStep[];
}
export interface Sop {
  id: string;
  title: string;
  /** The text above the sections. An SOP saved before sections existed has only this. */
  body: string;
  /** "Before you start": who does it, what starts it, the tools, what to have on hand. */
  before: string;
  /** The person or role who keeps this SOP right. */
  owner: string;
  /** Last day someone checked it against the real process, YYYY-MM-DD. Empty if never. */
  reviewed: string;
  sections: SopSection[];
}

const DAY = 864e5;
/** True when the SOP has a review date older than a year, or none at all. */
export const isStale = (s: Sop, now = Date.now()): boolean => {
  const t = Date.parse(s.reviewed);
  return Number.isNaN(t) || now - t > 365 * DAY;
};

/** An older section kept its steps as one block of text. One step per line; drop a typed "1." / "2)" / "-" lead. */
const fromText = (t: string): string[] => t.split("\n").map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean);

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  // A step saved as plain text (the first numbered-steps version) has no warning.
  const cleanStep = (v: unknown): SopStep =>
    typeof v === "string"
      ? { text: s(v, 2000), warning: "" }
      : { text: s((v as SopStep)?.text, 2000), warning: s((v as SopStep)?.warning, 500) };
  return input.map((x: Record<string, unknown>, i) => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
    before: s(x?.before, 2000),
    owner: s(x?.owner, 120),
    reviewed: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.reviewed, 10)) ? s(x?.reviewed, 10) : "",
    sections: (Array.isArray(x?.sections) ? x.sections.slice(0, 30) : []).map(
      (y: Record<string, unknown>, j: number) => ({
        id: s(y?.id, 40) || `s-${i}-${j}`,
        title: s(y?.title, 120) || "Untitled section",
        steps: (Array.isArray(y?.steps) ? y.steps.map(cleanStep) : fromText(s(y?.body, 20000)).map((text) => ({ text, warning: "" })))
          .filter((st) => st.text || st.warning)
          .slice(0, 100),
      }),
    ),
  }));
}

/** A to Z by title. */
export const sortSops = (list: Sop[]): Sop[] => [...list].sort((a, b) => a.title.localeCompare(b.title));

/** Merge starter SOPs into a saved list. Matches by id, then by title; a match is left exactly as saved so edits survive. */
export function mergeSops(saved: Sop[], seeds: Sop[]): Sop[] {
  const has = (s: Sop) => saved.some((x) => x.id === s.id || x.title.toLowerCase() === s.title.toLowerCase());
  return [...saved, ...seeds.filter((s) => !has(s))];
}

type SeedStep = string | [text: string, warning: string];
/** A starter SOP. The category, who it is for and the page it lives on go at the top of the intro, since an SOP has no fields for them. */
const seed = (
  id: string,
  title: string,
  category: string,
  roles: string,
  page: string,
  owner: string,
  before: string,
  sections: [string, SeedStep[]][],
): Sop => ({
  id,
  title,
  body: `Category: ${category}\nApplies to: ${roles}\nRelated page: ${page}`,
  before,
  owner,
  reviewed: "2026-12-16",
  sections: sections.map(([t, steps], i) => ({
    id: `${id}-${i + 1}`,
    title: t,
    steps: steps.map((st) => (typeof st === "string" ? { text: st, warning: "" } : { text: st[0], warning: st[1] })),
  })),
});

/** Washington-adapted starter SOPs. Added once, by id, to the saved list (see /api/sops). */
export const SEED_SOPS: Sop[] = [
  seed("sop-4501", "SOP-4501 — How We Write & Maintain SOPs", "Operations", "Admin, Office", "/sops", "Office / Admin",
    "All company SOPs live in Ascent Assistant (/sops) so the team always works from one current version. Do not keep separate Word docs, Basecamp drafts, or printed binders.",
    [
      ["Creating or Updating an SOP", [
        "Anyone on the team can request a new SOP or flag an outdated step by letting Office or Admin know.",
        "Office/Admin drafts or edits the SOP in /sops using plain construction-office English (no software jargon), assigning an owner, the roles it applies to, and the app page where the work happens.",
        "Review the draft with the Owner and the team members who actually perform the work, adjust any steps based on their feedback, and save.",
      ]],
      ["Ongoing Review Cadence", [
        "Review every SOP at least once every 12 months. Any SOP past 365 days automatically displays a Needs review badge in /sops.",
        ["Whenever a company policy, JobTread rule, or app workflow changes, update the matching SOP the same week and click Reviewed today.",
          "Never leave outdated software names or dead spreadsheet links in an SOP. If a step moves into Ascent Assistant, delete the old manual step right away."],
      ]],
    ]),
  seed("sop-4301", "SOP-4301 — Monthly Billing & Admin Close Checklist", "Bookkeeping & Close", "Admin, Office", "/invoicing-summary", "Office / Admin",
    "Ascent bills cost-plus monthly using the 10th-of-the-month arrival cutoff (vendor bills arriving on or before the 10th count toward the prior billing month). Complete Sections 1 and 2 in order before sending client invoices on the 15th.",
    [
      ["Capture & Reconcile All Monthly Costs (1st–10th)", [
        "Pull the latest Capital One credit card activity, match receipts, and track down any unlogged charges using SOP-4303 so every job purchase is entered as a coded JobTread bill.",
        "Clear Bills > Inbox (To log, Stuck, and Check mail) and run /amazon-import so zero vendor invoices are waiting unlogged.",
        "Reconcile monthly vendor statements for Sunset Builders Supply (/sunset-statements) and LSWDD (/lswdd-statements) against logged bills, capturing any missing bills or credits (and pay statement vendors on time to capture prompt-pay discounts).",
        "Review /labor and /time-sync for the billing month to confirm all crew hours are posted to JobTread and pay rates match the Labor Rates Map.",
      ]],
      ["Pre-Send Audit & Client Invoicing (10th–15th)", [
        "Open Job Costing > Checks for the billing month, press Check again, and clear every To fix and To confirm item.",
        ["On each job's Tracking Sheet, finish coding and click Approve & send to QuickBooks on all reviewed bills and labor.",
          "Approving a bill in JobTread immediately pushes it to QuickBooks Online and freezes it against edits or deletion. Double-check vendor, job, dates, and tax before approving."],
        "Open Invoicing (/invoicing-summary), create or update draft client invoices, review client notes, and send invoices from QuickBooks Online / JobTread.",
        "Verify every sent invoice updates to Sent on the Invoicing tracker with no \"Not shared with customer\" warning.",
        "Click Close month on each invoiced job card to file and lock the month's Tracking Sheet, then send the monthly Bookkeeper package (/bookkeeper) to Sara and the owners.",
      ]],
      ["Monthly Compliance & Pipeline Sweep", [
        "Open /vendors, filter to COI expired (and expiring within 30 days), and click Request COIs to email reminders.",
        "Open /leads, follow up on any amber or red quiet leads, and archive dead inquiries.",
        "Confirm with Sara (Bookkeeper) that QuickBooks Online bank and credit card accounts are reconciled, payroll tax allocations (SOP-4302) are complete, and monthly P&L / Balance Sheet reports are filed.",
      ]],
    ]),
  seed("sop-4303", "SOP-4303 — Tracking Down Missing Credit Card Charges", "Bookkeeping & Close", "Admin, Office", "/vendors", "Office",
    "Use this checklist whenever a charge appears on a Capital One or bank statement without a receipt or job name.",
    [
      ["Check Existing Bills, Mail & Vendor Portals", [
        "Open Vendors > Bill Search (and QuickBooks Online) and search the exact dollar amount to see if the purchase was logged under a different date, parent vendor name, or payment method.",
        "Search @ascentbuildingco.com Gmail inboxes (office@, keillor@, ty@, casey@) for the exact dollar amount or order confirmation.",
        "Check Bills > Inbox > Stuck to make sure an emailed receipt didn't stall before reaching JobTread.",
        "If the charge is from an online vendor with order history (Amazon Business, Home Depot Pro, Lowe's, Build.com, Grainger), sign into the vendor portal and download the invoice PDF matching the date and amount.",
      ]],
      ["Cross-Check Crew Time & Ask the Cardholder", [
        "Open /labor (or /employee-time) for the exact date of the charge and check crew time-entry notes. If someone logged a pickup run or hardware trip for a specific job that day, match the receipt to that job.",
        ["Identify which employee's Capital One card number made the charge and message them (or ask in the likely job's Google Chat space) with the vendor name, date, and dollar amount.",
          "Never stall month-end bank reconciliation waiting on one mystery receipt. If a charge is still unsolved at statement close, have the bookkeeper park it in QuickBooks Suspense / Ask My Accountant temporarily and re-classify it as soon as the receipt is confirmed."],
      ]],
    ]),
  seed("sop-4305", "SOP-4305 — End-of-Job Financial Closeout", "Bookkeeping & Close", "Admin, Office, Lead", "/jobs-hub", "Office / Admin",
    "Begin financial closeout only after the Lead Carpenter / PM confirms the project has reached Substantial Completion and the final punch list is signed off.",
    [
      ["Final Cost, Change Order & Deposit Sweep", [
        "Confirm with the Lead Carpenter and Bills > Inbox that every subcontractor invoice, material bill, return credit, and crew time entry for the job is logged and coded.",
        "Open /change-orders for the job and verify all Change Orders are approved and accounted for.",
        "Check the job's Deposit card on the Tracking Sheet so any remaining client deposit balance is drawn down completely on the final invoice.",
      ]],
      ["Final Invoice, Lien Waivers & Client Handover", [
        "Generate the final invoice in Invoicing, run Checks until zero issues remain, and send the final invoice and Client Budget summary to the homeowner.",
        "Open the job's Closeout tab in /jobs-hub and enter the Warranty Start Date so automated warranty walk-through reminders begin tracking.",
        "Open /lien-waivers and verify all conditional and final unconditional lien waivers are collected and filed.",
        "Finalize and publish the homeowner's House Manual (/house-manual), then send the completion email with the Warranty Certificate, House Manual link, and testimonial request.",
      ]],
      ["Archiving & Post-Close Warranty Costs", [
        ["Once the final client payment clears and every checklist item on the job's Closeout tab is complete, mark the job Closed in JobTread and inactive in QuickBooks Online.",
          "Never code billable expenses to a job after final closeout. Any warranty repairs or callbacks after the Warranty Start Date must be coded to Warranty (88 90 00) so Ascent tracks the true warranty cost without billing the client."],
      ]],
    ]),
  seed("sop-4302", "SOP-4302 — Monthly QBO Payroll Tax Allocation (COGS vs. Overhead)", "Bookkeeping & Close", "Admin, Office", "/bookkeeper", "Bookkeeper / Admin",
    "Completed monthly in QuickBooks Online by the bookkeeper after all pay runs and client invoices for the month are posted.",
    [
      ["Reclassify Direct vs. Overhead Payroll Taxes", [
        "Run the monthly Profit & Loss by Job / Customer alongside the Company Profit & Loss in QuickBooks Online.",
        "Verify that employer payroll taxes, WA L&I, and labor burden tied to billable field crew and project management hours are allocated to Cost of Goods Sold (Direct Labor Taxes / Burden).",
        "Verify that employer payroll taxes tied to Office/Admin salaries and unbilled officer time are allocated to Overhead Payroll Taxes, leaving only genuinely unbillable field/shop indirect taxes in indirect labor.",
        ["Check the Profit & Loss by Class / Unclassified view to ensure zero paycheck tax lines, company retirement matches, or L&I accruals are sitting unclassified before closing the monthly books.",
          "Do not modify historical closed months in QuickBooks Online without notifying Admin. Changing prior-month job costs will cause QBO and closed Tracking Sheets to disagree."],
      ]],
    ]),
  seed("sop-4304", "SOP-4304 — Semi-Monthly Payroll & Tax Deposit Verification", "Bookkeeping & Close", "Admin, Office", "/payroll", "Bookkeeper / Office",
    "Ascent closes time semi-monthly in /payroll and runs payroll in QuickBooks Online. Federal tax deposits must settle on schedule (no later than the Wednesday / IRS deposit window following payday).",
    [
      ["Close Pay Period & Export Time", [
        "Open /time-sync and /labor to verify zero unposted, open, or mismatched time entries exist in the pay period.",
        "Check /time-off to confirm all approved PTO and sick leave requests for the period posted cleanly to JobTread.",
        "Open /payroll, close the half-month pay period, and send the drafted time-entries package to the owners and bookkeeper.",
      ]],
      ["Verify Federal Payroll Tax Deposits", [
        "After payroll runs in QuickBooks Online (or via EFTPS if submitted manually), confirm the Form 941 federal deposit (Federal Withholding, employee + employer Social Security, and employee + employer Medicare) is scheduled for the proper quarter and settlement date.",
        "Confirm Form 940 (Federal Unemployment / FUTA) liability accrual or deposit is recorded accurately in QuickBooks Online.",
        ["Save the digital payment/EFT confirmation PDF in the company's Payroll Tax Drive folder (no paper binders).",
          "Washington has no state personal income tax withholding. State payroll obligations (WA L&I, Paid Family & Medical Leave, WA Cares, and WA Unemployment) are reconciled and filed quarterly under SOP-4320."],
      ]],
    ]),
  seed("sop-4320", "SOP-4320 — Quarterly WA State Taxes & L&I Filing", "Bookkeeping & Close", "Admin, Office", "/labor", "Bookkeeper / Admin",
    "Washington quarterly payroll and excise filings are due by the last day of the month following quarter-end (April 30, July 31, October 31, and January 31). Unlike wage-based states, WA L&I Workers' Comp is calculated strictly on actual hours worked per risk class (excluding PTO, sick, and holiday pay).",
    [
      ["Washington L&I Quarterly Report (My L&I)", [
        ["Pull the previous quarter's worked hours by employee from QuickBooks Payroll and cross-check against /labor totals (confirming paid time off / holiday hours are excluded and exempt owners/officers are excluded).",
          "Double-check that PTO and holiday hours are never included in WA L&I reported hours. L&I audits and bills strictly on physical hours worked."],
        "Group worked hours by each employee's assigned WA L&I risk classification (e.g., Residential Construction / Carpentry vs. Office / Clerical).",
        "Sign into My L&I (lni.wa.gov), open the quarterly report, and enter total worked hours for each risk class.",
        "Review the calculated premium (including Ascent's current Experience Modification Factor), submit payment, record the liability payment in QuickBooks Online, and save the confirmation PDF to Drive.",
        "Annual January check: each January when L&I issues the new annual Rate Notice, update the hourly L&I rates in QuickBooks Payroll and review Labor Burden (SOP-4306).",
      ]],
      ["WA Employment Security (ESD) & Dept. of Revenue (DOR)", [
        "Confirm quarterly WA ESD filings and payments are submitted for State Unemployment (SUTA), WA Paid Family & Medical Leave (PFML), and WA Cares Fund.",
        "Reconcile collected WA Retail Sales Tax (8.35% San Juan County / destination-based project rates) and Retailing B&O Tax against QuickBooks Online revenue, file at dor.wa.gov, and save confirmation PDFs to Drive.",
      ]],
    ]),
  seed("sop-4306-4325", "SOP-4306 & 4325 — Labor Burden Review & Year-End Tax Prep", "Bookkeeping & Close", "Admin, Office", "/labor", "Admin / Bookkeeper",
    "Combines our quarterly/annual labor cost-rate check with our December–January year-end W-2 and 1099-NEC checklist.",
    [
      ["Quarterly & Annual Labor Burden Rate Check", [
        "After each quarter closes in QuickBooks Online, compare actual employer labor burden (payroll taxes, WA L&I, general liability allocation, benefits/retirement match, and unbilled indirect time) against the loaded hourly cost rates in JobTread Pay Types and the app's Labor Rates Map (/labor).",
        "Annually in January, incorporate updated WA L&I risk-class hourly rates and audited General Liability insurance rates into each role's loaded hourly cost rate.",
        ["When cost rates change, update JobTread Pay Types and the /labor Labor Rates Map at the start of a new billing period.",
          "JobTread copies an employee's hourly cost rate onto each time entry the moment it is created. Changing a pay-type rate mid-month will not update earlier days automatically. Use /labor rate checks and re-rating whenever a rate change applies retroactively."],
      ]],
      ["December Preparation for Year-End (W-2 & 1099-NEC)", [
        "By December 15, review /employees with the crew to verify every employee's current mailing address and filing details.",
        "Open /vendors and audit every subcontractor or unincorporated vendor paid $600 or more during the calendar year to confirm W-9: On file is marked and their EIN/SSN and tax classification (filtering out exempt corporations) are entered in QuickBooks Online.",
        "Request missing W-9s before releasing final December vendor payments.",
      ]],
      ["January Year-End Filings (Due January 31)", [
        "Issue employee W-2s and file federal W-3 (via QuickBooks Payroll / SSA Business Services Online).",
        "Issue 1099-NEC forms to all eligible subcontractors/vendors and file with the IRS by January 31.",
        "File annual federal Form 940 (FUTA) and complete Q4 Washington L&I, ESD, and DOR filings (SOP-4320).",
      ]],
    ]),
];
