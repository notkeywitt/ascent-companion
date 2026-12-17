"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { JtLink } from "@/components/JtLink";
import { BILL_STRIPE_COLOR, billInvoiceState } from "@/lib/billInvoiceState";
import { billPaidState, driveMainWindowToDoc, money } from "@/components/BillingSummary";
import {
  Banner,
  Card,
  Chip,
  EmptyState,
  Loading,
  SectionLabel,
  Segmented,
  Select,
} from "@/components/ui";
import { FilterIconButton, SortIconButton } from "@/components/FilterSortButtons";
import { Sheet } from "@/components/Sheet";
import { SplitGrid } from "@/components/SplitGrid";
import { BillPopup } from "./BillPopup";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import { billingMonths } from "@/lib/billingMonths";
import {
  DraftCodingPanel,
  useBillEditor,
  useIsWide,
  type Selection,
} from "./DraftWorkbench";
import { CoiDot } from "@/components/CoiDot";
import { AllLabor } from "./AllLabor";
import { useHandwriting } from "./useHandwriting";
import { useAccess } from "@/components/AccessProvider";
import { InvoiceDriftTag } from "@/components/InvoiceDriftTag";
import { useInvoiceDrift } from "@/lib/useInvoiceDrift";

/**
 * Tracking Sheets with NO job selected — every vendor bill issued in the
 * selected month, across ALL jobs, as one flat list (newest first). It replaces
 * the per-job roster here: the office asked to see the month's bills themselves,
 * not a list of jobs to drill into.
 *
 * From the `xl` breakpoint up this becomes a two-pane workbench — the list on
 * the left, the selected bill's own coding card on the right — the needs-coding
 * queue's panels (DraftWorkbench.tsx), reused as-is, without its budget rail.
 * Below `xl` a row instead opens the bill's own full page.
 *
 * GROUP BY JOB (the default, owner 2026-11-10) cuts the month into one folded
 * pane per job. GROUP BY VENDOR does the same per vendor — how you check a
 * vendor's month against the statement they sent. None is newest first.
 *
 * The month's LABOR sits above the bills (AllLabor), as it does on a job's
 * board. The filter set drives it too: Show picks bills, expenses or labor;
 * Group cuts labor by job, by employee (for Vendor), or not at all.
 */

interface AllBill {
  id: string;
  vendor: string;
  cost: number;
  issueDate: string;
  createdAt: string;
  status: string;
  invoiced: boolean;
  /** The bill's 88 80 00 sales-tax line — inside `cost`, out of TO BE INVOICED. */
  tax: number;
  /** The bill's 88 90 00 warranty-work lines — inside `cost`, out of TO BE INVOICED. */
  warranty?: number;
  /** On any non-denied customer invoice, draft included, and whether this
   *  bill's job has an invoice for the month at all. `onInvoice` feeds the
   *  stripe (billInvoiceState). */
  onInvoice: boolean;
  monthInvoiceExists: boolean;
  /** Paid-in-QuickBooks figures JobTread computes — read as a pair, see billPaidState. */
  amountPaid: number;
  balance: number;
  /** Filed as an Expense (already paid out of pocket / on a card) rather than a
   *  Bill Ascent still owes — the document's own name in JobTread. */
  isExpense: boolean;
  needsReview: boolean;
  /** The bill-detail card's "reviewed" toggle — coding looked at and done. */
  reviewed: boolean;
  jobId: string;
  jobName: string;
  customerName: string;
}

/** How the month is cut up. "none" is the plain newest-first list. */
type GroupBy = "none" | "vendor" | "job";

/** Two filters over the same month, each "all" by default. `paid` reads
 *  billPaidState, so "unpaid" keeps a PART-paid bill — money is still owed on
 *  it. `kind` reads the document's Bill/Expense name. */
type PaidFilter = "all" | "paid" | "unpaid";
type KindFilter = "all" | "bill" | "expense" | "labor";

/** Remembered per device: grouping is a way of READING the month, not a filter
 *  on it, so whoever reconciles by vendor does it every month. */
const GROUP_KEY = "allbills.groupBy.v2";

const jobLabel = (b: AllBill) =>
  [b.customerName, b.jobName].filter(Boolean).join(" — ") || "no job";

/** Sunset Builders Supply, matched the same way the job board does (`/sunset/i`
 *  on the vendor name) — its high invoice count is noise, so it folds into its
 *  own collapsible pane here too. */
const isSunsetVendor = (vendor: string) => /sunset/i.test(vendor);

/** "2026-08-14" or "2026-08-14T09:…Z" → "Aug 14". Takes the date part only, as
 *  plain Y-M-D — no timezone shift. */
const shortDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso || "—";
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

/** What a picker gets back when a bill is tapped. */
export interface PickedBill {
  id: string;
  vendor: string;
  cost: number;
  issueDate: string;
  jobId: string;
}

/**
 * PICK MODE — the same list, used to choose bills (a note's linked bills,
 * src/components/NotesPanel.tsx). No coding workbench and no bill pop-up: a tap
 * ticks or unticks the bill. `jobId` narrows the month to one job. `endpoint`
 * is the route to read, because the page holding the picker may not hold the
 * Tracking Sheets view this list's own route is gated by.
 */
export interface BillPick {
  endpoint: string;
  jobId?: string;
  picked: Set<string>;
  onToggle: (b: PickedBill) => void;
}

/**
 * ONE JOB'S MONTH, inside a sheet (Invoice Status's breakdown): the same rows,
 * and the same bill pop-up on a tap at every width, but only this job's bills —
 * no labor above them, no tools card, no coding panel beside them.
 * `onChanged` runs when the pop-up closes, so the page behind can re-read its
 * totals; `onStats` reports the count and cost of what the list shows.
 */
export interface BillScope {
  /** One job's bills; left out, the whole month for every job (the Bookkeeper page). */
  jobId?: string;
  /** Where the month is read from, in place of Tracking Sheets' own route. */
  endpoint?: string;
  /** A bill shows and opens nothing: no pop-up, no edit (the Bookkeeper page). */
  readOnly?: boolean;
  onChanged?: () => void;
  onStats?: (count: number, total: number) => void;
}

/** The month's bills, all jobs. The billing month picker is the page's (AllJobs). */
export function AllBills({
  ym,
  pick,
  scope,
  toolsLead,
  toolsExtra,
}: {
  ym: string;
  pick?: BillPick;
  scope?: BillScope;
  /** The Jobs page's all-jobs actions (Month actions, Add note), at the left of the tools row. */
  toolsLead?: React.ReactNode;
  /** Whatever opens under that row (the month actions' buttons). */
  toolsExtra?: React.ReactNode;
}) {
  const [bills, setBills] = useState<AllBill[] | null>(null);
  // The ✍ chip: bills whose invoice is handwritten — ./useHandwriting
  const handwritten = useHandwriting((bills ?? []).map((b) => b.id));
  // Bills that no longer match their draft client invoice (src/lib/invoiceDrift.ts).
  const access = useAccess();
  const drift = useInvoiceDrift(access.can("bill-manage") && (access.role === "admin" || access.role === "office"));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Sunset folds into its own collapsible pane, collapsed by default — same as
  // the per-job board.
  const [sunsetOpen, setSunsetOpen] = useState(false);
  // Below xl a bill opens in a popup over the list — no page change. `reload`
  // re-reads the month when it closes (the popup saves straight to JobTread).
  const [popupId, setPopupId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // A re-read after the popup closes keeps the list on screen (and the scroll).
  const quietReload = useRef(false);

  // By job unless this device chose otherwise (owner, 2026-11-10). The key is
  // v2 so a choice saved before Job existed does not override the new default.
  const [groupBy, setGroupBy] = useState<GroupBy>(scope ? "none" : "job");
  // Not remembered per device, unlike the grouping: a filter HIDES bills, and a
  // month that silently opens short is how one gets missed.
  const [paidFilter, setPaidFilter] = useState<PaidFilter>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  // The Tools card's filter and group panels start folded; its icons open them.
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  // Read in an effect, not in the initial state: this page is server-rendered
  // too, and a first render that read `window` would disagree with the HTML.
  useEffect(() => {
    if (scope) return;
    try {
      const saved = localStorage.getItem(GROUP_KEY);
      if (saved === "vendor" || saved === "none") setGroupBy(saved);
    } catch {
      /* private mode — start ungrouped */
    }
  }, []);

  const pickGroupBy = useCallback((next: GroupBy) => {
    setGroupBy(next);
    try {
      localStorage.setItem(GROUP_KEY, next);
    } catch {
      /* nothing to do — the grouping still holds for this visit */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const [y, m] = ym.split("-");
    if (!quietReload.current) setLoading(true);
    quietReload.current = false;
    setError("");
    // Always show the whole month: draft, uninvoiced, and already-invoiced bills
    // alike, each tagged with its state below.
    fetch(
      `${pick?.endpoint ?? scope?.endpoint ?? "/api/trackingsheet/all-bills"}?year=${y}&month=${Number(m)}&includeDrafts=1&includeInvoiced=1`,
    )
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        if (j.error) setError(j.error);
        else setBills((j.bills ?? []) as AllBill[]);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // The endpoint is fixed for a picker's life; a new one is a new picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ym, reload]);

  /**
   * The month after both filters — EVERY list, count, total and pane below
   * reads this, not `bills`, so the figures always describe what is on screen.
   */
  const shown = useMemo(() => {
    let out = bills ?? [];
    if (pick?.jobId) out = out.filter((b) => b.jobId === pick.jobId);
    if (scope?.jobId) out = out.filter((b) => b.jobId === scope.jobId);
    if (kindFilter === "labor") return [];
    if (kindFilter !== "all") out = out.filter((b) => b.isExpense === (kindFilter === "expense"));
    if (paidFilter !== "all") {
      out = out.filter((b) => (billPaidState(b) === "paid") === (paidFilter === "paid"));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills, kindFilter, paidFilter, pick?.jobId, scope?.jobId]);

  const onStats = scope?.onStats;
  useEffect(() => {
    if (bills) onStats?.(shown.length, shown.reduce((s, b) => s + b.cost, 0));
  }, [bills, shown, onStats]);

  // The headline figure is what's still TO BE INVOICED this month, so it stays
  // stable as the list grows: an already-invoiced bill is done, and a draft
  // isn't invoiceable until it's approved — JobTread won't pull either onto a
  // customer invoice. So only committed, uninvoiced bills (the ones tagged
  // "uninvoiced") count toward it, even though the list shows every bill.
  //
  // Each bill counts NET OF ITS SALES TAX. A bill's cost carries its 88 80 00
  // line, and that tax is recorded for QuickBooks only — the client is never
  // billed the tax Ascent paid, so it is not money to be invoiced.
  const toBeInvoiced = useMemo(
    () =>
      shown
        .filter((b) => !b.invoiced && b.status !== "draft")
        .reduce((s, b) => s + b.cost - (b.tax ?? 0) - (b.warranty ?? 0), 0),
    [shown],
  );
  const monthLabel = billingMonths(15).find((o) => o.value === ym)?.label ?? ym;

  // The list split in two, same as the job board: everything else in the main
  // list, Sunset in its own collapsible pane at the bottom.
  const nonSunsetBills = useMemo(() => shown.filter((b) => !isSunsetVendor(b.vendor)), [shown]);
  const sunsetBills = useMemo(() => shown.filter((b) => isSunsetVendor(b.vendor)), [shown]);

  /**
   * The same bills cut by vendor — one pane each, alphabetical, because you
   * come here knowing the vendor's name and scan for it. Sunset keeps no
   * special case: grouping by vendor already puts its bills behind one
   * heading, which is all its own pane below does.
   */
  const vendorGroups = useMemo(() => {
    if (groupBy === "none") return [];
    const map = new Map<string, AllBill[]>();
    for (const b of shown) {
      const key = groupBy === "job" ? jobLabel(b) : b.vendor.trim() || "No vendor";
      const list = map.get(key);
      if (list) list.push(b);
      else map.set(key, [b]);
    }
    return [...map.entries()]
      .map(([vendor, list]) => ({ vendor, bills: list }))
      .sort((a, b) => a.vendor.localeCompare(b.vendor));
  }, [shown, groupBy]);

  /**
   * Which vendor panes are SHUT. EVERY pane starts shut: grouped by vendor the
   * month reads as a list of vendors with counts and totals, and you open the
   * one you came for. Each new month re-seeds the set.
   */
  const [closedVendors, setClosedVendors] = useState<Set<string>>(new Set());
  useEffect(() => {
    setClosedVendors(new Set(vendorGroups.map((g) => g.vendor)));
  }, [vendorGroups]);

  const toggleVendor = (vendor: string) =>
    setClosedVendors((prev) => {
      const next = new Set(prev);
      if (next.has(vendor)) next.delete(vendor);
      else next.add(vendor);
      return next;
    });

  // ---- the coding workbench (xl and up) ------------------------------------

  // A scoped list has no coding panel beside it: a tap always opens the pop-up.
  const wide = useIsWide() && !scope;
  const [selId, setSelId] = useState("");

  // Visual order — main list then the Sunset pane, or vendor by vendor when
  // grouped — so ‹ Prev / Next › steps the same way the eye reads the page.
  const orderedBills = useMemo(
    () =>
      groupBy !== "none"
        ? vendorGroups.flatMap((g) => g.bills)
        : [...nonSunsetBills, ...sunsetBills],
    [groupBy, vendorGroups, nonSunsetBills, sunsetBills],
  );
  const selIdx = orderedBills.findIndex((b) => b.id === selId);
  const selBill = selIdx >= 0 ? orderedBills[selIdx] : null;
  const sel: Selection | null = selBill
    ? { docId: selBill.id, jobId: selBill.jobId, label: selBill.vendor, jobName: jobLabel(selBill) }
    : null;

  const editor = useBillEditor(sel);

  // The panel's edits are staged in the browser until Save — but they are now
  // also autosaved and offered back on return, so the prompt is a reminder that
  // JobTread hasn't got them yet, not a warning that they're about to go.
  useUnsavedChanges(
    editor.changeCount > 0,
    "This bill has unsaved coding changes. They'll be saved and offered back when you return — leave now?",
  );

  // A month change loads a whole new list — the old selection no longer applies.
  useEffect(() => {
    setSelId("");
  }, [ym]);

  /**
   * Move the panel to another bill. No longer a decision: the outgoing bill's
   * unsaved coding is saved under its own key and offered straight back when it
   * is reopened (src/lib/codingDraft.ts), so stepping down the list costs
   * nothing and the old "discard them?" prompt would now be a lie.
   */
  const select = useCallback(
    (id: string) => {
      if (id === selId) return;
      setSelId(id);
      const b = orderedBills.find((x) => x.id === id);
      if (b) driveMainWindowToDoc(b.jobId, b.id);
    },
    [selId, orderedBills],
  );

  const step = (delta: number) => {
    if (selIdx < 0) return;
    const next = orderedBills[selIdx + delta];
    if (next) select(next.id);
  };

  /** The bill was re-filed onto another job — JobTread deleted and recreated
   *  it elsewhere, so this row is stale. */
  const dropBill = useCallback((docId: string) => {
    setBills((prev) => (prev ? prev.filter((b) => b.id !== docId) : prev));
  }, []);

  // Land on the first bill so the workbench opens ready to work, rather than
  // with an empty panel. Desktop only, and once per month load.
  const didAutoSelect = useRef(false);
  useEffect(() => {
    didAutoSelect.current = false;
  }, [ym]);
  useEffect(() => {
    if (pick || !wide || didAutoSelect.current || orderedBills.length === 0) return;
    didAutoSelect.current = true;
    setSelId(orderedBills[0].id);
  }, [pick, wide, orderedBills]);

  // A filter can hide the bill the panel is on. Fall back to the first bill
  // still listed, so the panel never codes a bill that is off screen.
  useEffect(() => {
    if (!selId || orderedBills.some((b) => b.id === selId)) return;
    setSelId(orderedBills[0]?.id ?? "");
  }, [orderedBills, selId]);

  // One bill's card — shared by the main list and the Sunset pane. From `xl`
  // up, tapping a bill SELECTS it (the coding panel is on screen); below that
  // it's a plain link to the bill's own page, same as before.
  const renderBillCard = (b: AllBill) => {
    const ticked = !!pick?.picked.has(b.id);
    const active = pick ? ticked : wide && b.id === selId;
    const paid = billPaidState(b);
    const stripe = billInvoiceState({ ...b, paid: paid === "paid" });
    const body = (
      <>
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm font-semibold">{b.vendor}<CoiDot vendor={b.vendor} /></span>
          <span className="shrink-0 text-base font-semibold tabular-nums">{money(b.cost)}</span>
        </span>
        <span className="mt-0.5 block truncate text-xs text-neutral-500 dark:text-neutral-400">
          {jobLabel(b)}
          {b.createdAt ? ` · added ${shortDate(b.createdAt)}` : ""}
        </span>
        <span className="mt-1.5 flex flex-wrap gap-1.5 empty:mt-0">
          {/* Leads the row and rendered in red — a flagged bill is the one the
              office needs to act on, so it must be impossible to miss. */}
          {b.needsReview && (
            <Chip
              tone="danger"
              title="Flagged for a billing correction — open the bill to see the note"
            >
              ⚑ Needs review
            </Chip>
          )}
          {handwritten.has(b.id) && (
            <Chip tone="warning" title="Handwritten invoice — check every amount against the scan">
              ✍ Handwritten
            </Chip>
          )}
          <InvoiceDriftTag mark={drift.marks.bills[b.id]} />
          {b.status === "draft" && <Chip tone="neutral">draft</Chip>}
          {b.invoiced ? (
            <Chip tone="info" title="Already on a customer invoice — read-only">
              invoiced
            </Chip>
          ) : (
            b.status !== "draft" && (
              <Chip tone="neutral" title="Not yet on a customer invoice">
                uninvoiced
              </Chip>
            )
          )}
          {/* Paid = money recorded against the bill in QuickBooks. It is a
              different axis from "invoiced" (what the CLIENT has been billed),
              so both chips can sit on one row. */}
          {paid === "paid" && (
            <Chip
              tone="success"
              title={`Paid in full — ${money(b.amountPaid)} recorded in QuickBooks`}
            >
              ✓ paid
            </Chip>
          )}
          {paid === "partial" && (
            <Chip
              tone="warning"
              title={`${money(b.amountPaid)} paid · ${money(b.balance)} still owed`}
            >
              part paid
            </Chip>
          )}
        </span>
      </>
    );

    return (
      <li key={b.id} id={`allbills-row-${b.id}`}>
        <Card
          pad={false}
          className={`flex items-stretch overflow-hidden ${
            active
              ? "ring-2 ring-accent"
              : b.needsReview
                ? "ring-2 ring-red-400 dark:ring-red-500/70"
                : ""
          }`}
        >
          {/* Invoicing lifecycle as an edge stripe, same colours as the job
              board (billInvoiceState): wide yellow = needs review, light
              blue = approved, blue = on an invoice but not paid, green =
              on an invoice and paid. */}
          <span
            aria-hidden
            className={`shrink-0 ${stripe === "needs-review" ? "w-[5px]" : "w-[3px]"} ${
              BILL_STRIPE_COLOR[stripe]
            }`}
          />
          {pick ? (
            <button
              type="button"
              onClick={() =>
                pick.onToggle({ id: b.id, vendor: b.vendor, cost: b.cost, issueDate: b.issueDate, jobId: b.jobId })
              }
              aria-pressed={ticked}
              className="min-w-0 flex-1 p-3 text-left transition hover:bg-accent/5 dark:hover:bg-white/5"
            >
              {ticked && (
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-accent">
                  ✓ Linked
                </span>
              )}
              {body}
            </button>
          ) : scope?.readOnly ? (
            <div className="min-w-0 flex-1 p-3">{body}</div>
          ) : wide ? (
            <button
              type="button"
              onClick={() => select(b.id)}
              aria-current={active ? "true" : undefined}
              className="min-w-0 flex-1 p-3 text-left transition hover:bg-accent/5 dark:hover:bg-white/5"
            >
              {body}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                driveMainWindowToDoc(b.jobId, b.id);
                setPopupId(b.id);
              }}
              className="min-w-0 flex-1 p-3 text-left transition hover:bg-accent/5 dark:hover:bg-white/5"
            >
              {body}
            </button>
          )}
          <span className="flex shrink-0 items-start border-l border-line-soft">
            <JtLink
              href={`https://app.jobtread.com/jobs/${b.jobId}/documents/${b.id}`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-xs font-semibold text-neutral-500 transition hover:text-accent dark:text-neutral-400"
            >
              JT ↗
            </JtLink>
          </span>
        </Card>
      </li>
    );
  };

  /**
   * One folded pane of bills — the Sunset fold in the ungrouped list, and every
   * vendor's pane in the grouped one. One shape, one definition.
   */
  const renderPane = (opts: {
    title: string;
    bills: AllBill[];
    open: boolean;
    onToggle: () => void;
    className?: string;
  }) => {
    const total = opts.bills.reduce((s, b) => s + b.cost, 0);
    return (
      <Card key={opts.title} pad={false} className={`overflow-hidden ${opts.className ?? ""}`}>
        <button
          type="button"
          onClick={opts.onToggle}
          aria-expanded={opts.open}
          className="flex w-full items-baseline justify-between gap-2 px-3 py-3 text-left transition hover:bg-accent/5 dark:hover:bg-white/5 lg:py-2"
        >
          <span className="min-w-0 truncate text-sm font-semibold">
            <span
              aria-hidden
              className={`mr-1.5 inline-block text-[9px] text-neutral-500 transition-transform dark:text-neutral-400 ${
                opts.open ? "rotate-90" : ""
              }`}
            >
              ▶
            </span>
            {opts.title} ({opts.bills.length} bill{opts.bills.length === 1 ? "" : "s"})
          </span>
          <span className="shrink-0 text-sm font-semibold tabular-nums">{money(total)}</span>
        </button>
        {opts.open && (
          <ul className="space-y-2 border-t border-line-soft bg-neutral-50 p-2 dark:bg-ink-raised/50">
            {opts.bills.map(renderBillCard)}
          </ul>
        )}
      </Card>
    );
  };

  // The list scrolls inside itself beside the coding panel; in a sheet the sheet scrolls.
  const scrollCls = scope ? "" : "xl:-mx-1 xl:max-h-[calc(100dvh-13rem)] xl:overflow-y-auto xl:px-1 xl:py-1";

  // The list itself — the page's middle column, and the whole of a picker.
  const listSection = (
          <section className="min-w-0">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <SectionLabel>
                {`${shown.length} bill${shown.length === 1 ? "" : "s"}`} · {money(toBeInvoiced)} to
                invoice
              </SectionLabel>
              {!toolsLead && (
                <span className="shrink-0 text-xs text-neutral-500 dark:text-neutral-400">
                  {monthLabel} · {pick?.jobId || scope?.jobId ? "this job" : "all jobs"}
                </span>
              )}
            </div>

            {/* THE TOOLS CARD, the same as a picked job's (owner, 2026-12-13): a
                Filter icon (Show, Paid) and a Group icon over the labor and
                bills, each opening its panel under the row. */}
            {((bills ?? []).length > 0 || toolsLead) && !scope && (
              <Card pad={false} className="mb-2 overflow-hidden">
                <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-3 py-2">
                  {toolsLead}
                  <span className="mr-auto" aria-hidden />
                  {(bills ?? []).length > 0 && (
                    <>
                      <FilterIconButton
                        open={filterOpen}
                        onClick={() => setFilterOpen(true)}
                        label="Filter bills and labor"
                        count={(kindFilter !== "all" ? 1 : 0) + (paidFilter !== "all" ? 1 : 0)}
                      />
                      <SortIconButton
                        open={sortOpen}
                        onClick={() => setSortOpen(true)}
                        label="Group bills and labor"
                      />
                    </>
                  )}
                </div>
                {toolsExtra}
              </Card>
            )}
            <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title="Filters" expandable={false}>
              <div className="space-y-3 p-4">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                    Show
                  </span>
                  <Select aria-label="Show" value={kindFilter} onChange={(e) => setKindFilter(e.target.value as KindFilter)}>
                    <option value="all">All</option>
                    <option value="bill">Bills (money still owed the vendor)</option>
                    <option value="expense">Expenses (already paid)</option>
                    {!pick && <option value="labor">Labor</option>}
                  </Select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                    Paid
                  </span>
                  <Select aria-label="Paid" value={paidFilter} onChange={(e) => setPaidFilter(e.target.value as PaidFilter)}>
                    <option value="all">All</option>
                    <option value="paid">Paid in full</option>
                    <option value="unpaid">Unpaid (part-paid included)</option>
                  </Select>
                </label>
              </div>
            </Sheet>
            <Sheet open={sortOpen} onClose={() => setSortOpen(false)} title="Group by" expandable={false}>
              <div className="p-4">
                <Segmented
                  label="Group by"
                  size="md"
                  fill
                  value={groupBy}
                  onChange={pickGroupBy}
                  options={[
                    { value: "none", label: "None" },
                    { value: "vendor", label: "Vendor" },
                    { value: "job", label: "Job" },
                  ]}
                />
              </div>
            </Sheet>

            {/* The month's labor, every job — above the bills, as on a job's
                board. Hidden when Show picks bills or expenses only. */}
            {!pick && !scope && (kindFilter === "all" || kindFilter === "labor") && (
              <AllLabor ym={ym} groupBy={groupBy} />
            )}

            {kindFilter === "labor" ? null : shown.length === 0 ? (
              <EmptyState>
                {scope?.jobId
                  ? "No bills attached to this invoice."
                  : (bills ?? []).length === 0
                  ? `No bills issued in ${monthLabel}.`
                  : `No bills in ${monthLabel} match these filters.`}
              </EmptyState>
            ) : groupBy !== "none" ? (
              /* One pane per vendor or job, alphabetical. Same scroll-inside-itself
                 list as below, so the two docked columns stay put. */
              <div className={`space-y-2 ${scrollCls}`}>
                {vendorGroups.map((g) =>
                  renderPane({
                    title: g.vendor,
                    bills: g.bills,
                    open: !closedVendors.has(g.vendor),
                    onToggle: () => toggleVendor(g.vendor),
                  }),
                )}
              </div>
            ) : (
              <>
                {/* The list scrolls inside itself on the workbench layout, so
                    the two docked side columns stay put while you work down
                    the month. */}
                {nonSunsetBills.length > 0 && (
                  <ul className={`space-y-2 ${scrollCls}`}>
                    {nonSunsetBills.map(renderBillCard)}
                  </ul>
                )}

                {/* Sunset folded into its own collapsible pane, same treatment
                    as the per-job board: pushed to the bottom, collapsed by
                    default, with a count and total. */}
                {sunsetBills.length > 0 &&
                  renderPane({
                    title: "Sunset",
                    bills: sunsetBills,
                    open: sunsetOpen,
                    onToggle: () => setSunsetOpen((v) => !v),
                    className: "mt-2",
                  })}
              </>
            )}
          </section>
  );

  return (
    <>

      {error && (
        <Banner tone="error" className="mb-4">
          {error}
        </Banner>
      )}

      {loading && <Loading label="Loading this month’s bills…" />}

      {!loading && !error && (pick || scope) && listSection}

      {!loading && !error && !pick && !scope && (
        // One column on a phone (the list alone), bills | Coding from xl. No
        // budget column with no job picked (owner, 2026-12-10): the first
        // panel is closed to nothing, but stays in the grid so the other two
        // keep their tracks (SplitGrid). `self-start` is what lets a sticky
        // grid item scroll within its row instead of stretching to the row's
        // height.
        <SplitGrid hideFirst>
          <div className="hidden xl:block" />

          {listSection}

          <section className="hidden min-w-0 xl:block xl:sticky sticky-below-header xl:self-start">
            <DraftCodingPanel
              editor={editor}
              sel={sel}
              position={selIdx + 1}
              count={orderedBills.length}
              onPrev={() => step(-1)}
              onNext={() => step(1)}
              onBillMoved={dropBill}
            />
          </section>
        </SplitGrid>
      )}

      {popupId &&
        (() => {
          const i = orderedBills.findIndex((x) => x.id === popupId);
          const pb = i >= 0 ? orderedBills[i] : bills?.find((x) => x.id === popupId);
          if (!pb) return null;
          const open = (id: string) => {
            const nb = orderedBills.find((x) => x.id === id);
            if (nb) driveMainWindowToDoc(nb.jobId, nb.id);
            setPopupId(id);
          };
          return (
            <BillPopup
              key={pb.id}
              sel={{ docId: pb.id, jobId: pb.jobId, label: pb.vendor, jobName: jobLabel(pb) }}
              fullPageHref={`/bill/${pb.id}?jobId=${encodeURIComponent(pb.jobId)}`}
              nav={
                i >= 0
                  ? {
                      position: i + 1,
                      count: orderedBills.length,
                      onPrev: () => i > 0 && open(orderedBills[i - 1].id),
                      onNext: () => i < orderedBills.length - 1 && open(orderedBills[i + 1].id),
                    }
                  : undefined
              }
              onClose={() => {
                setPopupId(null);
                quietReload.current = true;
                setReload((n) => n + 1);
                scope?.onChanged?.();
              }}
            />
          );
        })()}
    </>
  );
}
