/**
 * THE OWNER'S TO-DO LIST — the steps only the owner (or the office manager)
 * can do, shown on Admin → Owner To-Dos (/admin/owner-todos).
 *
 * TWO SOURCES, MERGED BY NAME. This file is the repo's list: a Claude session
 * that leaves a step only the owner can do adds it here in the same ship
 * (CLAUDE.md, "Owner to-dos"). JobTread holds the ticks: each item is a to-do
 * on the Office job named "Owner: <title>". The page reads those to-dos and
 * matches them to this list by title (`matchKey`), so renaming a title here
 * orphans its to-do. A to-do the owner adds by hand on the page (or in
 * JobTread) with the "Owner: " prefix shows under Other.
 *
 * `done` is set by /owner-todos (.claude/skills/owner-todos/SKILL.md), which
 * reads the ticks from JobTread and writes them back here. An item with `done`
 * set sits in the page's folded Done section.
 *
 * Pure data and pure functions: imported by the page, the route and the tests.
 */

/** The prefix every to-do on this list carries on the Office job. */
export const OWNER_PREFIX = "Owner: ";

export const OWNER_GROUPS = ["This week", "Data and security", "Bills and billing", "Paperwork and setup", "Other"] as const;
export type OwnerGroup = (typeof OWNER_GROUPS)[number];

export interface OwnerLink {
  label: string;
  /** An app page ("/vendors") or a full https address. */
  url: string;
}

export interface OwnerTodoItem {
  /** Stable id, e.g. "o18". */
  id: string;
  /** One short line. The JobTread to-do is named OWNER_PREFIX + title. */
  title: string;
  group: OwnerGroup;
  /** One short line of detail, only where the title is not enough. */
  note?: string;
  links?: OwnerLink[];
  /** "YYYY-MM-DD" the item was added. */
  added: string;
  /** Where it came from, e.g. "OFFICE_CLEANUP_OWNER.md O18". */
  source: string;
  /** "YYYY-MM-DD" the owner finished it, set by /owner-todos. */
  done?: string;
}

const DRIVE = {
  review: { label: "Office Cleanup Review folder", url: "https://drive.google.com/drive/folders/1ekcMvut7S2Xd9EtKTzLKJ7QJ7RYIj-09" },
  moveMap: { label: "Drive move map", url: "https://docs.google.com/spreadsheets/d/1199k_E_ClW2LYz0XXuW_pfiPTdBCIW10yD-xd_1lzD0" },
  sharing: { label: "Drive sharing list", url: "https://docs.google.com/spreadsheets/d/1iUsR4nn34PyBAcd9KAfMBHDG8nRfXfCjS-856jIC4T8" },
  insurance: { label: "Insurance certificates", url: "https://docs.google.com/spreadsheets/d/1lqEjDDoWhOhY9BEmikWqbnu1flyd3qvOJnK_48vd8So" },
  renewals: { label: "Renewals found", url: "https://docs.google.com/spreadsheets/d/1D422Wm6nyhG3eJquHVryQX4JW3HgJh4FOWyxRelekNQ" },
  unsubscribe: { label: "Unsubscribe and filters", url: "https://docs.google.com/spreadsheets/d/19iMQ3EraZf5G7vI5mLYnoeMg1_Qby44wqL40yz4EXek" },
  personalMail: { label: "Personal mail list", url: "https://docs.google.com/spreadsheets/d/1fA8tpo4SPOO6nRtIbaPVBSd4v_vF-Hny5r0WiXIzQrQ" },
} satisfies Record<string, OwnerLink>;

const PAGE = {
  vendors: { label: "Vendors", url: "/vendors" },
  lienWaivers: { label: "Lien Waivers", url: "/lien-waivers" },
  renewals: { label: "Renewals", url: "/renewals" },
  invoiceReview: { label: "Checks", url: "/invoice-review" },
  sops: { label: "SOPs", url: "/sops" },
  leads: { label: "Customers", url: "/leads" },
} satisfies Record<string, OwnerLink>;

const GITHUB_BRANCHES = { label: "GitHub branches", url: "https://github.com/notkeywitt/ascent-companion/branches" };
const GOOGLE_SECURITY = { label: "Google Admin security", url: "https://admin.google.com/ac/security/2sv" };

const OWNER = "OFFICE_CLEANUP_OWNER.md";
const OTHER = "OFFICE_CLEANUP_OTHER.md";
const ADDED = "2026-12-13";

export const OWNER_TODOS: OwnerTodoItem[] = [
  // This week
  { id: "suspicious-login", title: "Check the Dec 11 suspicious login and turn on two-step sign-in", group: "This week", links: [GOOGLE_SECURITY], added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "capital-one", title: "Answer the Capital One fraud check", group: "This week", added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "domain", title: "Renew the domain and move it into the company's name", group: "This week", added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "health-plan", title: "Finish the health-plan renewal", group: "This week", added: ADDED, source: OTHER },
  { id: "west-mechanical", title: "Send West Mechanical a signed agreement", group: "This week", note: "For the Gormley hydronic work.", added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "dirt-doctors-domain", title: "Ask Lopez Dirt Doctors to stop using ascentbuilding.com", group: "This week", added: ADDED, source: OTHER },
  { id: "project-database", title: "Unpublish the Project Database", group: "This week", note: "In the sheet: File, Share, Publish to web, Stop publishing.", added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "o18", title: "Enter six insurance dates on Vendors and re-request four subs", group: "This week", links: [PAGE.vendors, DRIVE.insurance], added: ADDED, source: `${OWNER} O18` },
  {
    id: "berger-punch-mirror",
    title: "Connect the owner's copy tabs in the Berger punch list sheet",
    group: "This week",
    note: "Open each Owner's copy tab, click cell A4 (it shows #REF!), choose Allow access. Then on the punch list, Compare with owner's sheet, pick that tab.",
    links: [{ label: "Berger punch list sheet", url: "https://docs.google.com/spreadsheets/d/1LmuusQUWZfaBPzwQstEog97msNcWT7ekrjpMlfB3SA8/edit#gid=1636024121" }],
    added: "2026-12-13",
    source: "Claude session, owner's punch list compare",
  },

  // Data and security
  {
    id: "widget-token",
    title: "Set up the iPhone widget: add WIDGET_TOKEN in Vercel, then paste the widget script into Scriptable",
    group: "Data and security",
    note: "Make up a long random password, save it in Vercel as WIDGET_TOKEN, and put the same one in the script's TOKEN line.",
    added: "2026-12-17",
    source: "Claude session, iPhone widget",
  },
  { id: "bookkeeper-email", title: "Give the bookkeeper a company email address", group: "Data and security", added: ADDED, source: OTHER },
  {
    id: "bookkeeper-role",
    title: "Add the bookkeeper in Admin → Access with the Bookkeeper role",
    group: "Data and security",
    note: "Use the Google account she signs in with. That account then opens only the Bookkeeper page, to read.",
    added: "2026-12-15",
    source: "Claude session, Bookkeeper role",
  },
  { id: "drive-access", title: "Remove outside Drive access", group: "Data and security", links: [DRIVE.sharing], added: ADDED, source: OTHER },
  { id: "offer-letter", title: "Take edit access off the signed offer letter", group: "Data and security", added: ADDED, source: OTHER },
  { id: "bank-change", title: "Write the bank-change rule", group: "Data and security", note: "Call a number already on file before changing a vendor's bank details.", links: [PAGE.sops], added: ADDED, source: OTHER },
  { id: "o19", title: "Delete three stuck copies on GitHub", group: "Data and security", links: [GITHUB_BRANCHES], added: ADDED, source: `${OWNER} O19` },
  { id: "o22", title: "Review the Drive move map", group: "Data and security", note: "Type OK or a change in the Decision column.", links: [DRIVE.moveMap, DRIVE.review], added: ADDED, source: `${OWNER} O22` },

  // Bills and billing
  {
    id: "job-pno-field",
    title: "Add a P&O job field in JobTread, then fill it in on each job",
    group: "Bills and billing",
    note: "JobTread: Settings, Custom Fields, Jobs, add a Number field named P&O. Then type each job's markup (18, or 13.25 for Pole Barn) on its Job Details card.",
    added: "2026-12-18",
    source: "Claude session, job P&O check",
  },
  { id: "sunset-quickbooks", title: "Bookkeeper: fix Sunset in QuickBooks", group: "Bills and billing", note: "Remove five Sunset expenses, approve four credits, fix credit 719377.", added: ADDED, source: OTHER, done: "2026-12-18" },
  {
    id: "qbo-audit-cleanup",
    title: "Bookkeeper: clean up QuickBooks from the December money audit",
    group: "Bills and billing",
    note: "Part 4 of the audit: the 47 walked bills, 9 voided client invoices, 86 Bill Clones originals, 16 Otis Perkins payments, the $8 test bill, one re-code check. Also decide: which bank-feed vendors default to \"don't push\", and retiring the Sunset statement bills.",
    links: [{ label: "The audit (Drive archive)", url: "https://drive.google.com/file/d/1X0AxUpNrL0jmP2dFcJq0oUnFvBK2XARO/view" }],
    added: "2026-12-18",
    source: "Claude session, Slice 1 archive",
  },
  { id: "madrona-berger", title: "Find Madrona's October Berger bill", group: "Bills and billing", note: "Check the $85,020.07 Madrona bill on Ferron.", added: ADDED, source: OTHER },
  { id: "o20", title: "Set lien waivers on Vendors and add the waiver forms", group: "Bills and billing", links: [PAGE.vendors, PAGE.lienWaivers], added: ADDED, source: `${OWNER} O20` },
  { id: "sunset-statement", title: "Ask Sunset for one monthly statement", group: "Bills and billing", added: ADDED, source: OTHER, done: "2026-12-18" },
  { id: "fixed-schedule", title: "Bill clients on a fixed schedule", group: "Bills and billing", added: ADDED, source: OTHER },
  { id: "berger-credit", title: "Send the Berger credit and answer his materials question", group: "Bills and billing", added: ADDED, source: OTHER },
  {
    id: "sara-pdf-access",
    title: "Stop Sara's PDF access requests",
    group: "Bills and billing",
    note: "1) Deploy the Apps Script update. 2) In the Apps Script editor, run restorePackagePdfsFromQuarantine, check the log, then run restorePackagePdfsFromQuarantine_LIVE. 3) In Drive, share Invoices → 2026 Invoicing with Sara as a viewer.",
    links: [{ label: "Invoices → 2026 Invoicing", url: "https://drive.google.com/drive/folders/1y-_-Lbyh3qRStqla43QpU34Z88UA73Ic" }],
    added: "2026-12-15",
    source: OTHER,
  },
  { id: "invoice-review", title: "Run the invoice review every month", group: "Bills and billing", links: [PAGE.invoiceReview], added: ADDED, source: OTHER },

  // Paperwork and setup
  { id: "o7", title: "Revise and sign the accident prevention program", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O7` },
  { id: "o2", title: "Get the lien waiver forms approved by your attorney", group: "Paperwork and setup", links: [PAGE.lienWaivers], added: ADDED, source: `${OWNER} O2` },
  { id: "o4", title: "Write your warranty terms", group: "Paperwork and setup", note: "How long, what's covered, what isn't, and how a client calls one in.", added: ADDED, source: `${OWNER} O4` },
  { id: "o5", title: "Settle the SOP conflicts and approve each SOP", group: "Paperwork and setup", links: [PAGE.sops], added: ADDED, source: `${OWNER} O5` },
  { id: "o8", title: "Have your attorney review the subcontractor agreement", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O8` },
  { id: "o9", title: "Enter the renewal dates on Renewals", group: "Paperwork and setup", links: [PAGE.renewals, DRIVE.renewals], added: ADDED, source: `${OWNER} O9` },
  { id: "o10", title: "Rename the old Subcontractor Info sheet to start with OLD", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O10` },
  { id: "o11", title: "Create the company shared drive", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O11` },
  { id: "o13", title: "Unsubscribe and paste in the Gmail filters", group: "Paperwork and setup", links: [DRIVE.unsubscribe], added: ADDED, source: `${OWNER} O13` },
  { id: "o14", title: "Forward electrical@ supplier mail to office@", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O14` },
  { id: "o15", title: "Move personal mail out of office@", group: "Paperwork and setup", links: [DRIVE.personalMail], added: ADDED, source: `${OWNER} O15` },
  { id: "o16", title: "Clear the inbox every Friday", group: "Paperwork and setup", added: ADDED, source: `${OWNER} O16` },
  { id: "o17", title: "Name change orders one way", group: "Paperwork and setup", note: "Berger - Change Order 09 - Kitchen window", added: ADDED, source: `${OWNER} O17` },
  { id: "o21", title: "Turn on new lead alerts in Google Chat", group: "Paperwork and setup", links: [PAGE.leads], added: ADDED, source: `${OWNER} O21` },
];

/* ------------------------------------------------------------- matching */

/** One "Owner: " to-do on the Office job, as GET /api/admin/owner-todos returns it. */
export interface OwnerJtTodo {
  id: string;
  name: string;
  description: string;
  done: boolean;
}

/** The to-do name for a title. */
export function ownerTodoName(title: string): string {
  return OWNER_PREFIX + title.trim();
}

/** Does this JobTread to-do name belong on the list? */
export function isOwnerTodoName(name: string): boolean {
  return /^\s*owner\s*:/i.test(name);
}

/** The title without its prefix. */
export function stripOwnerPrefix(name: string): string {
  return name.replace(/^\s*owner\s*:\s*/i, "").trim();
}

/** What two names must share to be the same item: case, spacing, the prefix
 *  and closing punctuation do not count. */
export function matchKey(name: string): string {
  return stripOwnerPrefix(name)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[.!\s]+$/, "")
    .trim();
}

/** The first web address in a to-do's description, for a hand-added to-do's link. */
export function linkFromDescription(description: string): string | null {
  const m = /https?:\/\/[^\s<>"')]+/.exec(description ?? "");
  return m ? m[0] : null;
}

/** One line of the page: a repo item, a hand-added to-do, or both joined. */
export interface OwnerRow {
  key: string;
  title: string;
  group: OwnerGroup;
  note?: string;
  links: OwnerLink[];
  /** The repo item, when there is one. */
  item?: OwnerTodoItem;
  /** The JobTread to-do, when there is one. */
  todo?: OwnerJtTodo;
  checked: boolean;
  /** In the folded Done section: the repo says done and JobTread does not say open. */
  archived: boolean;
}

/**
 * Join the repo list and the Office job's "Owner: " to-dos. A to-do that
 * matches no repo item becomes its own row under Other. When two to-dos share
 * a name, an open one wins: there is still work to do.
 */
export function mergeOwnerTodos(items: OwnerTodoItem[], todos: OwnerJtTodo[]): OwnerRow[] {
  const byKey = new Map<string, OwnerJtTodo>();
  for (const t of todos) {
    if (!isOwnerTodoName(t.name)) continue;
    const k = matchKey(t.name);
    const prev = byKey.get(k);
    if (!prev || (prev.done && !t.done)) byKey.set(k, t);
  }
  const rows: OwnerRow[] = [];
  const used = new Set<string>();
  for (const item of items) {
    const key = matchKey(item.title);
    const todo = byKey.get(key);
    if (todo) used.add(key);
    const checked = todo ? todo.done : Boolean(item.done);
    rows.push({
      key: `item:${item.id}`,
      title: item.title,
      group: item.group,
      note: item.note,
      links: item.links ?? [],
      item,
      todo,
      checked,
      archived: Boolean(item.done) && (!todo || todo.done),
    });
  }
  for (const [key, todo] of byKey) {
    if (used.has(key)) continue;
    const url = linkFromDescription(todo.description);
    rows.push({
      key: `todo:${todo.id}`,
      title: stripOwnerPrefix(todo.name) || "(untitled)",
      group: "Other",
      links: url ? [{ label: "Link", url }] : [],
      todo,
      checked: todo.done,
      archived: false,
    });
  }
  return rows;
}

/** The description a new to-do carries: the note, then each link on its own line. */
export function todoDescription(item: Pick<OwnerTodoItem, "note" | "links">, origin = ""): string {
  const lines: string[] = [];
  if (item.note) lines.push(item.note);
  for (const l of item.links ?? []) lines.push(`${l.label}: ${l.url.startsWith("/") ? origin + l.url : l.url}`);
  return lines.join("\n");
}

/** "Dec 13, 2026" for a "YYYY-MM-DD" day. */
export function prettyDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** The closing line of the copied status: what Claude should do with it. */
export const STATUS_ASK = "Sync my owner to-dos: run /owner-todos in ascent-companion.";

/**
 * The plain-text status the "Copy for Claude" button copies. `today` is
 * "YYYY-MM-DD". A row done in JobTread but not yet synced to the repo reads
 * "(done in JobTread)"; a synced one carries its date.
 */
export function ownerStatusText(rows: OwnerRow[], today: string): string {
  const done = rows.filter((r) => r.checked).length;
  const lines = [`Owner to-dos — status as of ${prettyDay(today)} (${done} of ${rows.length} done)`];
  const order = (r: OwnerRow) => (r.archived ? OWNER_GROUPS.length : OWNER_GROUPS.indexOf(r.group));
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => order(a.r) - order(b.r) || a.i - b.i);
  for (const { r } of sorted) {
    if (!r.checked) {
      lines.push(`[ ] ${r.title}${r.todo ? "" : " (not in JobTread yet)"}`);
    } else if (r.item?.done) {
      lines.push(`[x] ${r.title} (done ${prettyDay(r.item.done)})`);
    } else {
      lines.push(`[x] ${r.title} (done in JobTread)`);
    }
  }
  lines.push(STATUS_ASK);
  return lines.join("\n");
}
