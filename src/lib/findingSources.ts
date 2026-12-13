/**
 * THE SOURCES OF THE INBOX that nothing else runs — each is read on demand and
 * reported into the findings store (lib/findings).
 *
 * Two kinds of source exist:
 *   • PUSH: a job that already runs reports as its last step. Invoice review
 *     does this in lib/invoiceReview/run.ts. It needs no entry here.
 *   • PULL: a cheap read with no job of its own. It gets one entry in `PULL`,
 *     and `refreshSources` runs it when the inbox or Home's count is read.
 *
 * A pull source that throws or runs out of time reports nothing, so its rows
 * stay as they were. An empty array means "nothing is wrong" and resolves them.
 */
import { ensureDb, rawDb } from "@/db";
import { companyDateParts, COMPANY_TZ } from "@/lib/billing";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { DIGEST_GLOBAL } from "@/lib/digest/settings";
import { report, resolveSource, type FindingInput } from "@/lib/findings";
import { recentMonthlyCheckRuns } from "@/lib/invoiceReview/investigations";
import { asCloseoutState, walkthroughFinding } from "@/lib/jobCloseout";
import { waiverFindings, WARN_FROM } from "@/lib/lienWaivers";
import { readWaiverRows } from "@/lib/lienWaiverStore";
import { getSunsetCreditsNotInQbo, sunsetCreditStuck } from "@/lib/jobtread";
import { reviewWindow } from "@/lib/invoiceReview/schedule";
import { DEFAULT_SETTINGS as REVIEW_SETTINGS } from "@/lib/invoiceReview/settings";
import { money } from "@/lib/money";
import { cardFindings } from "@/lib/safetyCardRules";
import { listCards } from "@/lib/safetyCards";
import { lowSupplies } from "@/lib/supplies";
import { lowFinding } from "@/lib/supplyRules";
import { listTimeProblems } from "@/lib/timeSync";
import { coiNoExpiryFindings } from "@/lib/vendorCoiFiles";

interface PullSource {
  source: string;
  load: () => Promise<FindingInput[]>;
}

const TIMEOUT_MS = 6_000;
const MIN_GAP_MS = 60_000;

const PULL: PullSource[] = [
  {
    // Bills flagged "needs review": a fix the app cannot make itself.
    source: "flagged-bills",
    load: async () => {
      await ensureDb();
      const res = await rawDb().execute(`
        SELECT sb.doc_id AS docId, sb.review_note AS note, bi.vendor AS vendor, bi.amount AS amount, bi.job_id AS jobId
          FROM saved_bills sb LEFT JOIN bill_index bi ON bi.jt_doc_id = sb.doc_id
         WHERE sb.needs_review = 1`);
      return res.rows.map((r) => {
        const vendor = r.vendor == null ? "Bill" : String(r.vendor);
        const note = r.note ? `: ${String(r.note)}` : "";
        return {
          key: String(r.docId),
          kind: "flagged-bill",
          subject: vendor,
          title: `${vendor}${r.amount == null ? "" : ` ${money(Number(r.amount))}`} flagged for a billing correction${note}`,
          link: `/bill/${r.docId}${r.jobId ? `?jobId=${encodeURIComponent(String(r.jobId))}` : ""}`,
        };
      });
    },
  },
  {
    // Time records the sheet says JobTread does not have right. Read from the sheet only.
    source: "time-sync",
    load: async () =>
      (await listTimeProblems()).rows.map((r) => ({
        key: r.entryId || `${r.employee}|${r.date}|${r.start}`,
        kind: `time-${r.problem}`,
        subject: r.employee,
        title: `${r.employee || "Unknown"} ${r.date}${r.jobLabel ? ` on ${r.jobLabel}` : ""}: ${r.detail}`,
        link: "/payroll?section=sync",
      })),
  },
  {
    // Sunset credits JobTread has not sent to QuickBooks: approved 2 days with
    // no QuickBooks id, or pending 14 days (sent only once approved). Read-only.
    source: "sunset-credits",
    load: async () => {
      if (!hasGrant()) throw new Error("JT_GRANT_KEY is not set.");
      const now = new Date();
      return (await getSunsetCreditsNotInQbo(getPaveConfig())).flatMap((c) => {
        const why = sunsetCreditStuck(c, now);
        if (!why) return [];
        const what = `Sunset credit ${c.externalId || c.id}${c.jobName ? ` on ${c.jobName}` : ""} ${money(c.cost)}`;
        return [
          {
            key: c.id,
            kind: `sunset-credit-${why}`,
            subject: c.jobName,
            title:
              why === "approved"
                ? `${what} is approved but not in QuickBooks`
                : `${what} is still pending, so it is not in QuickBooks`,
            link: `/bill/${c.id}${c.jobId ? `?jobId=${encodeURIComponent(c.jobId)}` : ""}`,
          },
        ];
      });
    },
  },
  {
    // Shop and office supplies at or under their reorder level (src/lib/supplies.ts).
    source: "supplies",
    load: async () => (await lowSupplies()).map(lowFinding),
  },
  {
    // A tracked vendor's bill paid with no conditional lien waiver, or paid 30
    // days ago with no unconditional one (src/lib/lienWaivers.ts). Bills from
    // WARN_FROM on. With no JobTread grant the read throws and reports nothing.
    source: "lien-waivers",
    load: async () => {
      if (!hasGrant()) throw new Error("no grant");
      const today = new Date().toLocaleDateString("en-CA", { timeZone: COMPANY_TZ });
      const rows = await readWaiverRows(getPaveConfig(), { sinceIso: WARN_FROM });
      return waiverFindings(rows, today);
    },
  },
  {
    // A certificate filed this year, the vendor's "COI Expires" empty (src/lib/vendorCoi.ts).
    source: "coi-no-expiry",
    load: async () => {
      const { year, month, day } = companyDateParts(new Date());
      return coiNoExpiryFindings(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    },
  },
  {
    // First aid / CPR cards 30 days from expiry or past it (src/lib/safetyCardRules.ts).
    source: "safety-cards",
    load: async () => {
      const { year, month, day } = companyDateParts(new Date());
      const today = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      return cardFindings(await listCards(), today);
    },
  },
  {
    // A job's one-year walk-through to book, 11 months after the warranty
    // start date on its Closeout tab (src/lib/jobCloseout.ts).
    source: "closeout",
    load: async () => {
      await ensureDb();
      const today = new Date().toLocaleDateString("en-CA", { timeZone: COMPANY_TZ });
      const res = await rawDb().execute(`SELECT job_id AS jobId, value FROM job_closeouts`);
      return res.rows.flatMap((r) => {
        const f = walkthroughFinding(String(r.jobId), asCloseoutState(JSON.parse(String(r.value))), today);
        return f ? [f] : [];
      });
    },
  },
];

/**
 * Sources that stopped reporting (owner, 2026-12-09, the findings section of docs/CODEBASE_DIRS.md),
 * so nothing is counted twice. Their leftover open rows are closed here.
 *   • needs-project, uncaptured — one count on Needs attention now, "Bills that
 *     can't reach JobTread" (homeAttention.ts), not one warning per bill.
 *   • pre-send — Before you send stays on the job's page; the monthly invoice
 *     review owns the warnings for the same checks.
 *   • digest — to-dos live in Home's to-do list; the email items were dropped.
 *   • stuck-vendors, billing-month, lswdd-pay — reminders now (lib/reminders),
 *     the card on Home and the pop-up on the due date.
 * Delete this list once Admin → Activity shows no open rows for them.
 */
const RETIRED = ["needs-project", "uncaptured", "pre-send", "digest", "stuck-vendors", "billing-month", "lswdd-pay"];

let lastRefresh = 0;

/**
 * Run every pull source and report what it returns. Never throws.
 * ponytail: the gap is kept per server instance, so two instances can each
 * refresh inside one minute. Move the refresh to the digest cron if the reads
 * get slow.
 */
export async function refreshSources(): Promise<void> {
  if (Date.now() - lastRefresh < MIN_GAP_MS) return;
  lastRefresh = Date.now();
  await Promise.allSettled([
    ...RETIRED.map((source) => resolveSource(source)),
    ...PULL.map(async (s) => {
      const items = await Promise.race([
        s.load(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
      ]);
      await report(s.source, items);
    }),
  ]);
}

export interface MacCheckStatus {
  /** The billing month under review, or "" outside the invoicing window. */
  ym: string;
  /** ISO time of the last finished run for that month, or "". */
  lastRunAt: string;
  /** A run is due today, it is past LATE_HOUR, and none has finished today. */
  late: boolean;
}

/** The Mac starts its check after 9 am on a review day. Two hours of grace. */
const LATE_HOUR = 11;

const dayOf = (d: Date) => {
  const p = companyDateParts(d);
  return `${p.year}-${p.month}-${p.day}`;
};

/** Pure: whether the Mac check is late, from the window and the last run. */
export function macCheckLate(now: Date, due: boolean, lastRunAt: string): boolean {
  if (!due) return false;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: COMPANY_TZ, hour: "numeric", hourCycle: "h23" }).format(now));
  if (hour < LATE_HOUR) return false;
  return !lastRunAt || dayOf(new Date(lastRunAt)) !== dayOf(now);
}

/** When the Mac check (Claude Code on the office Mac) last finished, and whether it is late. */
export async function macCheckStatus(now = new Date()): Promise<MacCheckStatus> {
  const w = reviewWindow(now, REVIEW_SETTINGS.schedule, DIGEST_GLOBAL.billingCutoffDay);
  if (!w) return { ym: "", lastRunAt: "", late: false };
  const runs = await recentMonthlyCheckRuns(w.ym, 30);
  const lastRunAt = runs.find((r) => r.status === "done" && r.ym === w.ym)?.at ?? "";
  return { ym: w.ym, lastRunAt, late: macCheckLate(now, w.due, lastRunAt) };
}
