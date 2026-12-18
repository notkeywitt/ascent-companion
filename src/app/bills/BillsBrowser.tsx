"use client";

import { APPROVE_SEND, APPROVE_SEND_NOTE, approveSendConfirm, approveSendTitle } from "@/lib/approveCopy";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BillView, prefetchBill } from "@/app/bill/[docId]/BillView";
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  FilterChip,
  IconButton,
  Input,
  ListCard,
  ListRow,
  Loading,
  SectionHeading,
  SectionLabel,
  Segmented,
  Select,
  SplitView,
  Toggle,
} from "@/components/ui";
import { billMatches, groupBills, type BillGroupBy, type BillSort } from "./billGroups";
import { money } from "@/lib/money";
import { billPaidState } from "@/lib/billPaid";
import { billingMonths } from "@/lib/billingMonths";
import { clearTouchedBills, touchedBillCount } from "@/lib/billTouch";
import { confirmLeaveIfDirty } from "@/lib/useUnsavedChanges";
import { CoiDot } from "@/components/CoiDot";
import { JobPicker } from "@/components/JobPicker";
import { useAccess } from "@/components/AccessProvider";
import { toast } from "@/components/Toast";
import { InvoiceDriftTag } from "@/components/InvoiceDriftTag";
import { useInvoiceDrift } from "@/lib/useInvoiceDrift";

/**
 * Bills — the draft bills waiting to be coded, newest first, with the open
 * bill's summary in a panel beside the list (SplitView).
 *
 * The list is every draft bill (/api/coding-queue).
 * The panel IS the bill page (BillView, embedded): the same coding, Save,
 * actions drawer and ‹ prev / next ›. The selected bill rides in the URL
 * (?docId=…) so Back and a shared link keep it.
 *
 * Gated by the "bills" view in src/lib/views.ts. /api/coding-queue rides the
 * "recode" gate, so a person needs both — office and admin hold both by default.
 */

interface Draft {
  id: string;
  jobId?: string;
  jobName?: string;
  customerName?: string;
  /** "Bill" or "Expense" — the document's own name in JobTread. */
  name?: string;
  /** What Approve sends a draft as. A Sunset draft goes as a Bill even when named Expense. */
  approvesAs?: "Bill" | "Credit" | "Expense";
  fromName?: string;
  /** JobTread sends the document number as a whole number. */
  number?: string | number;
  externalId?: string;
  cost?: number;
  issueDate?: string;
  /** JobTread status: draft, pending or approved. */
  status?: string;
  /** Marked reviewed in the coding card (companion-local, /api/coding-queue). */
  reviewed?: boolean;
  /** JobTread's paid figures (from QuickBooks); read with billPaidState. */
  amountPaid?: number;
  balance?: number;
}

/** Filed as an Expense; a draft by what Approve will send it as. */
const isExpense = (b: Draft) => (b.approvesAs ? b.approvesAs === "Expense" : b.name === "Expense");

/** Bills dated before this day never show in the list (the owner's call, 2026-11-19). */
const FIRST_DAY = "2026-09-01";
const MONTH_OPTIONS = billingMonths().filter((m) => m.value >= FIRST_DAY.slice(0, 7));

/** The Ascent - Electrical job: the customer is Ascent, the job is Electrical. */
const isAscentElectrical = (b: Draft) =>
  /\bascent\b/i.test(b.customerName ?? "") && /electrical/i.test(b.jobName ?? "");

/** "2026-10-19" → "Oct 19, 2026". */
const dateLabel = (d?: string) => {
  if (!d) return "";
  const dt = new Date(d + "T00:00:00");
  return Number.isNaN(dt.getTime())
    ? d
    : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

export function BillsBrowser() {
  const search = useSearchParams();
  const openId = search.get("docId") ?? "";

  const [bills, setBills] = useState<Draft[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<BillSort>("date");
  const [groupBy, setGroupBy] = useState<BillGroupBy>("vendor");
  // Which bills to list. Drafts (the coding queue) is the default; the others
  // are read-only views of bills that were already approved.
  const [status, setStatus] = useState<"draft" | "pending" | "approved" | "all">("draft");
  const [showReviewed, setShowReviewed] = useState(true);
  // Paid in full per JobTread, or not (a part-paid bill counts as not paid).
  const [paid, setPaid] = useState<"all" | "paid" | "unpaid">("all");
  // Bills and Expenses on the Ascent - Electrical job, Sunset and every other vendor.
  const [showElectrical, setShowElectrical] = useState(true);
  // Flips the sort's natural direction (and the order of the groups).
  const [reverse, setReverse] = useState(false);
  // The Tracking Sheet's filters: one job, and Bills vs Expenses.
  const [jobId, setJobId] = useState("");
  const [kind, setKind] = useState<"all" | "bill" | "expense">("bill");
  // Billing month filter ("" = every month) and the bills ticked for a bulk change.
  const [ym, setYm] = useState(MONTH_OPTIONS[0]?.value ?? "");
  // One issue date ("" = any), picked from a drop-down of the dates on the list.
  const [day, setDay] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [marking, setMarking] = useState(false);
  // Groups the office folded shut (by group key). Every group starts open.
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const toggleFold = (key: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const access = useAccess();
  const canApprove = access.can("bill-approve");
  // Bills that no longer match their draft client invoice (src/lib/invoiceDrift.ts).
  // A job whose bills changed on a reload (saved, approved, voided in the
  // panel) is checked again at once. Office and admin only.
  const drift = useInvoiceDrift(access.can("bill-manage") && (access.role === "admin" || access.role === "office"));
  const prints = useRef<{ status: string; byJob: Map<string, string> } | null>(null);
  useEffect(() => {
    if (!bills) return;
    const byJob = new Map<string, string>();
    for (const b of bills) {
      if (b.jobId) byJob.set(b.jobId, `${byJob.get(b.jobId) ?? ""}${b.id}:${b.cost}:${b.status}:${b.issueDate};`);
    }
    const prev = prints.current;
    prints.current = { status, byJob };
    if (!prev || prev.status !== status) return;
    for (const id of new Set([...prev.byJob.keys(), ...byJob.keys()])) {
      if (prev.byJob.get(id) !== byJob.get(id)) void drift.recheck(id);
    }
  }, [bills]); // eslint-disable-line react-hooks/exhaustive-deps
  // The filter and sort panels start folded; the icons open them.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approveMsg, setApproveMsg] = useState("");

  // Re-read the list when a bill was written in the panel (saved, approved,
  // voided) — an approved bill is no longer a draft and leaves the list.
  const loadList = () =>
    fetch(`/api/coding-queue${status === "draft" ? "" : `?status=${status}`}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((j) =>
        j.error ? setError(String(j.error)) : setBills(Array.isArray(j.bills) ? j.bills : []),
      )
      .catch((e) => setError(e instanceof Error ? e.message : "Network error"));
  useEffect(() => {
    setBills(null);
    setPicked(new Set());
    loadList();
  }, [status]);
  useEffect(() => {
    if (touchedBillCount() === 0) return;
    clearTouchedBills();
    loadList();
  }, [openId]);

  const q = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      (bills ?? []).filter(
        (b) =>
          (showReviewed || !b.reviewed) &&
          (showElectrical || !isAscentElectrical(b)) &&
          (!b.issueDate || b.issueDate >= FIRST_DAY) &&
          (!ym || (b.issueDate ?? "").slice(0, 7) === ym) &&
          (!day || b.issueDate === day) &&
          (!jobId || b.jobId === jobId) &&
          (kind === "all" || isExpense(b) === (kind === "expense")) &&
          (paid === "all" || (billPaidState(b) === "paid") === (paid === "paid")) &&
          billMatches(b, q),
      ),
    [bills, q, showReviewed, showElectrical, jobId, kind, ym, day, paid],
  );
  // The dates a bill can be picked by: every issue date on the list inside the month filter.
  const dayOptions = useMemo(
    () =>
      [
        ...new Set(
          (bills ?? [])
            .map((b) => b.issueDate ?? "")
            .filter((d) => d >= FIRST_DAY && (!ym || d.slice(0, 7) === ym)),
        ),
      ].sort((a, b) => b.localeCompare(a)),
    [bills, ym],
  );
  // Filters set away from their defaults, shown as a count on the Filter icon.
  const filterCount =
    (jobId ? 1 : 0) +
    (ym !== (MONTH_OPTIONS[0]?.value ?? "") ? 1 : 0) +
    (day ? 1 : 0) +
    (status !== "draft" ? 1 : 0) +
    (kind !== "bill" ? 1 : 0) +
    (paid !== "all" ? 1 : 0) +
    (showReviewed ? 0 : 1) +
    (showElectrical ? 0 : 1);
  const groups = useMemo(
    () => groupBills(shown, sort, groupBy, reverse),
    [shown, sort, groupBy, reverse],
  );

  // Ticked bills that are still on screen. With none ticked, a bulk change
  // applies to everything shown.
  const targets = useMemo(
    () => (picked.size ? shown.filter((b) => picked.has(b.id)) : shown),
    [shown, picked],
  );
  const togglePick = (id: string, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const allPicked = shown.length > 0 && shown.every((b) => picked.has(b.id));

  // Companion-only flag (/api/bill-reviewed) — no JobTread write.
  const markReviewed = async () => {
    setMarking(true);
    setApproveMsg("");
    let ok = 0;
    for (const b of targets) {
      try {
        const r = await fetch("/api/bill-reviewed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: b.id, reviewed: true }),
        });
        if (r.ok) ok++;
      } catch {
        /* counted below */
      }
    }
    setMarking(false);
    if (ok === targets.length) toast(`Marked ${ok} bill${ok === 1 ? "" : "s"} reviewed.`);
    else setApproveMsg(`Marked ${ok} of ${targets.length} reviewed. Try the rest again.`);
    setPicked(new Set());
    await loadList();
  };

  // Same write as the Tracking Sheet's batch Approve: a Bill goes draft →
  // pending, an Expense draft → approved, one /api/bill-status POST each.
  const approveShown = async () => {
    setApproving(true);
    let ok = 0;
    let previewed = false;
    const failures: string[] = [];
    for (const b of targets) {
      try {
        const r = await fetch("/api/bill-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            docId: b.id,
            status: isExpense(b) ? "approved" : "pending",
          }),
        });
        const j = await r.json();
        if (!r.ok || j.error)
          failures.push(`${b.fromName || b.id}: ${j.error ?? "Approve failed"}`);
        else {
          ok++;
          if (j.previewed) previewed = true;
        }
      } catch (e) {
        failures.push(
          `${b.fromName || b.id}: ${e instanceof Error ? e.message : "Request failed"}`,
        );
      }
    }
    setApproving(false);
    setApproveOpen(false);
    const verb = previewed ? "Would approve" : "Approved";
    if (failures.length === 0) toast(`${verb} ${ok} bill${ok === 1 ? "" : "s"}.`);
    else
      setApproveMsg(
        `${verb} ${ok} bill(s), ${failures.length} failed: ${[...new Set(failures)].slice(0, 2).join("; ")}`,
      );
    setPicked(new Set());
    await loadList();
  };

  // A bill opened from far down the page: bring the page up so the bill's title
  // sits just under the header.
  useEffect(() => {
    if (!openId) return;
    document
      .getElementById("bill-panel-top")
      ?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [openId]);

  // Going down the list: warm the next few bills (and the one above) in the
  // order shown, one at a time so they never crowd the open bill's own read.
  // A click on one of them then renders from cache.
  useEffect(() => {
    const ordered = groups.flatMap((g) => g.bills);
    const i = ordered.findIndex((b) => b.id === openId);
    const ahead = [...ordered.slice(i + 1, i + 4), ...(i > 0 ? [ordered[i - 1]] : [])];
    let alive = true;
    const t = setTimeout(async () => {
      for (const b of ahead) {
        if (!alive) return;
        await prefetchBill(b.id, b.jobId ?? "");
      }
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [groups, openId]);

  // The selection lives in the URL, so Back closes the panel on a phone.
  const select = (id: string) =>
    confirmLeaveIfDirty() &&
    // The browser's own pushState, not router.push: Next keeps useSearchParams
    // in step with it, and it skips the server round trip a route change costs.
    // ?jobId rides along so the panel reads the bill once, with its job, and
    // hits what the prefetch below cached under the same key.
    window.history.pushState(
      null,
      "",
      id
        ? `/bills?docId=${encodeURIComponent(id)}&jobId=${encodeURIComponent(
            bills?.find((b) => b.id === id)?.jobId ?? "",
          )}`
        : "/bills",
    );

  return (
    <div className="w-full">
      <SplitView
        onClose={() => select("")}
        backLabel="Back to bills"
        detailOwnsBack
        empty="Pick a bill to see it here."
        cols="lg:grid-cols-[22rem_minmax(0,1fr)]"
        detail={
          openId ? (
            <div id="bill-panel-top" className="scroll-mt-20">
              <BillView key={openId} docId={openId} embedded onBack={() => select("")} backLabel="Back to bills" />
            </div>
          ) : null
        }
        list={
          // No page header: the open bill's title is the page's title.
          <div className="space-y-2">
            {!openId && <h1 className="sr-only">Bills</h1>}
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Vendor, job or invoice #"
                  aria-label="Search bills"
                />
              </div>
              <IconButton
                onClick={() => setFiltersOpen((o) => !o)}
                aria-expanded={filtersOpen}
                label="Filter bills"
                className={`relative border ${filtersOpen ? "border-line-strong" : "border-line"}`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 5h18l-7 8v6l-4 2v-8z" />
                </svg>
                {filterCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-pill bg-accent px-1 text-xs font-bold text-accent-fg">
                    {filterCount}
                  </span>
                )}
              </IconButton>
              <IconButton
                onClick={() => setSortOpen((o) => !o)}
                aria-expanded={sortOpen}
                label="Sort and group bills"
                className={`border ${sortOpen ? "border-line-strong" : "border-line"}`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
                </svg>
              </IconButton>
            </div>
            {filtersOpen && (
              <div className="space-y-2 rounded-control border border-line p-2">
                <JobPicker
                  value={jobId}
                  onChange={setJobId}
                  allDescription="Draft bills across every job"
                  showPhaseFilter
                />
                <Select
                  value={ym}
                  onChange={(e) => {
                    setYm(e.target.value);
                    setDay("");
                  }}
                  aria-label="Billing month"
                >
                  <option value="">All months (September 2026 on)</option>
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
                <Select value={day} onChange={(e) => setDay(e.target.value)} aria-label="Date">
                  <option value="">Any date</option>
                  {dayOptions.map((d) => (
                    <option key={d} value={d}>
                      {dateLabel(d)}
                    </option>
                  ))}
                </Select>
                <div className="flex flex-wrap items-center gap-2">
                  <SectionLabel className="shrink-0">Status</SectionLabel>
                  {(
                    [
                      ["draft", "Draft"],
                      ["pending", "Pending"],
                      ["approved", "Approved"],
                      ["all", "All"],
                    ] as const
                  ).map(([v, label]) => (
                    <FilterChip key={v} on={status === v} onClick={() => setStatus(v)}>
                      {label}
                    </FilterChip>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SectionLabel className="shrink-0">Show</SectionLabel>
                  <FilterChip on={kind === "all"} onClick={() => setKind("all")}>
                    All
                  </FilterChip>
                  <FilterChip
                    on={kind === "bill"}
                    onClick={() => setKind("bill")}
                    title="Filed as a Bill — money Ascent still owes the vendor"
                  >
                    Bills
                  </FilterChip>
                  <FilterChip
                    on={kind === "expense"}
                    onClick={() => setKind("expense")}
                    title="Filed as an Expense — already paid, on a card or out of pocket"
                  >
                    Expenses
                  </FilterChip>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SectionLabel className="shrink-0">Paid</SectionLabel>
                  {(
                    [
                      ["all", "All"],
                      ["paid", "Paid"],
                      ["unpaid", "Not paid"],
                    ] as const
                  ).map(([v, label]) => (
                    <FilterChip
                      key={v}
                      on={paid === v}
                      onClick={() => setPaid(v)}
                      title={v === "all" ? undefined : "As JobTread reports it, from QuickBooks. A part-paid bill counts as not paid."}
                    >
                      {label}
                    </FilterChip>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Toggle checked={showReviewed} onChange={setShowReviewed} label="Show reviewed" />
                  <Toggle
                    checked={showElectrical}
                    onChange={setShowElectrical}
                    label="Show Ascent - Electrical"
                  />
                </div>
              </div>
            )}
            {sortOpen && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-2">
                <Segmented<BillSort>
                  label="Sort bills"
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: "date", label: "Date" },
                    { value: "name", label: "Vendor" },
                    { value: "job", label: "Job" },
                    { value: "amount", label: "Amount" },
                  ]}
                />
                <Button
                  variant="secondary"
                  onClick={() => setReverse((r) => !r)}
                  aria-pressed={reverse}
                  title="Reverse the sort order"
                  className="min-h-11"
                >
                  {reverse ? "Reversed ↑" : "Normal ↓"}
                </Button>
                <Segmented<BillGroupBy>
                  label="Group bills"
                  value={groupBy}
                  onChange={setGroupBy}
                  options={[
                    { value: "none", label: "All" },
                    { value: "job", label: "Job" },
                    { value: "vendor", label: "Vendor" },
                    { value: "month", label: "Month" },
                    { value: "code", label: "To code" },
                  ]}
                />
              </div>
            )}
            {shown.length > 0 && (
              <div className="flex min-h-11 items-center justify-between gap-2">
                <Checkbox
                  label={picked.size ? `${targets.length} selected` : "Select all"}
                  checked={allPicked}
                  onChange={(e) =>
                    setPicked(e.target.checked ? new Set(shown.map((b) => b.id)) : new Set())
                  }
                />
                {picked.size > 0 && (
                  <Button
                    variant="secondary"
                    className="min-h-11"
                    onClick={() => setPicked(new Set())}
                  >
                    Clear
                  </Button>
                )}
              </div>
            )}
            {status === "draft" && picked.size > 0 && (
              <Button
                variant="secondary"
                className="min-h-11 w-full"
                onClick={markReviewed}
                disabled={marking || approving}
              >
                {marking ? "Marking…" : `Mark ${targets.length} reviewed`}
              </Button>
            )}
            {canApprove && status === "draft" && (
              <Button
                className="min-h-11 w-full"
                onClick={() => {
                  setApproveMsg("");
                  setApproveOpen(true);
                }}
                disabled={targets.length === 0 || approving || marking}
              >
                {picked.size ? `${APPROVE_SEND}: selected` : APPROVE_SEND}
                {targets.length > 0 ? ` (${targets.length})` : ""}
              </Button>
            )}
            {approveMsg && <Banner tone="error">{approveMsg}</Banner>}
            {error && <p className="text-sm text-danger">{error}</p>}
            {!bills && !error && <Loading label="Loading bills…" />}
            {bills && (
              <div className="space-y-4 pt-2">
                {shown.length === 0 ? (
                  <EmptyState>
                    {q
                      ? `Nothing matches “${query.trim()}”.`
                      : bills.length > 0
                        ? "Every bill here is reviewed. Turn on Show reviewed to see them."
                        : status === "draft"
                          ? "No bills waiting to be coded."
                          : "No bills with this status."}
                  </EmptyState>
                ) : (
                  // Sunset bills are always one group, at the foot (billGroups.ts).
                  groups.map((g) => (
                    <div key={g.key} className="space-y-2">
                      <SectionHeading onToggle={() => toggleFold(g.key)} open={!folded.has(g.key)}>
                        {`${g.title} · ${g.bills.length}`}
                      </SectionHeading>
                      {!folded.has(g.key) && (
                        <ListCard>
                          {g.bills.map((b) => (
                            <div
                              key={b.id}
                              className="flex items-center border-b border-line-soft last:border-b-0"
                            >
                              <Checkbox
                                aria-label={`Select ${b.fromName || "bill"}`}
                                className="shrink-0 py-4 pl-3"
                                checked={picked.has(b.id)}
                                onChange={(e) => togglePick(b.id, e.target.checked)}
                              />
                              <div className="min-w-0 flex-1">
                                <ListRow
                                  className="!border-b-0"
                                  onClick={() => select(b.id)}
                                  selected={b.id === openId}
                                  label={
                                    <>
                                      {b.fromName || "Unknown vendor"}
                                      <CoiDot vendor={b.fromName} />
                                    </>
                                  }
                                  desc={[
                                    groupBy === "job" && g.title !== "Sunset"
                                      ? ""
                                      : b.jobName || "No job",
                                    dateLabel(b.issueDate),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  trailing={
                                    <span className="text-right">
                                      {typeof b.cost === "number" && (
                                        <span className="block text-sm font-semibold tabular-nums">
                                          {money(b.cost)}
                                        </span>
                                      )}
                                      {status === "all" && b.status && b.status !== "draft" && (
                                        <span className="block text-[11px] font-semibold capitalize text-neutral-500">
                                          {b.status}
                                        </span>
                                      )}
                                      {billPaidState(b) === "paid" && (
                                        <span className="block text-[11px] font-semibold text-ok">
                                          ✓ Paid
                                        </span>
                                      )}
                                      {billPaidState(b) === "partial" && (
                                        <span className="block text-[11px] font-semibold text-warn">
                                          Part paid
                                        </span>
                                      )}
                                      {b.reviewed && (
                                        <span className="block text-[11px] font-semibold text-ok">
                                          ✓ Reviewed
                                        </span>
                                      )}
                                      <InvoiceDriftTag mark={drift.marks.bills[b.id]} className="mt-0.5" />
                                    </span>
                                  }
                                />
                              </div>
                            </div>
                          ))}
                        </ListCard>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        }
      />
      {approveOpen && (
        <Dialog
          busy={approving}
          onClose={() => setApproveOpen(false)}
          title={approveSendTitle(targets.length)}
          description={`Bills move to Pending (approved for payment); Expenses move straight to Approved (paid). ${APPROVE_SEND_NOTE}`}
          footer={
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                variant="secondary"
                className="min-h-11 w-full"
                onClick={() => setApproveOpen(false)}
                disabled={approving}
              >
                Cancel
              </Button>
              <Button
                className="min-h-11 w-full"
                onClick={approveShown}
                disabled={approving || targets.length === 0}
              >
                {approving
                  ? "Approving…"
                  : approveSendConfirm(targets.length)}
              </Button>
            </div>
          }
        >
          <ul className="space-y-2">
            {targets.map((b) => (
              <li
                key={b.id}
                className="flex items-baseline justify-between gap-3 rounded-control border border-line px-3 py-2.5 text-sm"
              >
                <span className="min-w-0 truncate font-medium">
                  {b.fromName || "Unknown vendor"}
                </span>
                <span className="shrink-0 tabular-nums">
                  {typeof b.cost === "number" ? money(b.cost) : ""}
                </span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}
