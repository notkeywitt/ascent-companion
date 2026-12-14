/**
 * REMINDERS — the things with a date, built like the LSWDD pay pop-up the
 * owner picked as the model (2026-12-09, docs: the findings section of
 * docs/CODEBASE_DIRS.md):
 *
 *   • one thing, in plain words, with its date and amount;
 *   • one button, straight to the page that fixes it;
 *   • Later hides it until the next company midnight, for that person, on
 *     every device;
 *   • it comes back every day until the work is done, then goes away by itself;
 *   • it shows as a card at the top of Home, and also pops up app-wide from its
 *     due date (`popFrom`), never on the page its button opens.
 *
 * Each reminder is the reader's own row in the findings store (source
 * "reminders", scope = the reader's email), so Later is a per-person snooze
 * there. A source that fails or runs out of time shows nothing and leaves its
 * row as it was: never a false alarm.
 *
 * Gated per reminder by the view its button opens. GET/POST /api/reminders.
 */
import { auth } from "@/auth";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import { billingMonthStale, companyDateParts } from "@/lib/billing";
import { readBillingMonth } from "@/lib/billingMonth";
import { monthLabel } from "@/lib/billingMonths";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { DIGEST_GLOBAL } from "@/lib/digest/settings";
import { list, report } from "@/lib/findings";
import { macCheckStatus } from "@/lib/findingSources";
import { companyToday, previousMonth } from "@/lib/homeFacts";
import { reviewWindow } from "@/lib/invoiceReview/schedule";
import { DEFAULT_SETTINGS as REVIEW_SETTINGS } from "@/lib/invoiceReview/settings";
import { getLastAmazonBillMonth, getLswddStatementBills } from "@/lib/jobtread";
import { postingReminder } from "@/lib/incidentRules";
import { addDays, lswddDayLabel, lswddPayReminder } from "@/lib/lswddPay";
import { money } from "@/lib/money";
import { resolveAllowedViews } from "@/lib/views";

export const SOURCE = "reminders";
const TIMEOUT_MS = 8_000;

export interface Reminder {
  /** The findings row id: what Later snoozes. */
  id: number;
  title: string;
  body: string;
  href: string;
  /** The button's words. */
  action: string;
  tone: "warning" | "error";
  /** Pops up app-wide today (it is due or overdue). */
  popup: boolean;
}

interface Draft {
  /** Stable for one occurrence ("lswdd-import:2026-11"): a new occurrence is a new row. */
  key: string;
  title: string;
  body: string;
  href: string;
  action: string;
  tone: "warning" | "error";
  /** YYYY-MM-DD it starts popping up; "" pops up at once. */
  popFrom: string;
}

interface Ctx {
  now: Date;
  today: string;
  email: string;
}

type Source = {
  id: string;
  /** The view of the page the button opens. */
  view: string;
  officeOnly?: boolean;
  adminOnly?: boolean;
  load: (ctx: Ctx) => Promise<Draft | null>;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const CUTOFF = DIGEST_GLOBAL.billingCutoffDay;
/** This month's cutoff day, YYYY-MM-DD: when a month-end import is due. */
const cutoffDate = (today: string) => `${today.slice(0, 7)}-${String(CUTOFF).padStart(2, "0")}`;

/** Pure: whether a reminder pops up today. */
export const popsUp = (today: string, popFrom: string) => !popFrom || today >= popFrom;

const SOURCES: Source[] = [
  {
    // The model: unchanged timing (from the day before LSWDD's last open day).
    id: "lswdd-pay",
    view: "lswdd",
    adminOnly: true,
    load: async ({ today }) => {
      if (!hasGrant()) return null;
      const s = await getLswddStatementBills(getPaveConfig());
      const open = s.bills.filter((b) => b.payState !== "paid");
      const r = lswddPayReminder({ today, dueDate: s.dueDate, unpaid: open.length });
      if (!r) return null;
      const total = open.reduce((n, b) => n + b.cost - b.amountPaid, 0);
      const day = lswddDayLabel(r.lastPayDay);
      return {
        key: `lswdd-pay:${s.statementDate || s.dueDate}`,
        title: r.overdue ? "LSWDD statement is past due" : r.lastPayDay === today ? "Pay LSWDD today" : `Pay LSWDD by ${day}`,
        body:
          `${plural(open.length, "bill")} unpaid · ${money(total)}. The statement is due the 10th, and LSWDD is open Friday to Monday only. ` +
          (r.overdue ? `The last open day was ${day}.` : `The last open day to pay is ${day}.`),
        href: "/lswdd",
        action: "Open LSWDD bills",
        tone: r.overdue ? "error" : "warning",
        popFrom: "",
      };
    },
  },
  {
    // Read by charge date, so September's statement (arriving in October)
    // counts as September. Dealt with = pushed to JobTread or dismissed.
    id: "lswdd-import",
    view: "lswdd",
    load: async ({ now, today }) => {
      const prev = previousMonth(now);
      const r = await callAppsScriptOrThrow<{ statements?: { lines?: { chargeDate?: string; status?: string }[] }[] }>(
        { action: "lswddList", includePushed: true },
        { timeoutMs: TIMEOUT_MS },
      );
      let last = "";
      for (const st of r.statements ?? [])
        for (const l of st.lines ?? [])
          if (l.status && l.status !== "Staged" && (l.chargeDate ?? "") > last) last = l.chargeDate ?? "";
      if (last.slice(0, 7) >= prev) return null;
      return {
        key: `lswdd-import:${prev}`,
        title: `Import the LSWDD statement for ${monthLabel(prev)}`,
        body: `Its bills belong on this month's invoices. Import it by the ${ordinal(CUTOFF)}.`,
        href: "/lswdd",
        action: "Open LSWDD",
        tone: "warning",
        popFrom: cutoffDate(today),
      };
    },
  },
  {
    id: "amazon-import",
    view: "amazon-import",
    load: async ({ now, today }) => {
      if (!hasGrant()) return null;
      const prev = previousMonth(now);
      if ((await getLastAmazonBillMonth(getPaveConfig())) >= prev) return null;
      return {
        key: `amazon-import:${prev}`,
        title: `Import Amazon orders for ${monthLabel(prev)}`,
        body: `They belong on this month's invoices. Import them by the ${ordinal(CUTOFF)}.`,
        href: "/amazon-import",
        action: "Import Amazon",
        tone: "warning",
        popFrom: cutoffDate(today),
      };
    },
  },
  {
    // Past the 10th with the billing month still behind the calendar. The
    // switch is on Home's masthead; POST /api/billing-month takes office or admin.
    id: "billing-month",
    view: "home",
    officeOnly: true,
    load: async ({ now }) => {
      const { ym } = await readBillingMonth();
      if (!billingMonthStale(now, ym)) return null;
      return {
        key: `billing-month:${ym}`,
        title: "Switch the billing month",
        body: `It is still ${monthLabel(ym)}. New bills file into it until someone switches it on Home.`,
        href: "/",
        action: "Go to Home",
        tone: "error",
        popFrom: "",
      };
    },
  },
  {
    // From the cutoff to send day, while the month's review has open problems.
    id: "send-day",
    view: "invoice-review",
    load: async ({ now, email }) => {
      const w = reviewWindow(now, REVIEW_SETTINGS.schedule, CUTOFF);
      if (!w || companyDateParts(now).day < CUTOFF) return null;
      const rows = await list({ source: "invoice-review", scope: w.ym, reader: email });
      if (rows.length === 0) return null;
      // Lead with what must be fixed. Most rows are "worth a look", and
      // counting them alongside the few real errors made November read as 59
      // problems when 4 needed fixing.
      const fix = rows.filter((r) => r.severity === "error").length;
      const look = rows.length - fix;
      const sendDay = REVIEW_SETTINGS.schedule.sendDay;
      const when = w.daysToSend === 0 ? "Invoices go out today" : `Invoices go out on the ${ordinal(sendDay)}`;
      const lookNote = look ? `${plural(look, "other item")} ${look === 1 ? "is" : "are"} worth a look.` : "";
      return {
        key: `send-day:${w.ym}`,
        title: fix ? `${when}: ${fix} to fix` : `${when}: ${look} worth a look`,
        body: fix
          ? `The ${monthLabel(w.ym)} invoice review has ${fix} to fix before the invoices are sent. ${lookNote}`.trim()
          : `Nothing in the ${monthLabel(w.ym)} invoice review has to be fixed. ${lookNote}`,
        href: `/invoice-review?ym=${w.ym}`,
        action: "Open the review",
        tone: fix && w.daysToSend === 0 ? "error" : "warning",
        popFrom: w.sendDate,
      };
    },
  },
  {
    // Bills that reached the sheet and cannot push: no JobTread vendor. The
    // key holds the vendor list, so a NEW missing vendor comes back after Later.
    id: "vendors",
    view: "email",
    load: async () => {
      const r = await callAppsScriptOrThrow<{ vendors?: { vendor: string; count: number }[] }>(
        { action: "listStuckVendors" },
        { timeoutMs: TIMEOUT_MS },
      );
      const vendors = r.vendors ?? [];
      if (vendors.length === 0) return null;
      const bills = vendors.reduce((n, v) => n + v.count, 0);
      const names = vendors.map((v) => v.vendor.trim());
      return {
        key: `vendors:${names.map((x) => x.toLowerCase()).sort().join("|")}`,
        title: vendors.length === 1 ? `${names[0]} is missing in JobTread` : `${vendors.length} vendors are missing in JobTread`,
        body: `${plural(bills, "bill")} can't reach JobTread until ${vendors.length === 1 ? "the vendor is" : "each vendor is"} created there${vendors.length === 1 ? "" : `: ${names.join(", ")}`}.`,
        href: "/email?section=stuck",
        action: "Fix vendors",
        tone: "warning",
        popFrom: "",
      };
    },
  },
  {
    // Feb 1 to Feb 7: post last year's injury summary (300A) until Apr 30.
    id: "injury-summary",
    view: "injury-log",
    load: async ({ today }) => {
      const r = postingReminder(today);
      return r && { ...r, tone: "warning", popFrom: "" };
    },
  },
  {
    // The office Mac's invoice check: due on a review day, late after 11 am.
    id: "mac-check",
    view: "invoice-review",
    adminOnly: true,
    load: async ({ today }) => {
      const m = await macCheckStatus();
      if (!m.late) return null;
      return {
        key: `mac-check:${today}`,
        title: "The Mac check has not run today",
        body: "A run of the invoice check on the office Mac was due this morning. Check that the Mac is on and Claude Code can run.",
        href: `/invoice-review?ym=${m.ym}`,
        action: "Open the review",
        tone: "warning",
        popFrom: "",
      };
    },
  },
];

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS))]);
}

/** The reader's reminders that are not on Later, in SOURCES order. */
export async function loadReminders(now = new Date()): Promise<Reminder[]> {
  const user = (await auth())?.user;
  const email = (user?.email ?? "").toLowerCase();
  if (!user || user.revoked || !email) return [];
  const views = resolveAllowedViews(user.role, user.viewsAllow, user.viewsDeny, user.roleBase);
  const admin = user.role === "admin";
  const office = admin || user.role === "office";
  const mine = SOURCES.filter((s) => views.has(s.view) && (!s.officeOnly || office) && (!s.adminOnly || admin));
  const ctx: Ctx = { now, today: companyToday(now), email };
  const settled = await Promise.allSettled(mine.map((s) => withTimeout(s.load(ctx))));

  const drafts: (Draft & { source: string })[] = [];
  const failed: string[] = [];
  settled.forEach((r, i) => {
    if (r.status === "rejected") failed.push(mine[i].id);
    else if (r.value) drafts.push({ ...r.value, source: mine[i].id });
  });
  // A failed source keeps its row as it was (`keep`), so a slow read never
  // resolves a reminder the reader has put off.
  await report(
    SOURCE,
    drafts.map((d) => ({ key: d.key, kind: d.source, title: d.title, link: d.href, severity: d.tone })),
    email,
    undefined,
    { kinds: failed },
  );
  const open = new Map((await list({ source: SOURCE, scope: email, reader: email })).map((r) => [r.key, r.id]));
  return drafts.flatMap((d) => {
    const id = open.get(d.key);
    if (id === undefined) return [];
    return [{ id, title: d.title, body: d.body, href: d.href, action: d.action, tone: d.tone, popup: popsUp(ctx.today, d.popFrom) }];
  });
}

/** The next midnight in the company timezone, as an ISO time: when Later ends. */
export function nextCompanyMidnight(now = new Date()): string {
  const tomorrow = addDays(companyToday(now), 1);
  // Pacific midnight is 07:00 UTC in summer, 08:00 in winter.
  let t = Date.parse(`${tomorrow}T07:00:00Z`);
  if (companyToday(new Date(t)) !== tomorrow) t += 3_600_000;
  return new Date(t).toISOString();
}
