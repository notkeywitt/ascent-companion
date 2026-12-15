"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Sheet } from "@/components/Sheet";
import { Button, Segmented } from "@/components/ui";
import { money } from "@/lib/money";
import { AllBills } from "@/app/trackingsheet/AllBills";
import { AllLabor } from "@/app/trackingsheet/AllLabor";
import { laborOptions, type TimeEntryRow } from "@/app/trackingsheet/TimeCodingCard";
import type { BudgetLeaf, Entry } from "@/app/labor/JobCard";
import { EntryPanel, type EntryPatch } from "@/app/labor/EntryPanel";

/**
 * INVOICE STATUS — a card's bills and labor, one tap away. The SAME bill rows
 * and bill pop-up as the Tracking Sheets month list (AllBills), and the SAME
 * labor cards and time-entry edit panel as the Labor page (AllLabor, EntryPanel),
 * narrowed to this job's month. Closing a pop-up lands back on this sheet, and
 * a save re-reads the page's figures (`onChanged`).
 *
 * The job's month is the unit: a job billed on two invoices shows the same
 * month's bills and labor under either, because JobTread does not say which
 * invoice a bill or a day of time went on.
 */

type Tab = "all" | "bills" | "labor";

/** One time entry, in the Labor page's own edit panel, over the sheet. */
function EntryPopup({
  entry,
  onClose,
  onSaved,
}: {
  entry: Entry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [leaves, setLeaves] = useState<BudgetLeaf[] | null>(null);
  const [patch, setPatch] = useState<EntryPatch>({});
  useEffect(() => {
    let alive = true;
    fetch(`/api/time-entry?jobId=${encodeURIComponent(entry.jobId)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => alive && setLeaves((b.budget ?? []) as BudgetLeaf[]))
      .catch(() => alive && setLeaves([]));
    return () => {
      alive = false;
    };
  }, [entry.jobId]);
  const options = useMemo(() => laborOptions(leaves ?? [], [entry.costItemId]), [leaves, entry.costItemId]);
  const row: TimeEntryRow = { ...entry, minutes: Math.round(entry.hours * 60) };
  return (
    <Dialog
      label="Edit time entry"
      bare
      onClose={() => {
        if (!Object.keys(patch).length || window.confirm("This time entry has unsaved changes. Leave anyway?")) onClose();
      }}
    >
      {/* `writes` only greys the Save button; the route itself refuses (and says
          so) when saving to JobTread is off. */}
      <EntryPanel
        entry={row}
        jobId={entry.jobId}
        codeOptions={options}
        writes
        patch={patch}
        onStage={setPatch}
        onSaved={onSaved}
        onClose={onClose}
      />
    </Dialog>
  );
}

export function InvoiceBreakdownSheet({
  open,
  onClose,
  jobId,
  ym,
  heading,
  client,
  invoice,
  monthName,
  summary,
  connect,
  onChanged,
  readOnly,
}: {
  open: boolean;
  onClose: () => void;
  jobId: string;
  ym: string;
  heading: string;
  client: string;
  /** "#7 · Monthly Statement" */
  invoice: string;
  monthName: string;
  /** The card's own figure strip (App cost, On JT invoice, Still to invoice). */
  summary: React.ReactNode;
  /** The card's "Connect bills and labor" button, when it shows one. */
  connect?: React.ReactNode;
  /** A bill or time entry was edited: re-read the page behind. */
  onChanged: () => void;
  /** Look only (the Bookkeeper page): a bill or time entry opens nothing, and
   *  the month is read from these routes instead of Tracking Sheets'. */
  readOnly?: { bills: string; labor: string };
}) {
  const [tab, setTab] = useState<Tab>("all");
  const [bills, setBills] = useState<{ n: number; total: number } | null>(null);
  const [labor, setLabor] = useState<{ n: number; total: number } | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [laborReload, setLaborReload] = useState(0);
  const onBillStats = useCallback((n: number, total: number) => setBills({ n, total }), []);
  const onLaborStats = useCallback((n: number, total: number) => setLabor({ n, total }), []);
  const scopeBills = useMemo(
    () =>
      readOnly
        ? { jobId, endpoint: readOnly.bills, readOnly: true, onStats: onBillStats }
        : { jobId, onChanged, onStats: onBillStats },
    [jobId, onChanged, onBillStats, readOnly],
  );
  const scopeLabor = useMemo(
    () =>
      readOnly
        ? { jobId, endpoint: readOnly.labor, readOnly: true, reload: 0, onStats: onLaborStats }
        : { jobId, reload: laborReload, onOpenEntry: setEntry, onStats: onLaborStats },
    [jobId, laborReload, onLaborStats, readOnly],
  );
  const tag = (label: string, s: { n: number; total: number } | null) => (s ? `${label} (${s.n})` : label);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      label={`${heading}, bills and labor`}
      className="pad:!max-w-xl xl:!max-w-2xl"
      title={
        <span className="block min-w-0">
          <span className="block truncate">{heading}</span>
          <span className="block truncate text-xs font-normal text-neutral-500 dark:text-neutral-400">
            {[client, invoice, monthName].filter(Boolean).join(" · ")}
          </span>
        </span>
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-3 pb-2">
        {summary}
        {connect && !readOnly && (
          <div className="rounded-card border border-line-soft bg-neutral-50 p-2.5 dark:bg-ink-raised/50">
            <p className="mb-1.5 text-xs text-neutral-500 dark:text-neutral-400">
              This invoice may be missing its links to the month’s bills and labor.
            </p>
            {connect}
          </div>
        )}
        <Segmented
          label="Show"
          fill
          value={tab}
          onChange={setTab}
          options={[
            { value: "all", label: "All" },
            { value: "bills", label: tag("Bills", bills) },
            { value: "labor", label: tag("Labor", labor) },
          ]}
        />
        {tab !== "labor" && (
          <section aria-label="Bills">
            <div className="mb-1.5 flex items-baseline justify-between text-sm font-semibold">
              <span>Bills</span>
              {bills && <span className="tabular-nums">{money(bills.total)}</span>}
            </div>
            <AllBills ym={ym} scope={scopeBills} />
          </section>
        )}
        {/* Kept mounted behind the Bills tab so its count is known up front. */}
        <section aria-label="Labor" className={tab === "bills" ? "hidden" : ""}>
          <div className="mb-1.5 flex items-baseline justify-between text-sm font-semibold">
            <span>Labor (time entries)</span>
            {labor && <span className="tabular-nums">{money(labor.total)}</span>}
          </div>
          <AllLabor ym={ym} groupBy="job" scope={scopeLabor} />
        </section>
      </div>
      {entry && !readOnly && (
        <EntryPopup
          key={entry.id}
          entry={entry}
          onClose={() => setEntry(null)}
          onSaved={() => {
            setEntry(null);
            setLaborReload((n) => n + 1);
            onChanged();
          }}
        />
      )}
    </Sheet>
  );
}
