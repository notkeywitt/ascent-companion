"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAccess } from "@/components/AccessProvider";
import { PackageEmailButton, PackageEmailNotes, PackageEmailResult, usePackageEmail } from "@/components/PackageEmail";
import { QueuePageTemplate } from "@/components/templates";
import {
  Banner,
  btn,
  Button,
  Card,
  EmptyState,
  Select,
} from "@/components/ui";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import { emailJobs, isInvoiced, jobPackageLinks, packageLinksText, type PackageLink } from "@/lib/bookkeeperLinks";
import { PAYMENT_LABEL, type InvoiceStatus } from "@/lib/invoiceStatus";
import { jobInvoices, type PackageJobInvoice } from "@/lib/packageInvoices";
import { money } from "@/lib/money";
import { setUrlParam, urlYm } from "@/lib/urlParam";
import { InvoiceBreakdownSheet } from "@/app/invoicing-summary/InvoiceBreakdownSheet";
import { useInvoicingSummary, type JobRow } from "@/app/invoicing-summary/summary";

/**
 * BOOKKEEPER — the month's package for the bookkeeper in one place. One card per
 * invoice: client and job, cost, note, compact links, and a button that opens
 * the Invoicing page's bills-and-labor sheet for that job and month.
 *
 * It reads the Invoicing page's month (useInvoicingSummary) and changes nothing
 * of its own: notes and the email draft go through the Invoicing routes, and a
 * bill or time entry is edited in its own pop-up. Opens on the month Invoicing
 * opens on.
 */

const MONTH_COUNT = 18;

/** Copy to the clipboard; the older way for a page the browser calls insecure. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch {
      /* nothing more to try */
    }
    document.body.removeChild(ta);
  }
}

/** A Copy button that says "Copied" for a moment. */
function CopyAction({ text, label, size = "xs" }: { text: string; label: string; size?: "xs" | "sm" }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (
    <Button
      variant={size === "sm" ? "secondary" : "ghost"}
      size={size}
      aria-label={`Copy ${label}`}
      onClick={async () => {
        await copyText(text);
        setDone(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? "Copied ✓" : size === "sm" ? "Copy all links" : "Copy"}
    </Button>
  );
}

type InvoiceRef = Omit<PackageJobInvoice, "status"> & { status?: InvoiceStatus | string | null };

const PILL_TITLE: Record<string, string> = {
  app: "Job in the app",
  sheet: "Tracking Sheet",
  folder: "Drive folder",
};

/** One link as a small pill: opens in the app or on another site. */
function LinkPill({ link, title }: { link: PackageLink; title: string }) {
  return link.external ? (
    <a href={link.url} target="_blank" rel="noreferrer" className={btn("secondary", "xs")}>
      {title} ↗
    </a>
  ) : (
    <Link href={link.url} className={btn("secondary", "xs")}>
      {title}
    </Link>
  );
}

/** One card per invoice: who and what, the cost, the note, the links, and the job's bills and labor. */
function InvoiceCard({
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
  const links = jobPackageLinks(job, ym, all).filter((l) => !l.key.startsWith("invoice:") || l.key === invKey);
  const st = invoice && typeof invoice.status === "object" && invoice.status ? invoice.status : job.status;
  const state = invoice && st ? PAYMENT_LABEL[st.payment] : "";
  const label = invoice
    ? [`#${invoice.number || "—"}`, invoice.warranty ? "Warranty record" : invoice.name || "Invoice", state]
        .filter(Boolean)
        .join(" · ")
    : "No client invoice yet";
  const cost = invoice && (invoice.cost ?? 0) > 0 ? (invoice.cost as number) : job.cost;
  const client = job.customerLabel || job.customer;
  return (
    <Card className="flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">
            {client} · {job.jobLabel}
          </div>
          <div className="truncate text-xs text-neutral-500 dark:text-neutral-400">{label}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">Cost total</div>
          <div className="text-sm font-semibold tabular-nums">{money(cost)}</div>
        </div>
      </div>
      {note && (
        <div className="whitespace-pre-line rounded-control border border-line-soft bg-ink-raised px-2.5 py-1.5 text-[12px] text-neutral-600 dark:text-neutral-300">
          {note}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {links.map((l) => (
          <LinkPill key={l.key} link={l} title={l.key.startsWith("invoice:") ? "JobTread invoice" : (PILL_TITLE[l.key] ?? l.title)} />
        ))}
        <Button size="xs" className="ml-auto" onClick={() => setOpen(true)}>
          Bills &amp; labor ({job.billCount} bills · {job.laborHours ? `${Math.round(job.laborHours * 10) / 10} hrs` : "no labor"})
        </Button>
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
    </Card>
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
  const email = usePackageEmail(ym);
  const [notesOpen, setNotesOpen] = useState(false);
  const [saveError, setSaveError] = useState("");

  const months = useMemo(() => billingMonths(MONTH_COUNT), []);
  const { data, setData, loading, error, load: loadSummary } = useInvoicingSummary();
  const load = useCallback(
    async (period: string, refresh = false) => {
      const body = await loadSummary(period, refresh);
      if (body) setYm(body.periodKey);
    },
    [loadSummary],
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

  // A note edit changes the email: ask again when the notes card closes.
  const { recheck: recheckEmail } = email;
  const notesWereOpen = useRef(false);
  useEffect(() => {
    if (!notesOpen && notesWereOpen.current) recheckEmail();
    notesWereOpen.current = notesOpen;
  }, [notesOpen, recheckEmail]);

  const patchJob = (jobId: string, patch: Partial<JobRow>) =>
    setData((d) => (d ? { ...d, jobs: d.jobs.map((j) => (j.jtJobId === jobId ? { ...j, ...patch } : j)) } : d));

  /** Saves one job's note for the email; false when it did not save. */
  const saveNote = async (jobId: string, note: string): Promise<boolean> => {
    if (!data) return false;
    setSaveError("");
    try {
      const res = await fetch("/api/invoicing-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "save", ym: data.periodKey, jobId, note }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      return true;
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "That note did not save.");
      return false;
    }
  };

  const jobs = useMemo(() => emailJobs(data?.jobs ?? []), [data]);
  const notInvoiced = jobs.filter((j) => !isInvoiced(j)).length;
  const month = ym ? monthLabel(ym) : "";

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
      subtitle={`${month || "The month"}'s package for the bookkeeper, one card per invoice`}
      action={
        data ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CopyAction
              size="sm"
              label="every link in the package"
              text={packageLinksText(`${data.docTitle} - links`, data.jobs, data.periodKey)}
            />
            <PackageEmailButton email={email} ym={ym} onOpen={() => setNotesOpen(true)} label="Draft package email" />
          </div>
        ) : undefined
      }
      toolbar={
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
          <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load(ym, true)}>
            Refresh figures
          </Button>
        </div>
      }
      loading={loading}
      error={error}
      empty={!loading && data && jobs.length === 0 ? `Nothing is in ${monthLabel(data.periodKey)}'s package yet.` : null}
    >
      {data && (
        <div className="space-y-4">
          {data.warnings.map((w) => (
            <Banner key={w} tone="warning">
              {w}
            </Banner>
          ))}
          {saveError && <Banner tone="error">{saveError}</Banner>}
          <PackageEmailResult email={email} />

          <Card className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs tabular-nums text-neutral-500">
              {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
              {notInvoiced > 0 && <> · {notInvoiced} with no invoice yet</>}
            </span>
            {data.docUrl && (
              <a href={data.docUrl} target="_blank" rel="noreferrer" className={btn("secondary", "xs")}>
                Invoicing package ↗
              </a>
            )}
            <Link href={`/invoicing-summary?ym=${data.periodKey}`} className={btn("secondary", "xs")}>
              Invoicing page
            </Link>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {cards.map(({ job, invoice }) => (
              <InvoiceCard
                key={`${job.jtJobId}:${invoice?.id || invoice?.number || "none"}`}
                job={job}
                invoice={invoice}
                ym={data.periodKey}
                all={data.jobs}
                onChanged={recheckEmail}
              />
            ))}
          </div>

          {notesOpen && (
            <PackageEmailNotes
              ym={ym}
              jobs={jobs}
              running={email.running}
              onPatch={(id, note) => patchJob(id, { note })}
              onSave={saveNote}
              onDraft={async () => {
                await email.run();
                setNotesOpen(false);
              }}
              onClose={() => setNotesOpen(false)}
            />
          )}

        </div>
      )}
    </QueuePageTemplate>
  );
}
