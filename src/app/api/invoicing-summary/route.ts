import { NextRequest, NextResponse } from "next/server";
import { callAppsScript } from "@/lib/appsScript";
import { currentBillingPeriod } from "@/lib/billingMonth";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { getInvoiceStatuses } from "@/lib/jobtread";
import { invoiceStatus, qboEmailsByNumber, type QboEmail, type QboEmailRow } from "@/lib/invoiceStatus";
import { jobInvoices, type PackageJobInvoiceSource } from "@/lib/packageInvoices";

/**
 * The monthly Invoicing Package — proxy to Apps Script
 * (`MonthlyInvoicingSummary.js`).
 *
 * Apps Script holds the Sheets, Drive and Docs grants; the Assistant is the UI.
 * It also holds the numbers: the same `_tsPullBillCostItems` the tracking-sheet
 * push uses, so the page and the doc can never disagree with the sheet.
 *
 * Env (shared): APPS_SCRIPT_SYNC_URL, APPS_SCRIPT_SYNC_SECRET
 *
 *   GET  ?ym=YYYY-MM[&refresh=1]        → the month: jobs, figures, edits, doc,
 *                                         and each invoice's payment + email state
 *   POST { op:"save",  ym, jobId?, … }  → one edit to the overrides tab
 *   POST { op:"build", ym, dryRun? }    → write the Google Doc now
 *
 * Omit `ym` on the GET and the answer is for the BILLING MONTH IN FORCE — the
 * month picked on the home page (`currentBillingPeriod`), falling back to the
 * 10th cutoff when nobody has picked one. The package follows that one control
 * rather than Apps Script's separate pinned tracking period, which is a second
 * knob for the same idea and drifts from it. August in force therefore reads
 * August's labor and bills and writes "September '26 Invoicing Package" — the
 * doc is named for the month the money goes out in.
 *
 * `refresh=1` forces a live read. WITHOUT it the answer comes from Apps
 * Script's cache of the last full read — the half-hourly tracking-sheet push
 * leaves one there every time it rebuilds the doc, so opening the page is a
 * lookup instead of a re-read of the whole month. The payload carries
 * `computedAt`, and the page prints it; "Refresh figures" is what asks for
 * live figures.
 *
 * A live read pages a whole month of JobTread cost items, time entries and
 * invoices, then walks Drive for each job's billing folder, so it runs tens of
 * seconds. The BUILD does all of that again and then draws two cost rings per
 * job in a throwaway spreadsheet, which is minutes, not seconds — 120s here
 * failed with "Apps Script timed out after 110000ms" the first time the office
 * pressed the button (2026-09-10).
 *
 * THE CEILING THAT MATTERS IS NOT OURS. Raising this to five minutes then hit
 * the other end of the same problem: Google's front end stops waiting on an
 * /exec POST well before the script's own six-minute limit, and when it does,
 * the redirect target answers an HTML 404 instead of the script's JSON — which
 * reached the office as "Apps Script returned non-JSON (HTTP 404)" the same
 * day. So this sits at 200s and MIS_COMPANION_CHART_BUDGET_MS keeps the build
 * near two minutes by dropping rings rather than overrunning.
 *
 * Giving up here does not cancel the script: Apps Script runs the build to the
 * end and caches its result, so a read that times out still leaves the next
 * open fast and the doc written.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 240;

/** Apps Script budget. Under this route's maxDuration, and far enough under
 *  the front end's own patience to fail as a timeout rather than an HTML 404. */
const SCRIPT_TIMEOUT_MS = 200_000;

/** "2026-08" → { month: 8, year: 2026 }. Null for anything else. */
function parseYm(ym: unknown): { month: number; year: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym ?? "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  return { month, year };
}

/** Apps Script reports its own failures in the body, not the status code. */
function unwrap(b: Record<string, unknown>, fallback: string) {
  if (b.ok !== true) {
    return NextResponse.json({ error: String(b.error || fallback) }, { status: 502 });
  }
  return NextResponse.json(b);
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("ym");
  // No ym is not an error: it means the month BEFORE the billing month in
  // force. The office invoices last month's work, so the page opens there.
  const period = raw ? parseYm(raw) : null;
  if (raw && !period) {
    return NextResponse.json({ error: "ym must look like 2026-08." }, { status: 400 });
  }
  let asked = period;
  if (!asked) {
    const b = await currentBillingPeriod();
    asked =
      b.billingMonthNum === 1
        ? { month: 12, year: b.billingYear - 1 }
        : { month: b.billingMonthNum - 1, year: b.billingYear };
  }

  const res = await callAppsScript<Record<string, unknown>>(
    {
      action: "invoicingSummary",
      ...asked,
      fresh: req.nextUrl.searchParams.get("refresh") === "1",
    },
    { timeoutMs: SCRIPT_TIMEOUT_MS },
  );
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
  if (res.data?.ok !== true) return unwrap(res.data!, "The Invoicing Package could not be read.");
  return NextResponse.json(await withInvoiceStatus(res.data));
}

/**
 * Adds `status` (payment + email state, `lib/invoiceStatus`) to each invoiced
 * job. Read live from JobTread on every open, NOT from Apps Script's cache: a
 * payment or an opened email moves hourly, and the figures do not. A failed
 * read costs the marks, not the page — it becomes a warning.
 *
 * A month can hold two or more invoices on a job (a materials invoice at cost
 * beside the monthly one with P&O, or a $0 warranty record), so each job also
 * gets `invoices`: every one, primary first, each with its own status, name,
 * cost and price. `status` stays the primary's.
 */
async function withInvoiceStatus(data: Record<string, unknown>) {
  const jobs = Array.isArray(data.jobs)
    ? (data.jobs as (PackageJobInvoiceSource & { jtJobId: string })[])
    : [];
  const lists = jobs.map((j) => jobInvoices(j));
  const wanted = jobs.flatMap((j, k) =>
    lists[k].filter((i) => i.number).map((i) => ({ jobId: j.jtJobId, number: i.number })),
  );
  const plain = {
    ...data,
    jobs: jobs.map((j, k) => ({ ...j, invoices: lists[k].map((i) => ({ ...i, status: null })) })),
  };
  if (wanted.length === 0 || !hasGrant()) return plain;
  try {
    const [raw, qbo] = await Promise.all([
      getInvoiceStatuses(getPaveConfig(), wanted),
      qboInvoiceEmails(Number(data.year), Number(data.month)),
    ]);
    return {
      ...data,
      jobs: jobs.map((j, k) => {
        const invoices = lists[k].map((i) => {
          const r = i.number ? raw[`${j.jtJobId}:${i.number}`] : undefined;
          if (!r) return { ...i, status: null };
          return {
            ...i,
            status: invoiceStatus(r, qbo),
            name: r.name ?? "",
            description: r.description ?? "",
            cost: r.cost ?? 0,
            price: r.price ?? 0,
            priceWithTax: r.priceWithTax || i.priceWithTax,
          };
        });
        return { ...j, invoices, status: invoices[0]?.status ?? null };
      }),
    };
  } catch (e) {
    console.error("[invoicing-summary] invoice status", e);
    const warnings = Array.isArray(data.warnings) ? (data.warnings as string[]) : [];
    return {
      ...plain,
      warnings: [...warnings, "JobTread did not answer for invoice status, so paid and sent marks are missing. Refresh to try again."],
    };
  }
}

/**
 * The invoices QuickBooks emailed (office@ is copied on each), from the work
 * month to three months after it: the invoice goes out the month after the
 * work, and a reminder can follow later. A failed read costs only the "Sent
 * from QuickBooks" marks, so it is logged, not shown.
 */
async function qboInvoiceEmails(year: number, month: number): Promise<Record<string, QboEmail>> {
  if (!year || !month) return {};
  const day = (m: number) => {
    const d = new Date(Date.UTC(year, month - 1 + m, 1));
    return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/01`;
  };
  const res = await callAppsScript<{ ok?: boolean; error?: string; emails?: QboEmailRow[] }>(
    { action: "listQboInvoiceEmails", after: day(0), before: day(4) },
    { timeoutMs: 60_000 },
  );
  if (res.error || res.data?.ok !== true) {
    console.error("[invoicing-summary] QuickBooks invoice emails", res.error || res.data?.error);
    return {};
  }
  return qboEmailsByNumber(res.data.emails ?? []);
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  const op = String(body.op || "");
  if (op !== "save" && op !== "build") {
    return NextResponse.json(
      { error: `Unknown op "${op}" — expected "save" or "build".` },
      { status: 400 },
    );
  }

  const period = parseYm(body.ym);
  if (!period) {
    return NextResponse.json({ error: "A billing month (ym=2026-08) is required." }, { status: 400 });
  }

  if (op === "build") {
    const res = await callAppsScript<Record<string, unknown>>(
      { action: "buildInvoicingSummary", ...period, dryRun: body.dryRun === true },
      { timeoutMs: SCRIPT_TIMEOUT_MS },
    );
    if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
    return unwrap(res.data!, "The doc could not be written.");
  }

  // save — only the fields actually present are forwarded, so saving a note
  // cannot clear an include flag the office set a minute ago.
  const patch: Record<string, unknown> = {};
  for (const key of ["note", "customerLabel", "jobLabel", "headline", "closing"] as const) {
    if (body[key] !== undefined) patch[key] = String(body[key] ?? "");
  }
  if (body.include !== undefined) patch.include = body.include === true;
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  }

  const res = await callAppsScript<Record<string, unknown>>(
    {
      action: "saveInvoicingSummary",
      ...period,
      jobId: String(body.jobId ?? ""),
      ...patch,
    },
    { timeoutMs: 30_000 },
  );
  if (res.error) return NextResponse.json({ error: res.error }, { status: res.status });
  return unwrap(res.data!, "The edit could not be saved.");
}
