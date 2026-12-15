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
  CountBadge,
  EmptyState,
  ListCard,
  ListRow,
  SectionHeading,
  Segmented,
  Select,
} from "@/components/ui";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import { emailJobs, isInvoiced, jobPackageLinks, packageLinksText, type PackageLink } from "@/lib/bookkeeperLinks";
import { money } from "@/lib/money";
import { setUrlParam, urlYm } from "@/lib/urlParam";
import { AllBills } from "@/app/trackingsheet/AllBills";
import { AllLabor } from "@/app/trackingsheet/AllLabor";
import { EntryPopup } from "@/app/invoicing-summary/InvoiceBreakdownSheet";
import { useInvoicingSummary, type JobRow } from "@/app/invoicing-summary/summary";
import type { Entry } from "@/app/labor/JobCard";

/**
 * BOOKKEEPER — the month's package for the bookkeeper in one place (desktop and
 * iPad). On the left: every link the "Invoicing email" puts in the email, job by
 * job, each one to open or copy, and the email itself one button away. On the
 * right: the month's bills and labor, the SAME lists and pop-ups as Tracking
 * Sheets (AllBills, AllLabor), for every job.
 *
 * It reads the Invoicing page's month (useInvoicingSummary) and changes nothing
 * of its own: notes and the email draft go through the Invoicing routes, and a
 * bill or time entry is edited in its own pop-up. Opens on the month Invoicing
 * opens on.
 */

const MONTH_COUNT = 18;

type Show = "all" | "bills" | "labor";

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

/** One link: its name and a line of what it is, then Open and Copy. */
function LinkRow({ link }: { link: PackageLink }) {
  const open = link.external ? (
    <a href={link.url} target="_blank" rel="noreferrer" className={btn("secondary", "xs")}>
      Open ↗
    </a>
  ) : (
    <Link href={link.url} className={btn("secondary", "xs")}>
      Open
    </Link>
  );
  return (
    <ListRow
      label={link.title}
      desc={link.desc}
      chevron={false}
      className="min-h-[48px]"
      trailing={
        <span className="flex shrink-0 items-center gap-1">
          {open}
          <CopyAction text={link.copyUrl} label={`${link.title} link`} />
        </span>
      }
    />
  );
}

function JobLinks({ job, ym, all }: { job: JobRow; ym: string; all: JobRow[] }) {
  const links = jobPackageLinks(job, ym, all);
  const note = job.note.trim();
  return (
    <Card pad={false} className="overflow-hidden">
      <div className="border-b border-line-soft px-3 py-2">
        <div className="truncate text-sm font-semibold tracking-tight">
          {job.customerLabel} - {job.jobLabel}
        </div>
        {note && (
          <div className="mt-0.5 line-clamp-2 whitespace-pre-line text-[12px] text-neutral-500 dark:text-neutral-400">
            {note}
          </div>
        )}
      </div>
      {links.map((l) => (
        <LinkRow key={l.key} link={l} />
      ))}
      {!isInvoiced(job) && (
        <ListRow label="No client invoice yet" desc="The email says so under this job" chevron={false} className="min-h-[48px]" />
      )}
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
  const [show, setShow] = useState<Show>("all");
  const [bills, setBills] = useState<{ n: number; total: number } | null>(null);
  const [labor, setLabor] = useState<{ n: number; total: number } | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [laborReload, setLaborReload] = useState(0);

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
    setBills(null);
    setLabor(null);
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

  const onBillStats = useCallback((n: number, total: number) => setBills({ n, total }), []);
  const onLaborStats = useCallback((n: number, total: number) => setLabor({ n, total }), []);
  const scopeBills = useMemo(() => ({ onChanged: () => recheckEmail(), onStats: onBillStats }), [recheckEmail, onBillStats]);
  const scopeLabor = useMemo(
    () => ({ reload: laborReload, onOpenEntry: setEntry, onStats: onLaborStats }),
    [laborReload, onLaborStats],
  );
  const tag = (label: string, s: { n: number; total: number } | null) => (s ? `${label} (${s.n})` : label);

  return (
    <QueuePageTemplate
      wide
      title="Bookkeeper"
      subtitle={`${month || "The month"}'s package for the bookkeeper, with its bills and labor`}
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
        <div className="space-y-4 xl:grid xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:items-start xl:gap-5 xl:space-y-0">
          {/* ---- Left: every link in the email ---- */}
          <section aria-label="Package links" className="min-w-0 space-y-3">
            {data.warnings.map((w) => (
              <Banner key={w} tone="warning">
                {w}
              </Banner>
            ))}
            {saveError && <Banner tone="error">{saveError}</Banner>}
            <PackageEmailResult email={email} />

            <SectionHeading
              trailing={
                <span className="flex items-center gap-2 text-xs tabular-nums text-neutral-500">
                  {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
                  {notInvoiced > 0 && (
                    <>
                      <CountBadge n={notInvoiced} /> no invoice yet
                    </>
                  )}
                </span>
              }
            >
              Package links
            </SectionHeading>

            <ListCard>
              {data.docUrl && (
                <ListRow
                  label="Invoicing package"
                  desc="The month's written summary of what each client is billed"
                  href={data.docUrl}
                  external
                />
              )}
              <ListRow
                label="Invoicing page"
                desc="Paid or open, emailed or opened, for every job"
                href={`/invoicing-summary?ym=${data.periodKey}`}
              />
              <ListRow
                label="PDFs for each job"
                desc="The tracking sheet PDF and the Invoicing Summary PDF are made and filed in each job's Drive folder when you draft the email"
                wrap
                chevron={false}
              />
            </ListCard>

            <div className="space-y-3 xl:max-h-[calc(100dvh-24rem)] xl:overflow-y-auto xl:pr-1">
              {jobs.map((j) => (
                <JobLinks key={j.jtJobId} job={j} ym={data.periodKey} all={data.jobs} />
              ))}
            </div>
          </section>

          {/* ---- Right: the month's bills and labor ---- */}
          <section aria-label="Bills and labor" className="min-w-0 space-y-3">
            <SectionHeading
              trailing={
                <Segmented
                  label="Show"
                  value={show}
                  onChange={setShow}
                  options={[
                    { value: "all", label: "All" },
                    { value: "bills", label: tag("Bills", bills) },
                    { value: "labor", label: tag("Labor", labor) },
                  ]}
                />
              }
            >
              Bills and labor · {month}
            </SectionHeading>

            <div className={show === "labor" ? "hidden" : ""}>
              <div className="mb-1.5 flex items-baseline justify-between text-sm font-semibold">
                <span>Bills</span>
                {bills && <span className="tabular-nums">{money(bills.total)}</span>}
              </div>
              <AllBills key={`bills-${data.periodKey}`} ym={data.periodKey} scope={scopeBills} />
            </div>

            {/* Kept on the page behind the Bills choice so its count is known up front. */}
            <div className={show === "bills" ? "hidden" : ""}>
              <div className="mb-1.5 flex items-baseline justify-between text-sm font-semibold">
                <span>Labor (time entries)</span>
                {labor && <span className="tabular-nums">{money(labor.total)}</span>}
              </div>
              <AllLabor key={`labor-${data.periodKey}`} ym={data.periodKey} groupBy="job" scope={scopeLabor} />
            </div>
          </section>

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

          {entry && (
            <EntryPopup
              key={entry.id}
              entry={entry}
              onClose={() => setEntry(null)}
              onSaved={() => {
                setEntry(null);
                setLaborReload((n) => n + 1);
                recheckEmail();
              }}
            />
          )}
        </div>
      )}
    </QueuePageTemplate>
  );
}
