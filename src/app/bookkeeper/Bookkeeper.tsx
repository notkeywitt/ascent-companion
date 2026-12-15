"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAccess } from "@/components/AccessProvider";
import { QueuePageTemplate } from "@/components/templates";
import {
  Banner,
  btn,
  Button,
  EmptyState,
  ListCard,
  Select,
} from "@/components/ui";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import { emailJobs, jobPackageLinks, type PackageLink } from "@/lib/bookkeeperLinks";
import { PAYMENT_LABEL, type InvoiceStatus } from "@/lib/invoiceStatus";
import { jobInvoices, type PackageJobInvoice } from "@/lib/packageInvoices";
import { money } from "@/lib/money";
import { setUrlParam, urlYm } from "@/lib/urlParam";
import { InvoiceBreakdownSheet } from "@/app/invoicing-summary/InvoiceBreakdownSheet";
import { useInvoicingSummary, type JobRow, type Summary } from "@/app/invoicing-summary/summary";

/**
 * BOOKKEEPER — the month's package for the bookkeeper in one place. One row per
 * invoice: client and job, links, cost, note, and a button that opens
 * the Invoicing page's bills-and-labor sheet for that job and month.
 *
 * It reads the Invoicing page's month (useInvoicingSummary) and changes nothing
 * of its own: notes and the email draft go through the Invoicing routes, and a
 * bill or time entry is edited in its own pop-up. Opens on the month Invoicing
 * opens on.
 */

const MONTH_COUNT = 18;

type InvoiceRef = Omit<PackageJobInvoice, "status"> & { status?: InvoiceStatus | string | null };

const PILL_TITLE: Record<string, string> = {
  sheet: "Tracking Sheet",
  folder: "Drive folder",
};

/** One link as a quiet button: opens in the app or on another site. */
function LinkPill({ link, title }: { link: PackageLink; title: string }) {
  return link.external ? (
    <a href={link.url} target="_blank" rel="noreferrer" className={btn("ghost", "sm")}>
      {title} ↗
    </a>
  ) : (
    <Link href={link.url} className={btn("ghost", "sm")}>
      {title}
    </Link>
  );
}

/** One row per invoice: who and what, the links, the cost and the job's bills and labor. */
function InvoiceRow({
  job,
  invoice,
  ym,
  all,
  onChanged,
}: {
  job: JobRow;
  invoice: InvoiceRef | null;
  ym: string;
  all: JobRow[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const note = job.note.trim();
  const invKey = invoice ? `invoice:${invoice.number || invoice.id}` : "";
  const links = jobPackageLinks(job, ym, all).filter((l) => l.key !== "app" && (!l.key.startsWith("invoice:") || l.key === invKey));
  const st = invoice && typeof invoice.status === "object" && invoice.status ? invoice.status : job.status;
  const state = invoice && st ? PAYMENT_LABEL[st.payment] : "";
  const qbo = invoice && st && !invoice.warranty ? (st.inQbo ? "In QuickBooks" : "Not in QuickBooks yet") : "";
  const label = invoice
    ? [`#${invoice.number || "—"}`, invoice.warranty ? "Warranty record" : invoice.name || "Invoice", state, qbo]
        .filter(Boolean)
        .join(" · ")
    : "No client invoice yet";
  const cost = invoice && (invoice.cost ?? 0) > 0 ? (invoice.cost as number) : job.cost;
  const client = job.customerLabel || job.customer;
  const hours = job.laborHours ? `${Math.round(job.laborHours * 10) / 10} hrs` : "no labor";

  // A tap on the row opens the sheet; a tap on a link or button does its own thing.
  const openFromRow = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("a, button")) return;
    if (window.getSelection()?.toString()) return;
    setOpen(true);
  };

  return (
    <>
      <div
        onClick={openFromRow}
        className="flex cursor-pointer flex-col gap-2 border-b border-line-soft px-3 py-3 transition last:border-b-0 hover:bg-accent/5 dark:hover:bg-white/5 pad:flex-row pad:items-center pad:gap-4"
      >
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold tracking-tight">
            {client} · {job.jobLabel}
          </div>
          <div className="truncate text-[12px] text-neutral-500 dark:text-neutral-400">{label}</div>
          {note && (
            <div className="mt-1 line-clamp-2 whitespace-pre-line text-[12px] text-neutral-600 dark:text-neutral-300">{note}</div>
          )}
        </div>
        <div className="-mx-2 flex flex-wrap items-center gap-x-1 pad:mx-0 pad:w-72 pad:shrink-0">
          {links.map((l) => (
            <LinkPill key={l.key} link={l} title={l.key.startsWith("invoice:") ? "JobTread invoice" : (PILL_TITLE[l.key] ?? l.title)} />
          ))}
        </div>
        <div className="flex items-center justify-between gap-3 pad:shrink-0 pad:justify-end">
          <div className="text-sm font-semibold tabular-nums">{money(cost)}</div>
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Bills &amp; labor ({job.billCount} · {hours})
          </Button>
        </div>
      </div>
      <InvoiceBreakdownSheet
        open={open}
        onClose={() => setOpen(false)}
        jobId={job.jtJobId}
        ym={ym}
        heading={job.jobLabel}
        client={client}
        invoice={label}
        monthName={monthLabel(ym)}
        summary={
          <div className="flex justify-between gap-3 text-sm tabular-nums">
            <span>Bills {money(job.bills)}</span>
            <span>Labor {money(job.labor)}</span>
            <span className="font-semibold">Cost {money(job.cost)}</span>
          </div>
        }
        onChanged={onChanged}
      />
    </>
  );
}

export function Bookkeeper() {
  const { can } = useAccess();
  // The page reads the Invoicing month and the Tracking Sheets lists; admin and
  // office hold both. Anyone else is told, not shown a page of errors.
  if (!can("invoicing-summary") || !can("recode")) {
    return (
      <EmptyState>
        This page needs access to Invoicing and Tracking Sheets. Ask the office manager to turn them on for you.
      </EmptyState>
    );
  }
  return <BookkeeperPage />;
}

function BookkeeperPage() {
  const [ym, setYm] = useState("");

  const months = useMemo(() => billingMonths(MONTH_COUNT), []);
  const { data, setData, loading, error, load: loadSummary } = useInvoicingSummary();
  const [live, setLive] = useState(false);
  // The month asked for last: a live read for a month the office has moved off is dropped.
  const asked = useRef("");

  /** Re-reads the month live from JobTread behind the page; a failure keeps the figures shown. */
  const liveRead = useCallback(
    async (period: string) => {
      setLive(true);
      try {
        const res = await fetch(`/api/invoicing-summary?ym=${encodeURIComponent(period)}&refresh=1`, { cache: "no-store" });
        const body = await res.json();
        if (res.ok && asked.current === period) setData(body as Summary);
      } catch {
        /* the saved figures stay */
      } finally {
        if (asked.current === period) setLive(false);
      }
    },
    [setData],
  );

  // Opens on the saved figures (fast), then brings them up to date behind the page.
  const load = useCallback(
    async (period: string) => {
      asked.current = period;
      const body = await loadSummary(period);
      if (!body) return;
      asked.current = body.periodKey;
      setYm(body.periodKey);
      void liveRead(body.periodKey);
    },
    [loadSummary, liveRead],
  );

  // Mount only: with no month in the address, the route answers for the month
  // the office is invoicing, the same as the Invoicing page.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load(urlYm());
  }, [load]);

  const onPickMonth = (next: string) => {
    setYm(next);
    setUrlParam("ym", next);
    void load(next);
  };

  // A bill or time entry was edited in a sheet: re-read behind it.
  const reread = useCallback(() => void liveRead(ym), [liveRead, ym]);

  const jobs = useMemo(() => emailJobs(data?.jobs ?? []), [data]);

  const readAt = data?.computedAt
    ? new Date(data.computedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : "";

  // Each job once: a job on two invoices has one cost for the month.
  const totalCost = jobs.reduce((n, j) => n + j.cost, 0);

  const cards = useMemo<{ job: JobRow; invoice: InvoiceRef | null }[]>(
    () =>
      [...jobs]
        .sort((x, y) => (x.customerLabel || x.customer).localeCompare(y.customerLabel || y.customer) || x.jobLabel.localeCompare(y.jobLabel))
        .flatMap((j): { job: JobRow; invoice: InvoiceRef | null }[] => {
          const list = j.invoices?.length ? j.invoices : jobInvoices(j);
          return list.length ? list.map((iv) => ({ job: j, invoice: iv })) : [{ job: j, invoice: null }];
        }),
    [jobs],
  );

  return (
    <QueuePageTemplate
      wide
      title="Bookkeeper"
      toolbar={
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="w-44 max-w-[50vw]">
              <Select aria-label="Billing month" value={ym} onChange={(e) => onPickMonth(e.target.value)} disabled={loading}>
                {/* The month in force can be older than the picker's 18 months. */}
                {ym && !months.some((m) => m.value === ym) && <option value={ym}>{monthLabel(ym)}</option>}
                {months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
            {data?.docUrl && (
              <a href={data.docUrl} target="_blank" rel="noreferrer" className={btn("secondary", "sm")}>
                Invoicing package ↗
              </a>
            )}
          </div>
          {data && cards.length > 0 && (
            <div className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
              {cards.length} {cards.length === 1 ? "invoice" : "invoices"} · {money(totalCost)} total cost
              {live ? " · Updating figures…" : readAt ? ` · Figures as of ${readAt}` : ""}
            </div>
          )}
        </div>
      }
      loading={loading}
      error={error}
      empty={!loading && data && jobs.length === 0 ? `Nothing is in ${monthLabel(data.periodKey)}'s package yet.` : null}
    >
      {data && (
        <div className="mx-auto max-w-6xl space-y-4">
          {data.warnings.map((w) => (
            <Banner key={w} tone="warning">
              {w}
            </Banner>
          ))}
          <ListCard>
            {cards.map(({ job, invoice }) => (
              <InvoiceRow
                key={`${job.jtJobId}:${invoice?.id || invoice?.number || "none"}`}
                job={job}
                invoice={invoice}
                ym={data.periodKey}
                all={data.jobs}
                onChanged={reread}
              />
            ))}
          </ListCard>
        </div>
      )}
    </QueuePageTemplate>
  );
}
