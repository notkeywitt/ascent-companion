/**
 * THE ONE LIST OF PAGES — every page, grouped into WORKSPACES named for a job
 * the office repeats (NAVIGATION_PLAN.md). Pure data, so the header menu, the
 * bottom bar, the header search and the tests all read the same thing.
 *
 * A workspace is navigation laid OVER existing pages. Every tab keeps its route
 * and its view id, so saved links, per-user grants and page copy keep working.
 * A tab is shown only to someone who holds its view; a workspace with no tab a
 * person can open is not shown to them at all.
 *
 * A new page must be a tab here, or be named in OUTSIDE_WORKSPACES with the
 * reason — src/lib/workspaces.test.ts fails otherwise. That test replaces the
 * old rule "a new view must appear in AREAS or it becomes dead".
 *
 * Labels: `label`/`desc` are the defaults. The screen reads the copy registry
 * first (`home.dest.<view>.label` / `.desc`, src/lib/copy.ts), so the office
 * can reword a page in Admin → Page Text.
 */
import type { Role } from "@/lib/views";

export interface WorkspaceTab {
  /** The views.ts gate id. */
  view: string;
  href: string;
  label: string;
  desc: string;
}

export interface Workspace {
  id: string;
  title: string;
  desc: string;
  tabs: WorkspaceTab[];
}

const tab = (view: string, href: string, label: string, desc: string): WorkspaceTab => ({
  view,
  href,
  label,
  desc,
});

export const WORKSPACES: Workspace[] = [
  {
    id: "close",
    title: "Invoicing",
    desc: "Every job billed this month — paid or open, emailed or opened.",
    // Invoicing is the old Invoice Status page; the hub is retired (owner, 2026-12-14) and /invoicing redirects here.
    // Its own entry since 2026-12-15; the other three pages moved to Job Costing.
    tabs: [
      tab("invoicing-summary", "/invoicing-summary", "Invoicing", "Every job billed this month — paid or open, emailed or opened, and the invoicing email"),
      tab("bookkeeper", "/bookkeeper", "Bookkeeper", "The month's package for the bookkeeper: every link, plus the month's bills and labor"),
    ],
  },
  {
    id: "costing",
    title: "Job Costing",
    desc: "Code the month's bills, check them, and print each client's budget.",
    tabs: [
      tab("recode", "/trackingsheet", "Tracking Sheets", "Code a month's bills against live budget headroom"),
      // Checks holds Bill Corrections and Taxable Flags as sections since
      // 2026-10-18 (CONSOLIDATION_PLAN.md stage 2); their routes redirect.
      tab("invoice-review", "/invoice-review", "Checks", "Findings, flagged bills and non-taxable lines for the month"),
      tab("client-budget", "/client-budget", "Client Budget", "The printable budget report sent with each invoice"),
    ],
  },
  {
    // Its own menu row at the owner's ask (2026-10-16), out of People.
    id: "employees",
    title: "Employees",
    desc: "The roster — details, JobTread jobs and pay types.",
    tabs: [
      tab("employees", "/employees", "Employees", "The Project Database roster"),
      tab("new-hires", "/onboarding/office", "New Hires", "Invite a new hire, collect their signed forms"),
      tab("labor-rates", "/labor-rates", "Pay Rates", "Per-project pay rates & who has them"),
      tab("safety-meeting", "/safety-meeting", "Safety Meeting", "Pass the iPad and collect sign-ins"),
      tab("incident-report", "/incident-report", "Incident Report", "Report an injury or a near miss"),
      tab("injury-log", "/injury-log", "Injury Log", "Every incident report for the year, and the yearly injury log and summary to print"),
      tab("safety-cards", "/safety-cards", "First Aid Cards", "Each person's first aid and CPR cards, and when they expire"),
    ],
  },
  {
    id: "clients",
    // "Jobs" since 2026-10-18 (owner, decision 5), so the bar and the rail say
    // the same thing. The workspace id stays "clients".
    title: "Jobs",
    desc: "Jobs, leads and customers, and what is owed.",
    // RFIs left every menu 2026-09-29: nobody logs them (owner decision 4).
    // A job's own pages (Cost, Budget Import, Specs, Unbilled) left the menu
    // 2026-10-18: they open from the job's tab row (JobTabs) and JOB_PAGES
    // keeps them in the header search.
    tabs: [
      tab("jobs-hub", "/jobs-hub", "Jobs", "Every job on one screen — money this month, schedule, leads and the island map"),
      tab("job-board", "/job-board", "Job Board", "Active jobs, PreCon jobs and leads — the schedule now and the newest to-dos"),
      tab("schedule", "/schedule", "Schedule", "Every open task on every job as a Gantt chart"),
      tab("heat-map", "/heat-map", "Island Heat Map", "Lopez Island, warmer where more time was logged or money spent lately"),
      // Customers = Leads + Directory's list, as sections (stage 4).
      tab("leads", "/leads", "Customers", "Leads to follow up, and every customer and job"),
      tab("punch-list", "/punch-list", "Punch List", "The final inspection checklist for a job"),
      tab("change-orders", "/change-orders", "Change Orders", "Every change order, and a new one"),
      tab("ar-aging", "/ar-aging", "Receivables", "Unpaid client invoices, oldest first"),
      tab("deposit-tracker", "/deposit-tracker", "Deposit Checks", "Photograph the checks, mark their invoices paid, email Sara and Casey"),
    ],
  },
  {
    // Its own menu row at the owner's ask (2026-10-16), out of My Work.
    id: "time",
    title: "Time",
    desc: "Log and review your hours.",
    tabs: [
      tab("employee-time", "/employee-time", "Time", "Log and review your hours"),
      // Payroll: time off, sync gaps and labor import as sections (stage 5).
      tab("time-sync", "/payroll", "Payroll", "Time off to approve, time JobTread doesn't have right, and the month's labor"),
      tab("labor", "/labor", "Labor", "Review each job's time by employee, cost code and pay rate"),
    ],
  },
  {
    id: "incoming",
    // "Bills" since 2026-10-26 (owner), and it opens on the Bills list.
    title: "Bills",
    desc: "Bills to code, and bills arriving from the inbox, the mail and the monthly statements.",
    tabs: [
      // Bills leads (owner, 2026-12-11): the rail and the menu row open the Bills list.
      // Inbox, Add bill and the statement pages are tabs on the Bills tab row (BILLS_TABS).
      tab("bills", "/bills", "Bills", "Draft bills to code, with the open bill beside the list"),
      tab("bills-hub", "/bills-hub", "Bills Hub", "What is waiting, unpaid bills, and every bill page"),
    ],
  },
  {
    id: "search",
    title: "Search",
    desc: "Find a bill, a line item or a vendor, in JobTread or before it.",
    tabs: [
      tab("bill-search", "/bill-search", "Bill Search", "Find any bill or line item — “2x4”, a vendor, an invoice #"),
      tab("vendors", "/vendors", "Vendors", "Search a vendor's bills — job, date, amount"),
      tab("expenditure-history", "/expenditure-history", "Bill Archive", "The sheet's archive, including the years before JobTread"),
    ],
  },
  {
    id: "office",
    title: "Office",
    desc: "The Office job, its warnings and notices, and the script jobs.",
    tabs: [
      tab("office", "/office", "Office Dashboard", "The Office job's to-dos and files"),
      tab("renewals", "/renewals", "Renewals", "Bond, insurance, permits and licences — due dates with a warning"),
      tab("roadmap", "/roadmap", "Roadmap", "Features the old Drive and sheets did that the app does not yet — rank them"),
      tab("weekly-summary", "/weekly-summary", "Weekly Summary", "The week's email to Casey and Ty, and every earlier week"),
      tab("sops", "/sops", "SOPs", "The company's standard operating procedures"),
      tab("handbook", "/handbook", "Employee Handbook", "The employee handbook, from Google Docs"),
    ],
  },
  {
    id: "mywork",
    title: "My Work",
    desc: "Your miles, tools, the tool schedule, shop supplies, requisitions and time off.",
    tabs: [
      tab("mileage", "/mileage-tracker", "Miles", "Track your mileage"),
      tab("tools", "/tools", "Tools", "The tool tracker"),
      tab("tool-schedule", "/tool-schedule", "Tool Schedule", "Which tools each job needs, and when — conflicts and missing tools"),
      tab("supplies", "/supplies", "Shop Supplies", "What's on the shop shelf, and what's running low"),
      tab("requisitions", "/requisitions", "Requisitions", "Request materials & supplies"),
      tab("time-off", "/time-off", "Time Off", "Request time off & see your balance"),
    ],
  },
  {
    id: "requests",
    title: "Feature Requests",
    desc: "Ask for fixes and new features.",
    tabs: [
      tab("requests", "/requests", "Feature Requests", "Ask for fixes and new features"),
    ],
  },
  {
    id: "admin",
    title: "Admin",
    desc: "Access, the app's wording and look, the audit trails, and the data art.",
    tabs: [
      // The Admin hub (owner, 2026-11-27): /admin is its directory of every
      // admin tool (2026-12-14; Access moved to /admin/access), and each page
      // draws "‹ Admin" back to it. The menu lists only MENU_ROWS.
      tab("admin", "/admin", "Admin Hub", "Every admin tool in one list: access, AI, audit trails, look"),
      // Its own menu row so the phone menu can link it (owner, 2026-11-21, kept 2026-11-27).
      tab("skins", "/admin/skins", "Skins", "Set a person's skin on all their devices"),
      // Its own menu row so the owner reaches it from the phone (2026-12-13).
      tab("owner-todos", "/admin/owner-todos", "Owner To-Dos", "Your own to-do list: tick each step as you finish it"),
      tab("ascentbot", "/ascentbot", "AscentBot", "Who can ask the Chat bot, and what each role's answers may include"),
      // Pairs joined by a PageTabs row (stage 6): Look & Text opens Page Text
      // (Theme beside it), Audit opens System Logs (Financial Journal beside it).
      tab("page-copy", "/admin/copy", "Look & Text", "Reword the app's on-screen text, and tune the palette"),
      tab("logs", "/logs", "Audit", "The automation log and the financial journal — who changed what"),
      tab("ai-scripts", "/ai-scripts", "AI Scripts", "The Claude Code scripts the Macs run: live progress, Run now, Stop, model and instructions"),
      tab("historical-cost", "/historical-cost", "Historical Cost Import", "Backfill a job's pre-JobTread costs as one draft bill"),
      tab("art", "/art", "Art that Makes Itself", "Pictures the company's own data draws — the Cost Cloud first"),
    ],
  },
];

/**
 * Pages that are reachable but on no workspace, and why. The menu shows the
 * first two in its footer.
 */
export const EXTRA_LINKS: WorkspaceTab[] = [
  tab("chat", "/chat", "Assistant", "Ask about a job's bills or budget"),
  tab("lopezrocks", "/lopezrocks", "LopezRocks", "Lopez Island's community board"),
];
/** A job's own pages: on no menu (the job's tab row reaches them), but still
 *  found by the header search. */
export const JOB_PAGES: WorkspaceTab[] = [
  tab("jobs", "/jobs", "Job Cost", "A job's budget against what it has spent"),
  tab("budget-import", "/budget-import", "Budget Import", "A tracking sheet's estimate as a JobTread budget"),
  tab("specs", "/specs", "Specifications", "An architect's spec selection list, with its product links"),
  tab("house-manual", "/house-manual", "House Manual", "A homeowner's manual to paste into Squarespace"),
  tab("unbilled", "/unbilled", "Unbilled", "A job's bills and time not yet invoiced"),
];
/** The Bills dashboard's other tabs: on no menu (its tab row reaches them),
 *  but still found by the header search, so a lead (Sunset, no Bills) has a way in. */
export const BILLS_TABS: WorkspaceTab[] = [
  // One inbox since 2026-10-18: To log, Stuck (was Not in JobTread) and Check
  // mail (was Mail Check) are its sections; /needs-project and /vendor-mail redirect.
  tab("email", "/email", "Inbox", "Invoice emails to log, stuck bills, and the vendor mail check"),
  tab("accounts-payable", "/accounts-payable", "Accounts Payable", "The month's bills, paid or not (no Sunset, no Expenses)"),
  tab("lien-waivers", "/lien-waivers", "Lien Waivers", "Conditional and unconditional waivers on each sub's bills"),
  tab("payments", "/payments", "Sunset Statements", "Pay a statement & reconcile its invoices"),
  tab("lswdd", "/lswdd", "LSWDD Statement", "Split the dump's monthly statement across jobs"),
  tab("amazon-import", "/amazon-import", "Amazon Import", "Monthly Amazon report → batch of bills"),
  tab("bill-clone", "/bill-clone", "Bill Clones", "Re-file a vendor's month of Expenses as Bills"),
  tab("bill-deletions", "/bill-deletions", "Deletions", "Bills marked for deletion, and the bills deleted"),
];
export const OUTSIDE_WORKSPACES: Record<string, string> = {
  "bill-manage": "/add-bill: the header's Add bill button and the Bills dashboard tab; the rest is write routes",
  email: "Tab on the Bills page and available in search",
  "accounts-payable": "Tab on the Bills page and available in search",
  "lien-waivers": "Tab on the Bills page and available in search",
  payments: "Tab on the Bills page and available in search",
  lswdd: "Tab on the Bills page and available in search",
  "amazon-import": "Tab on the Bills page and available in search",
  "bill-clone": "Tab on the Bills page and available in search",
  "bill-deletions": "Tab on the Bills page and available in search",
  invoicing: "Retired hub (2026-12-14): /invoicing redirects to Invoicing (/invoicing-summary)",
  attention: "a section of the Office Dashboard (/office); /attention redirects",
  notices: "a section of the Office Dashboard (/office); /notices redirects",
  help: "Opens from in-page links or search (hidden from the main menu)",
  changelog: "What's New tab inside Help",
  "theme-editor": "Theme tab inside Look & Text, and Appearance",
  journal: "Financial Journal tab inside Audit, or from a bill's History link",
  "ai-cost": "AI Cost tab inside Audit",
  actions: "retired 2026-10-18; its buttons are on Inbox (email scans) and Tracking Sheets' Company tools (syncs); /actions redirects",
  onboarding: "Opened by new hires from their invite link (or automatically when they sign in)",
  "time-off-admin": "a section of Payroll (/payroll?section=timeoff); /time-off/office redirects",
  "labor-import": "a section of Payroll (/payroll?section=labor); /labor-import redirects",
  clients: "Opened from the Customers page or a job's Record tab",
  jobs: "Tab inside any Job page and available in search",
  "budget-import": "Tab inside any Job page and available in search",
  specs: "Tab inside any Job page and available in search",
  "house-manual": "Tab inside any Job page and available in search",
  unbilled: "Tab inside any Job page and available in search",
  chat: "Link at the bottom of the main menu",
  lopezrocks: "Link at the bottom of the main menu and on the Home page",
  rfis: "retired 2026-10-18 (owner); the page is deleted and /rfis redirects home. The view still gates /api/rfis and its stored rows",
  "labor-review": "folded into the Tracking Sheets job workbench's labor panel 2026-10-18; /labor-review redirects; the view still gates /api/labor-review and /api/labor-report",
  "needs-project": "a section of Inbox (/email?section=stuck); /needs-project redirects",
  "vendor-mail": "Section inside Inbox",
  "tool-schedule-edit": "Opens from the Edit button on Tool Schedule",
  "tools-batch-analyze": "the Analyze button under Waiting for Claude on the Tools page",
  "tracking-sheet": "Sheet sync settings, a panel on the Jobs Hub and Tracking Sheets' Company tools; /tracking-sheet redirects to the hub",
  "bill-review": "a section of Checks (/invoice-review?section=flagged); /needs-review redirects",
  "taxable-lines": "a section of Checks (/invoice-review?section=taxable); /taxable-lines redirects",
};

/**
 * Pages that show no tab strip. The safety meeting is passed around the room
 * on an iPad; a row of other pages above the sign-in is a way to lose it.
 * Miles dropped its strip at the owner's ask (2026-10-30); the ☰ menu and the
 * bottom bar still reach Tools, Requisitions and Time Off.
 */
export const NO_STRIP = new Set(["safety-meeting", "mileage"]);

/** Workspaces that show no tab strip on any of their pages. Invoicing dropped
 * its strip at the owner's ask (2026-10-03); the ☰ menu still lists its pages. */
export const NO_STRIP_WORKSPACES = new Set(["close"]);

/** Workspaces the ☰ menu shows as ONE row, named for the workspace, opening its
 * first page — and the desktop sidebar shows with no second level. Invoicing went to a single row at the owner's ask (2026-10-13):
 * its pages are reached from Tracking Sheets and the header search. Employees and
 * Time have one page each, so a second level would only repeat it. Jobs went to
 * one row opening the Jobs page at the owner's ask (2026-11-02): Job Board,
 * Customers, Receivables and Deposit Checks are on the Jobs workspace's tab
 * strip and in the header search. */
export const MENU_SINGLE_WORKSPACES = new Set(["close", "costing", "clients"]);

/** Hubs whose own tab row reaches their other pages: the ☰ menu and the phone
 *  drawer list only these rows (views) of the workspace. Search and the rail
 *  still know every page. Admin is one hub (owner, 2026-11-27): its directory
 *  (/admin) lists the rest; Skins keeps its row at the owner's ask, and AI
 *  Scripts keeps its rail entry (OWN_ENTRY_UNDER). Each other hub's tab row:
 *  HUBS in src/components/HubTabs.tsx. */
export const MENU_ROWS: Record<string, string[]> = {
  admin: ["admin", "skins", "owner-todos"],
  // People hub (2026-11-28): New Hires and Pay Rates are on its tab row
  // (src/components/HubTabs.tsx). Safety Meeting keeps its row: the foreman's page.
  // Incident Report has its own row so the crew can reach it (2026-12-13).
  employees: ["employees", "safety-meeting", "incident-report"],
  // Find hub (2026-11-28): Vendors and Bill Archive are on its tab row.
  // Vendors keeps its own rail entry (DESK_TOP).
  search: ["bill-search"],
};

/** The tabs a workspace lists in the ☰ menu and the drawer. */
export function menuRows<T extends WorkspaceTab>(workspaceId: string, tabs: T[]): T[] {
  const keep = MENU_ROWS[workspaceId];
  return keep ? tabs.filter((t) => keep.includes(t.view)) : tabs;
}

/** Today — the home page. Not a workspace: it is the bar's first slot. */
export const TODAY: WorkspaceTab = tab("", "/", "Home", "What needs you today");

/** The tabs of a workspace this person can open. */
export function reachableTabs(ws: Workspace, can: (view: string) => boolean): WorkspaceTab[] {
  return ws.tabs.filter((t) => can(t.view));
}

const within = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

/** The workspace and tab a pathname belongs to, longest route first. */
export function locate(pathname: string): { workspace: Workspace; tab: WorkspaceTab } | null {
  let best: { workspace: Workspace; tab: WorkspaceTab } | null = null;
  for (const workspace of WORKSPACES) {
    for (const t of workspace.tabs) {
      if (within(pathname, t.href) && (!best || t.href.length > best.tab.href.length)) {
        best = { workspace, tab: t };
      }
    }
  }
  return best;
}

/* ------------------------------------------------------------------ bars */

/** One slot on the bottom bar: Today, a whole workspace, or a single page. */
export type BarSlot =
  | { kind: "today" }
  | { kind: "workspace"; id: string }
  | { kind: "tab"; view: string };

/**
 * Each role's bar (NAVIGATION_PLAN.md, "Bars by role"). Office carries Miles in
 * place of Clients (owner decision 2). A slot the person cannot open is skipped.
 */
export const BARS: Record<Role, BarSlot[]> = {
  // Home took Time Off's slot (owner, 2026-11-15). Time Off stays in the menu.
  // Jobs is the fifth slot (owner, 2026-11-21): the Jobs page with no dollars.
  field: [
    { kind: "today" },
    { kind: "tab", view: "employee-time" },
    { kind: "tab", view: "mileage" },
    { kind: "tab", view: "tools" },
    { kind: "tab", view: "jobs-hub" },
  ],
  lead: [
    { kind: "today" },
    { kind: "tab", view: "employee-time" },
    { kind: "tab", view: "mileage" },
    { kind: "tab", view: "tools" },
    { kind: "tab", view: "requisitions" },
  ],
  // Jobs took Incoming Bills' slot on 2026-10-03 (owner). Incoming Bills is
  // still in the ☰ menu and on the iPad rail. Time took My Work's slot, and
  // admin's Office slot went to Miles, on 2026-10-16 (owner): one bar for both.
  // Tools took Jobs' slot on 2026-10-29 (owner). Jobs is still in the ☰ menu
  // and on the iPad rail.
  // Jobs took Invoicing's slot on 2026-11-14 (owner). Invoicing is still in the
  // ☰ menu and on the iPad rail.
  office: [
    { kind: "today" },
    { kind: "tab", view: "jobs-hub" },
    { kind: "tab", view: "tools" },
    { kind: "tab", view: "mileage" },
    { kind: "tab", view: "employee-time" },
  ],
  admin: [
    { kind: "today" },
    { kind: "tab", view: "jobs-hub" },
    { kind: "tab", view: "tools" },
    { kind: "tab", view: "mileage" },
    { kind: "tab", view: "employee-time" },
  ],
  // One page (owner, 2026-12-15). No Today slot: Home is closed to the role.
  bookkeeper: [{ kind: "tab", view: "bookkeeper" }],
};

/** A resolved bar slot: where it goes, what it says, and which pages light it. */
export interface BarItem {
  key: string;
  label: string;
  href: string;
  /** The view that names its icon and its copy label ("" for Today). */
  view: string;
  /** Workspace id, when the slot is a workspace. */
  workspace?: string;
  /** Routes that mark the slot as the current one. */
  covers: string[];
  /** A single-page slot's whole workspace: it lights the slot when no slot
   *  covers the route exactly (office on /leads lights Jobs). */
  area?: string[];
  /** Rail only: the first item after the top group, drawn after a space. */
  gap?: boolean;
}

const TAB_BY_VIEW = new Map(WORKSPACES.flatMap((w) => w.tabs.map((t) => [t.view, t] as const)));

/** Where the device's pinned page is kept (a view id). Per device, like the old drawer's pins. */
export const BAR_PIN_KEY = "bar.pin";
/** Fired on `window` when the pin changes, so the bar updates without a reload. */
export const BAR_PIN_EVENT = "bar-pin";

/** Slots → items, skipping any this person cannot open. */
function resolveSlots(slots: BarSlot[], can: (view: string) => boolean): BarItem[] {
  const out: BarItem[] = [];
  for (const slot of slots) {
    if (slot.kind === "today") {
      out.push({ key: "today", label: TODAY.label, href: "/", view: "", covers: ["/"] });
    } else if (slot.kind === "tab") {
      const t = TAB_BY_VIEW.get(slot.view);
      if (t && can(t.view)) {
        const ws = WORKSPACES.find((w) => w.tabs.includes(t));
        const area = ws ? reachableTabs(ws, can).map((x) => x.href) : [];
        out.push({ key: t.view, label: t.label, href: t.href, view: t.view, covers: [t.href], area });
      }
    } else {
      const ws = WORKSPACES.find((w) => w.id === slot.id);
      const tabs = ws ? reachableTabs(ws, can) : [];
      if (ws && tabs.length) {
        out.push({
          key: ws.id,
          label: ws.title,
          href: tabs[0].href,
          view: tabs[0].view,
          workspace: ws.id,
          covers: tabs.map((t) => t.href),
        });
      }
    }
  }
  return out;
}

/** The pinned page as an item, or null when it is unknown, closed to them, or already a page slot. */
function pinItem(items: BarItem[], can: (view: string) => boolean, pin: string): BarItem | null {
  const t = pin ? TAB_BY_VIEW.get(pin) ?? EXTRA_LINKS.find((e) => e.view === pin) : undefined;
  if (!t || !can(t.view) || items.some((i) => i.view === t.view && !i.workspace)) return null;
  return { key: t.view, label: t.label, href: t.href, view: t.view, covers: [t.href] };
}

/**
 * The role's bar. `pin` is the page this person pinned from the menu: it takes
 * the LAST slot (or joins a bar with room), unless it is already on the bar or
 * they cannot open it.
 */
export function barFor(role: Role, can: (view: string) => boolean, pin = "", custom: string[] = []): BarItem[] {
  // The admin's saved bar for this role (Admin → Access → Bottom Bar). If none
  // of its slots can be opened, the shipped bar is used so the bar is never empty.
  const mine = resolveSlots(custom.map(slotForKey).filter((s): s is BarSlot => s !== null), can);
  const out = mine.length ? mine : resolveSlots(BARS[role] ?? BARS.field, can);
  const item = pinItem(out, can, pin);
  if (item) {
    if (out.length >= 5) out[out.length - 1] = item;
    else out.push(item);
  }
  return out;
}

/**
 * The top of the iPad rail and desktop sidebar, for the roles that run the
 * office — the owner's order (2026-10-16). Every other workspace follows after a
 * space. A role with no entry here keeps its bar as the top group.
 */
/** Pages and workspaces the desktop rail leaves out (owner, 2026-11-14). They stay in the ☰ menu, search and links. */
export const RAIL_OFF_VIEWS = new Set(["invoice-review", "invoicing-summary", "time-sync"]);
/** A page that gets its own rail entry right under its workspace's. */
const OWN_ENTRY_UNDER: Record<string, string> = { admin: "ai-scripts" };
const RAIL_OFF_WORKSPACES = new Set(["mywork"]);

// Reordered for the move to the page templates (owner, 2026-11-30): Home, Jobs,
// then the three that become hubs (Labor, Bills, Invoicing), then Customers,
// Vendors, Employees, Time; the rest as before.
const DESK_TOP: BarSlot[] = [
  { kind: "today" },
  { kind: "workspace", id: "clients" },
  { kind: "tab", view: "labor" },
  { kind: "workspace", id: "incoming" },
  { kind: "workspace", id: "close" },
  // Customers on the rail (owner, 2026-11-11): the tab strip is gone, so this is
  // the way in to the leads board and the customer list.
  { kind: "tab", view: "leads" },
  { kind: "tab", view: "vendors" },
  { kind: "workspace", id: "employees" },
  { kind: "workspace", id: "time" },
  // Tools on the rail too (owner, 2026-10-29), as on the phone bar.
  { kind: "tab", view: "tools" },
  // Roadmap on the office rail (owner, 2026-11-17). App Feedback already has
  // its own entry under Help.
  { kind: "tab", view: "roadmap" },
  // Change Orders on the office and admin rails (owner, 2026-11-23).
  { kind: "tab", view: "change-orders" },
];
export const RAIL_TOP: Partial<Record<Role, BarSlot[]>> = { admin: DESK_TOP, office: DESK_TOP };

/**
 * An admin's edit to one role's side menu (Admin → Access → Side Menu), stored
 * in the `role_menu` table. `add` puts items on the top group; `hide` takes
 * items off; `order` is the menu's keys in the order the admin set. All three
 * hold menu keys (`menuKey`). It changes what the sidebar
 * LISTS, never what the role can open: a hidden page still opens from the
 * header search or a link, and an added page the role cannot open is skipped.
 */
export interface RoleMenu {
  add: string[];
  hide: string[];
  /** Empty = the shipped order. An item it does not name keeps its own place. */
  order?: string[];
}
export const NO_MENU_CHANGE: RoleMenu = { add: [], hide: [], order: [] };

/** The Admin workspace never leaves the admin role's menu, so an edit here
 *  cannot strand the editor that would undo it. */
const ADMIN_MENU_KEY = "ws:admin";

/** A side-menu item's stored key: "today", "ws:<workspace id>" or "page:<view>".
 *  Prefixed because a workspace and a page can share an id ("employees"). */
export function menuKey(item: BarItem): string {
  if (item.key === "today") return "today";
  return item.workspace ? `ws:${item.workspace}` : `page:${item.view}`;
}

function slotForKey(key: string): BarSlot | null {
  if (key === "today") return { kind: "today" };
  if (key.startsWith("ws:")) {
    const id = key.slice(3);
    return WORKSPACES.some((w) => w.id === id) ? { kind: "workspace", id } : null;
  }
  if (key.startsWith("page:")) {
    const view = key.slice(5);
    return TAB_BY_VIEW.has(view) ? { kind: "tab", view } : null;
  }
  return null;
}

/** Every item an admin can put on a side menu, in menu order: Home, then each
 *  workspace followed by its own pages. A single-page workspace offers only
 *  the workspace. */
export const MENU_CHOICES: { key: string; label: string; view: string }[] = [
  { key: "today", label: TODAY.label, view: "" },
  ...WORKSPACES.flatMap((w) => [
    { key: `ws:${w.id}`, label: `${w.title} (all)`, view: w.tabs[0].view },
    ...(w.tabs.length > 1 ? w.tabs.map((t) => ({ key: `page:${t.view}`, label: t.label, view: t.view })) : []),
  ]),
];
const MENU_KEYS = new Set(MENU_CHOICES.map((c) => c.key));

/** Most slots a bottom bar holds. */
export const MAX_BAR_SLOTS = 5;

/** Keep only known keys for a bottom bar, once each, at most five. */
export function cleanBarKeys(v: unknown): string[] {
  return cleanMenuKeys(v).slice(0, MAX_BAR_SLOTS);
}

/** Keep only known menu keys, once each (drops stale or garbage input). */
export function cleanMenuKeys(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && MENU_KEYS.has(x)))] : [];
}

/**
 * The iPad rail and desktop sidebar: the top group (RAIL_TOP, else the bar),
 * the pinned page, the role's added items, then — after a space — every other
 * workspace this person can open. The role's hidden items are left out. The
 * rail has the height the bar lacks, so nothing is left for the menu.
 */
export function railFor(
  role: Role,
  can: (view: string) => boolean,
  pin = "",
  menu: RoleMenu = NO_MENU_CHANGE,
): BarItem[] {
  const hide = new Set(menu.hide);
  if (role === "admin") hide.delete(ADMIN_MENU_KEY);
  const shown = (i: BarItem) => !hide.has(menuKey(i));
  const top = RAIL_TOP[role];
  const out = top ? resolveSlots(top, can) : barFor(role, can, pin);
  const item = top ? pinItem(out, can, pin) : null;
  if (item && !out.some((i) => i.view === item.view)) out.push(item);
  const added = menu.add.map(slotForKey).filter((s): s is BarSlot => s !== null);
  for (const i of resolveSlots(added, can)) {
    if (!out.some((o) => menuKey(o) === menuKey(i))) out.push(i);
  }
  const rail = out.filter(shown);
  const topCount = rail.length;
  for (const ws of WORKSPACES) {
    const tabs = reachableTabs(ws, can);
    // Skip a workspace already on the rail, or one whose every page already is.
    if (!tabs.length || rail.some((i) => i.workspace === ws.id) || hide.has(`ws:${ws.id}`) || RAIL_OFF_WORKSPACES.has(ws.id)) continue;
    if (tabs.every((t) => rail.some((i) => i.view === t.view && !i.workspace))) continue;
    rail.push({ key: ws.id, label: ws.title, href: tabs[0].href, view: tabs[0].view, workspace: ws.id, covers: tabs.map((t) => t.href) });
    // Feature Requests as its own entry right under Help (owner, 2026-11-14),
    // AI Scripts right under Admin (owner, 2026-11-16): one tap from any page,
    // on the rail and in the phone drawer.
    const own = OWN_ENTRY_UNDER[ws.id];
    const req = own ? tabs.find((t) => t.view === own) : undefined;
    if (req && !hide.has(`page:${req.view}`) && !rail.some((i) => i.view === req.view && !i.workspace)) {
      rail.push({ key: req.view, label: req.label, href: req.href, view: req.view, covers: [req.href] });
    }
  }
  const ordered = applyOrder(rail, menu.order ?? []);
  if (ordered.length > topCount && topCount > 0) ordered[topCount] = { ...ordered[topCount], gap: true };
  return ordered;
}

/** The items `order` names, in that order, in the slots those items held. An
 *  item it does not name (one added since) stays where it was. */
function applyOrder(items: BarItem[], order: string[]): BarItem[] {
  if (!order.length) return items;
  const rank = new Map(order.map((k, i) => [k, i]));
  const named = items.filter((i) => rank.has(menuKey(i))).sort((a, b) => rank.get(menuKey(a))! - rank.get(menuKey(b))!);
  let next = 0;
  return items.map((i) => (rank.has(menuKey(i)) ? named[next++] : i));
}

/**
 * The slot that marks where the person is. A single-page slot beats a workspace
 * that also holds that page (office has Miles AND My Work), and Today is only
 * ever "/".
 */
export function activeBarKey(items: BarItem[], pathname: string): string {
  const hits = items.filter((i) =>
    i.key === "today" ? pathname === "/" : i.covers.some((href) => within(pathname, href)),
  );
  const hit = hits.find((i) => !i.workspace) ?? hits[0];
  if (hit) return hit.key;
  const inArea = items.find((i) => i.area?.some((href) => within(pathname, href)));
  if (inArea) return inArea.key;
  const parent = PARENT_WORKSPACE.find(([href]) => within(pathname, href))?.[1];
  return items.find((i) => i.workspace === parent)?.key ?? "";
}

/**
 * Pages on no workspace that still sit inside one: a job's own pages open from
 * a customer's record, and a bill opens from the month's close. Without this
 * the rail lit nothing on them, so the sidebar lost its place.
 */
const PARENT_WORKSPACE: [string, string][] = [
  ...JOB_PAGES.map((t) => [t.href, "clients"] as [string, string]),
  ...BILLS_TABS.map((t) => [t.href, "incoming"] as [string, string]),
  ["/bill", "close"],
  ["/add-bill", "incoming"],
];

/**
 * The phone bar's drawer (owner, 2026-10-29): the pages the bar has no room
 * for, three to a row in a `Sheet`. It follows the rail's order, so the phone
 * and the iPad list pages the same way: first every item the rail lists that
 * is not already a bar slot; then every other page, in workspace order, that
 * no slot already opens. Only what this person can open.
 */
export function drawerFor(
  role: Role,
  can: (view: string) => boolean,
  pin = "",
  menu: RoleMenu = NO_MENU_CHANGE,
  customBar: string[] = [],
): BarItem[] {
  const bar = barFor(role, can, pin, customBar);
  const taken = new Set(bar.map((i) => i.href));
  const out: BarItem[] = [];
  // Safety Meeting keeps the drawer's last slot (owner, 2026-11-07): the
  // foreman reaches it from any page without opening the Employees workspace.
  const safetyTab = TAB_BY_VIEW.get("safety-meeting");
  const safety = safetyTab && can(safetyTab.view) && !taken.has(safetyTab.href) ? safetyTab : undefined;
  if (safety) taken.add(safety.href);
  const add = (i: BarItem) => {
    if (taken.has(i.href)) return;
    taken.add(i.href);
    out.push({ ...i, gap: undefined });
  };
  const page = (t: WorkspaceTab): BarItem => ({ key: t.view, label: t.label, href: t.href, view: t.view, covers: [t.href] });
  for (const i of railFor(role, can, pin, menu)) {
    if (bar.some((b) => b.key === i.key)) continue;
    // A workspace whose first page is a bar slot (Time, My Work) gives its
    // next page instead, under that page's own name.
    const ws = i.workspace ? WORKSPACES.find((w) => w.id === i.workspace) : undefined;
    const next = ws && taken.has(i.href) ? reachableTabs(ws, can).find((t) => !taken.has(t.href)) : undefined;
    add(next ? page(next) : i);
  }
  for (const ws of WORKSPACES) {
    for (const t of menuRows(ws.id, reachableTabs(ws, can))) add(page(t));
  }
  for (const t of EXTRA_LINKS) {
    if (can(t.view)) add(page(t));
  }
  if (safety) out.push(page(safety));
  return out;
}
