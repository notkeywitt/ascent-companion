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
  /** Library shelf. Left out on an SOP saved before categories existed: it reads as "Operations". */
  category?: string;
  /** Who it applies to. Left out (or empty) means every role. */
  roles?: SopRole[];
  /** An app page this SOP is about, like "/vendors". Shown as a button that opens it. */
  relatedPage?: string;
  /** The formatted Google Doc copy in Drive ("0) Operations" → "SOPs"). Left out until the first sync. */
  googleDocId?: string;
  googleDocUrl?: string;
  /** The Doc's Drive "modified" time (ISO) at the last push or pull. A later time in Drive means it was edited there. */
  googleDocSyncedAt?: string;
}

export type SopRole = "admin" | "office" | "lead" | "field";
export const SOP_ROLES: SopRole[] = ["admin", "office", "lead", "field"];
export const SOP_ROLE_LABEL: Record<SopRole, string> = { admin: "Admin", office: "Office", lead: "Lead", field: "Field" };

export const SOP_CATEGORIES = [
  "Sales & Leads",
  "Pre-Construction",
  "Production — Admin",
  "Production — Crew",
  "Post-Production & Warranty",
  "Client Care",
  "HR & Safety",
  "Bookkeeping & Close",
  "Operations",
] as const;
export const DEFAULT_CATEGORY = "Operations";

/** App pages an SOP can point at, for the "Opens in the app" picker. */
export const SOP_PAGES: { path: string; label: string }[] = [
  { path: "/invoicing-summary", label: "Invoicing" },
  { path: "/jobs-hub", label: "Jobs" },
  { path: "/vendors", label: "Vendors" },
  { path: "/employees", label: "Employees" },
  { path: "/labor", label: "Labor" },
  { path: "/tools", label: "Tools" },
  { path: "/leads", label: "Leads" },
  { path: "/email", label: "Email" },
  { path: "/onboarding", label: "Onboarding" },
];

const DAY = 864e5;
/** True when the SOP has a review date older than a year, or none at all. */
export const isStale = (s: Sop, now = Date.now()): boolean => {
  const t = Date.parse(s.reviewed);
  return Number.isNaN(t) || now - t > 365 * DAY;
};

/** An older section kept its steps as one block of text. One step per line; drop a typed "1." / "2)" / "-" lead. */
const fromText = (t: string): string[] => t.split("\n").map((l) => l.replace(/^\s*(?:(?:\d+[.)]|[-*•])\s*)+/, "").trim()).filter(Boolean);

/** The optional library fields. Only the ones that are set are kept, so an older SOP saves exactly as before. */
function cleanTags(
  x: Record<string, unknown>,
  s: (v: unknown, max: number) => string,
): Pick<Sop, "category" | "roles" | "relatedPage" | "googleDocId" | "googleDocUrl" | "googleDocSyncedAt"> {
  const category = s(x?.category, 60);
  const roles = Array.isArray(x?.roles) ? SOP_ROLES.filter((r) => (x.roles as unknown[]).includes(r)) : [];
  const page = s(x?.relatedPage, 120);
  const docId = s(x?.googleDocId, 120);
  const docUrl = s(x?.googleDocUrl, 300);
  const syncedAt = s(x?.googleDocSyncedAt, 40);
  return {
    ...(category ? { category } : {}),
    ...(roles.length ? { roles } : {}),
    ...(/^\/(?!\/)[\w\-/?=&#.]*$/.test(page) ? { relatedPage: page } : {}),
    // Kept only when it looks like a real Google Doc link, so a bad value can never become a button.
    ...(/^[\w-]{10,120}$/.test(docId) ? { googleDocId: docId } : {}),
    ...(docUrl.startsWith("https://docs.google.com/") ? { googleDocUrl: docUrl } : {}),
    ...(syncedAt && !Number.isNaN(Date.parse(syncedAt)) ? { googleDocSyncedAt: syncedAt } : {}),
  };
}

/** Clean a saved list from the browser. Returns null when it is not a list. */
export function cleanSops(input: unknown): Sop[] | null {
  if (!Array.isArray(input) || input.length > 300) return null;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  // A step saved as plain text (the first numbered-steps version) has no warning.
  const cleanStep = (v: unknown): SopStep =>
    typeof v === "string"
      ? { text: s(v, 2000), warning: "" }
      : { text: s((v as SopStep)?.text, 2000), warning: s((v as SopStep)?.warning, 500) };
  return input.map((x: Record<string, unknown>, i): Sop => ({
    id: s(x?.id, 40) || `s-${i}`,
    title: s(x?.title, 120) || "Untitled",
    body: s(x?.body, 20000),
    before: s(x?.before, 2000),
    owner: s(x?.owner, 120),
    reviewed: /^\d{4}-\d{2}-\d{2}$/.test(s(x?.reviewed, 10)) ? s(x?.reviewed, 10) : "",
    ...cleanTags(x, s),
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

/** Splits a leading "SOP-4301" (or "SOP-4301 & 4302") number off a title, so a list can show the plain name. */
export function splitSopTitle(title: string): { code: string; name: string } {
  const m = title.match(/^\s*(SOP[-\s]?\d+(?:\s*(?:&|and|,|\/)\s*(?:SOP[-\s]?)?\d+)*)\s*[—–:-]+\s*(\S[\s\S]*)$/i);
  return m ? { code: m[1].replace(/\s+/g, " ").trim().toUpperCase(), name: m[2].trim() } : { code: "", name: title.trim() };
}

/** Total steps across every section. */
export const sopStepCount = (s: Pick<Sop, "sections">): number => s.sections.reduce((n, x) => n + x.steps.length, 0);

/** An SOP that was added but never filled in: the old "New SOP" placeholder. Never worth keeping. */
export const isBlankSop = (s: Sop): boolean =>
  /^(new sop|untitled)?$/i.test(s.title.trim()) && !s.body && !s.before && !s.owner && s.sections.every((x) => x.steps.every((st) => !st.text && !st.warning));

/** The shelf an SOP sits on. */
export const sopCategory = (s: Pick<Sop, "category">): string => s.category || DEFAULT_CATEGORY;
/** Roles an SOP is tagged for; empty means everyone. */
export const sopRoles = (s: Pick<Sop, "roles">): SopRole[] => s.roles ?? [];
/** True when the SOP applies to this role (an SOP with no tags applies to all). */
export const appliesTo = (s: Pick<Sop, "roles">, role: SopRole | "all"): boolean =>
  role === "all" || sopRoles(s).length === 0 || sopRoles(s).includes(role);

/** Everything searchable in an SOP, lower-cased: title, intro, before-you-start, section titles, steps and warnings. */
export const sopText = (s: Sop): string =>
  [s.title, s.body, s.before, s.owner, ...s.sections.flatMap((x) => [x.title, ...x.steps.flatMap((st) => [st.text, st.warning])])]
    .join("\n")
    .toLowerCase();

/** The list grouped by category: the standard shelves first in their usual order, then any other. Empty shelves are left out. */
export function groupSops(list: Sop[]): { category: string; sops: Sop[] }[] {
  const by = new Map<string, Sop[]>();
  for (const s of sortSops(list)) by.set(sopCategory(s), [...(by.get(sopCategory(s)) ?? []), s]);
  const known: string[] = [...SOP_CATEGORIES];
  const order = [...known.filter((c) => by.has(c)), ...[...by.keys()].filter((c) => !known.includes(c)).sort()];
  return order.map((category) => ({ category, sops: by.get(category)! }));
}

/** Old names that still show up in pasted SOPs, and what we call them now. */
const LEGACY_TERMS: [RegExp, string][] = [
  [/\bSmart\s*Contractor\b/gi, "JobTread"],
  [/\bTSheets\b/gi, "Time Clock / Labor"],
  [/\bCCB\b/g, "WA Contractor Registration"],
];
export const modernizeTerms = (t: string): string => LEGACY_TERMS.reduce((acc, [re, to]) => acc.replace(re, to), t);

/** Paste from a web page or Basecamp may be HTML: turn it into plain lines. */
export function htmlToText(raw: string): string {
  if (!/<\/?[a-z][\s\S]*>/i.test(raw)) return raw;
  return raw
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|li|tr|ul|ol)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n");
}

export type SopDraft = Omit<Sop, "id">;

/** What the Drive sync needs from one SOP: plain text only, with the shelf and role names spelled out. */
export function sopDocPayload(s: Sop) {
  return {
    title: s.title,
    body: s.body,
    before: s.before,
    owner: s.owner,
    reviewed: s.reviewed,
    category: sopCategory(s),
    roles: sopRoles(s).map((r) => SOP_ROLE_LABEL[r]),
    relatedPage: s.relatedPage ?? "",
    relatedPageLabel: SOP_PAGES.find((x) => x.path === s.relatedPage)?.label ?? "",
    sections: s.sections.map((sec) => ({ title: sec.title, steps: sec.steps.map((st) => ({ text: st.text, warning: st.warning })) })),
  };
}

/**
 * A plain read of pasted text, no AI: the first line is the title; a short line
 * ending in ":" (or in capitals) starts a section; every other line is a step,
 * and a line starting "Warning" / "Note" / "Careful" becomes the warning on the next step.
 */
export function parsePastedSop(raw: string): SopDraft {
  const lines = modernizeTerms(htmlToText(raw))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const title = (lines.shift() ?? "").replace(/^#+\s*/, "").slice(0, 120) || "Imported SOP";
  const sections: SopSection[] = [];
  let warning = "";
  for (const line of lines) {
    const head = line.replace(/^#+\s*/, "");
    const isHead = (/^#+\s/.test(line) || /:$/.test(line) || (head === head.toUpperCase() && /[A-Z]{3}/.test(head))) && head.length <= 80;
    if (isHead) {
      sections.push({ id: `x-${sections.length}`, title: head.replace(/:$/, ""), steps: [] });
      continue;
    }
    const warn = /^(warning|watch out|careful|note|important)\s*[:\-–]\s*(.+)$/i.exec(fromText(line)[0] ?? "");
    if (warn) {
      warning = warn[2];
      continue;
    }
    if (!sections.length) sections.push({ id: "x-0", title: "Steps", steps: [] });
    const [text] = fromText(line);
    if (text) sections[sections.length - 1].steps.push({ text, warning });
    warning = "";
  }
  return { title, body: "", before: "", owner: "", reviewed: "", sections: sections.filter((x) => x.steps.length) };
}

/** Turn what Claude sent back into a draft the editor can show: cleaned, with old names updated. */
export function draftFromAi(raw: unknown): SopDraft | null {
  const [clean] = cleanSops([raw]) ?? [];
  if (!clean) return null;
  const fix = (t: string) => modernizeTerms(t);
  const { id: _id, ...rest } = clean;
  return {
    ...rest,
    title: fix(rest.title),
    body: fix(rest.body),
    before: fix(rest.before),
    reviewed: "",
    sections: rest.sections.map((x) => ({ ...x, title: fix(x.title), steps: x.steps.map((st) => ({ text: fix(st.text), warning: fix(st.warning) })) })),
  };
}
/** Merge starter SOPs into a saved list. Matches by id, then by title; a match is left exactly as saved so edits survive. */
export function mergeSops(saved: Sop[], seeds: Sop[]): Sop[] {
  const has = (s: Sop) => saved.some((x) => x.id === s.id || x.title.toLowerCase() === s.title.toLowerCase());
  return [...saved, ...seeds.filter((s) => !has(s))];
}

type SeedStep = string | [text: string, warning: string];
/** A starter SOP, with its shelf, roles and app page in the real library fields. */
const seed = (
  id: string,
  title: string,
  category: string,
  roles: SopRole[],
  page: string,
  owner: string,
  before: string,
  sections: [string, SeedStep[]][],
): Sop => ({
  id,
  title,
  body: "",
  before,
  owner,
  reviewed: "2026-12-16",
  category,
  roles,
  relatedPage: page,
  sections: sections.map(([t, steps], i) => ({
    id: `${id}-${i + 1}`,
    title: t,
    steps: steps.map((st) => (typeof st === "string" ? { text: st, warning: "" } : { text: st[0], warning: st[1] })),
  })),
});

/** Washington-adapted starter SOPs. Added once, by id, to the saved list (see /api/sops). */
export const SEED_SOPS: Sop[] = [
  seed("sop-4501", "SOP-4501 — How We Write & Maintain SOPs", "Operations", ["admin", "office"], "/sops", "Office / Admin",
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
  seed("sop-4301", "SOP-4301 — Monthly Billing & Admin Close Checklist", "Bookkeeping & Close", ["admin", "office"], "/invoicing-summary", "Office / Admin",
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
  seed("sop-4303", "SOP-4303 — Tracking Down Missing Credit Card Charges", "Bookkeeping & Close", ["admin", "office"], "/vendors", "Office",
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
  seed("sop-4305", "SOP-4305 — End-of-Job Financial Closeout", "Bookkeeping & Close", ["admin", "office", "lead"], "/jobs-hub", "Office / Admin",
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
  seed("sop-4302", "SOP-4302 — Monthly QBO Payroll Tax Allocation (COGS vs. Overhead)", "Bookkeeping & Close", ["admin", "office"], "/bookkeeper", "Bookkeeper / Admin",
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
  seed("sop-4304", "SOP-4304 — Semi-Monthly Payroll & Tax Deposit Verification", "Bookkeeping & Close", ["admin", "office"], "/payroll", "Bookkeeper / Office",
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
  seed("sop-4320", "SOP-4320 — Quarterly WA State Taxes & L&I Filing", "Bookkeeping & Close", ["admin", "office"], "/labor", "Bookkeeper / Admin",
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
  seed("sop-4306-4325", "SOP-4306 & 4325 — Labor Burden Review & Year-End Tax Prep", "Bookkeeping & Close", ["admin", "office"], "/labor", "Admin / Bookkeeper",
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
