"use client";

import { HomeMasthead } from "@/components/HomeMasthead";
import { YearRibbon } from "@/components/YearRibbon";
import { hubPath, parseHubPath } from "@/lib/hubUrl";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { readLaborFocus, type LaborFocus } from "@/app/trackingsheet/findingFocus";

import { useAccess } from "@/components/AccessProvider";
import { JobOverview } from "@/components/HomeJobBoard";
import type { NoteRequest } from "@/components/NotesPanel";
import type { Note, NoteBill } from "@/lib/notes";
import { WORKING_PHASES } from "@/components/JobPicker";
import { JobsHeatPanel } from "@/components/JobsHeatPanel";
import {
  heatScores,
  mergeInternalActivity,
  SHOP_OFFICE_AT,
  SHOP_OFFICE_ID,
  SHOP_OFFICE_NAME,
  type RecentActivity,
} from "@/lib/recentActivity";
import { HeaderTitle } from "@/components/HeaderTitle";
import { Button, Card, EmptyState, Loading, Segmented, Select, Skeleton, Tabs } from "@/components/ui";
import { JobCard } from "@/app/job-board/JobBoardPage";
import { JobFolderButton } from "@/components/JobFolderButton";
import dynamic from "next/dynamic";
import { DraftInvoicingEmail } from "@/components/PackageEmail";
import { CheckForBills } from "@/components/CheckForBills";
import { ApproveAllBills } from "@/components/ApproveAllBills";
import { CreateAllInvoices } from "@/components/CreateAllInvoices";
import { SheetSyncButton } from "@/components/SheetSyncSettings";
import { monthJobRows, monthWarrantyRow, useMonthJobs } from "@/app/trackingsheet/MonthJobDonuts";
import { WARRANTY_SLICE_KEY } from "@/lib/warranty";
import { billingMonths } from "@/lib/billingMonths";
import { confirmLeaveIfDirty } from "@/lib/useUnsavedChanges";
import type { MapJob } from "@/lib/lopezMap";
import { PRECON_PHASES, type JobsPageCard } from "@/lib/jobBoard";
import { money0 } from "@/lib/money";
import { appScrollTo, appScrollY } from "@/lib/appScroll";
import { useInvoiceDrift } from "@/lib/useInvoiceDrift";

import { JobPhotos, JobPlans, useJobFiles } from "./JobFiles";

// The job tabs load when opened (Phase 2 of OVERHAUL_PLAN): Home mounts this
// file with no job picked, and none of these is on screen then.
const LopezMap = dynamic(() => import("@/components/LopezMap").then((m) => m.LopezMap));
const NotesPanel = dynamic(() => import("@/components/NotesPanel").then((m) => m.NotesPanel));
const Board = dynamic(() => import("@/app/trackingsheet/Board").then((m) => m.Board));
const PunchList = dynamic(() => import("./PunchList").then((m) => m.PunchList));
const PreconChecklist = dynamic(() => import("./PreconChecklist").then((m) => m.PreconChecklist));
const JobCloseout = dynamic(() => import("./JobCloseout").then((m) => m.JobCloseout));
const ChangeOrders = dynamic(() => import("@/app/change-orders/ChangeOrders").then((m) => m.ChangeOrders));
const ClientsBrowser = dynamic(() => import("@/app/clients/ClientsBrowser").then((m) => m.ClientsBrowser));
const CustomerPopup = dynamic(() => import("@/app/clients/CustomerPopup").then((m) => m.CustomerPopup));
const BudgetImport = dynamic(() => import("@/app/budget-import/BudgetImport").then((m) => m.BudgetImport));
const Specs = dynamic(() => import("@/app/specs/Specs").then((m) => m.Specs));
const HouseManualPage = dynamic(() => import("@/app/house-manual/HouseManual").then((m) => m.HouseManualPage));
const MonthWork = dynamic(() => import("./MonthWork").then((m) => m.MonthWork));
const InvoiceReview = dynamic(() => import("@/app/invoice-review/InvoiceReview").then((m) => m.InvoiceReview));
const InvoicingSummary = dynamic(() => import("@/app/invoicing-summary/InvoicingSummary").then((m) => m.InvoicingSummary));

/**
 * Jobs — the desktop screen for every job at once (owner, 2026-11-01; the
 * Figma page is "Jobs — header v2" in "Ascent — Jobs Hub (desktop draft)").
 *
 *   • At the top, the header: two cards (owner, 2026-11-01). The jobs list,
 *     by phase, "Customer - Job" A–Z by last name, each with its month total,
 *     under the month picker. Beside it, the picked job's Job Board card with
 *     the Lopez Island map in its top right — or, with no job picked, the
 *     month's totals beside the map. Under them, a row of a picked job's tabs.
 *   • Under the header: no job → Home's "Needs you" queue and to-dos; a job →
 *     the picked tab: Tracking sheet (the job's /trackingsheet, embedded whole
 *     but for its tabs and header), Schedule (the job's overview),
 *     Plans or Photos (the job's JobTread plan sheets and photos), or Punch
 *     List (the final inspection checklist, ticked off per job).
 *
 * A list row or a map dot picks the job; picking it again closes it.
 *
 * Every write is an embedded page's own; the Punch List writes only the
 * companion DB.
 *
 * A caller without Tracking Sheets — field (owner, 2026-11-21: "No dollars")
 * — gets the page with no money: no month totals, rings, ribbon, month picker,
 * Tracking sheet or month actions, and no link out to JobTread — not the
 * card's JT ↗, its schedule line or to-dos, nor a Schedule row (owner,
 * 2026-11-30). Each money read it would make is gated at the route too
 * (src/lib/views.ts), not just hidden.
 */

type HubJob = MapJob & { customer?: string | null };
// "month" is the all-jobs view (no job picked); "checks" and "status" are the
// month's invoice review and invoice status, with or without a job.
type Tab = "sheet" | "rail" | "schedule" | "plans" | "photos" | "precon" | "punch" | "closeout" | "co" | "record" | "budget" | "specs" | "manual" | "month" | "checks" | "status";

/** Ascent's own jobs — customer "Ascent" (Office, Shop, Electrical) — stay out of
 *  the list and the totals: overhead, not client work (owner, 2026-11-01). */
const isAscentOwn = (customer: string | null | undefined) =>
  (customer ?? "").trim().toLowerCase() === "ascent";
const jobLabel = (j: HubJob) => (j.customer ? `${j.customer} - ${j.name}` : j.name);
/**
 * The customer's sort name: the last word ("Kevin Berger" → Berger, "Bill and
 * Denise Dougall-Jackins" → Dougall-Jackins), or a company's first word
 * ("Moon Spring Farm LLC" → Moon). ponytail: a company without a suffix sorts
 * by its last word.
 */
const sortName = (customer: string | null | undefined) => {
  const w = (customer ?? "").trim().split(/\s+/);
  const last = w[w.length - 1] ?? "";
  return (/^(llc|inc|co|corp|ltd)\.?$/i.test(last) ? w[0] : last).toLowerCase();
};

/** The list's phase order: PreCon Budget before PreCon (owner, 2026-11-01). */
const LIST_PHASES = ["Active", "PreCon Budget", "PreCon"];

const caption =
  "text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400";

export function JobsHub({ billingYm = "" }: { billingYm?: string } = {}) {
  const { can, role } = useAccess();
  const canTrackingSheet = can("recode");
  /** Every dollar on this page is a Tracking Sheets figure: no view, no money. */
  const seesMoney = canTrackingSheet;
  /** No link out to JobTread anywhere on the page for a field user (owner, 2026-11-30). */
  const jtLinks = seesMoney && role !== "field";
  const [jobs, setJobs] = useState<HubJob[] | null>(null);
  // The server page passes the billing month, so the month's figures fetch at
  // once instead of after a round trip that only learns it.
  const [defaultYm, setDefaultYm] = useState(billingYm);
  /** The Job Board's cards, by job id — address, number, schedule span, to-dos. */
  const [details, setDetails] = useState<Map<string, JobsPageCard> | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** A labor finding from a link (findingFocus.ts), handed to the board once. */
  const [laborFocus, setLaborFocus] = useState<LaborFocus | null>(null);
  // A link by id (hubHref, /jobs-hub?jobId=): read whenever it changes, since a
  // link from inside this page keeps the page mounted.
  const searchParams = useSearchParams();
  const linkedJobId = searchParams.get("jobId");
  // The whole query, so a link to the open job with a new tab or labor focus is read too.
  const search = searchParams.toString();
  /** The job whose customer the pop-up shows (owner, 2026-11-02). */
  const [customerOf, setCustomerOf] = useState<string | null>(null);
  /** The list row under the pointer: its dot lights on the map meanwhile. */
  const [hoverId, setHoverId] = useState<string | null>(null);
  // A ring slice lit a row the list may have scrolled past: bring it into view.
  useEffect(() => {
    if (hoverId)
      document
        .querySelector(`[data-job="${CSS.escape(hoverId)}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [hoverId]);
  // A link from the rail or a finding may name its tab: /jobs-hub?tab=checks.
  const tabQ = searchParams.get("tab");
  const [tab, setTab] = useState<Tab>(
    tabQ === "checks" || tabQ === "status" ? tabQ : canTrackingSheet ? "sheet" : "schedule",
  );
  // The wide layout (owner, 2026-12-05) is a choice kept in this browser. The page starts on the current layout.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    try {
      setWide(localStorage.getItem("jobsWide") === "1");
    } catch {}
  }, []);
  const pickWide = (on: boolean) => {
    setWide(on);
    try {
      localStorage.setItem("jobsWide", on ? "1" : "0");
    } catch {}
  };
  // The Budget tab only exists in the wide layout.
  useEffect(() => {
    if (!wide && tab === "rail") setTab("sheet");
  }, [wide, tab]);
  /** Where the Tracking sheet draws its to-be-invoiced figure and rings: the
   *  job card, beside the map (owner, 2026-11-01). */
  const [summarySlot, setSummarySlot] = useState<HTMLElement | null>(null);
  // The month card's foot: the sheet sync's result lines land here, under the buttons.
  /** …and the rings' month / job-to-date switch, under the month picker. */
  const [scopeSlot, setScopeSlot] = useState<HTMLElement | null>(null);
  /** …and the rings alone, in the card's own column (owner, 2026-11-06). */
  const [ringsSlot, setRingsSlot] = useState<HTMLElement | null>(null);
  /** …and the sheet's notices (writes off, month closed …), under the card's head. */
  const [alertsSlot, setAlertsSlot] = useState<HTMLElement | null>(null);
  /** The rings' scope. All Time has no month, so the month picker and the
   *  month's Sync hide then (owner, 2026-11-02). A new board starts on This
   *  Month, so a new job or month does too. */
  const [ringScope, setRingScope] = useState<"month" | "job">("month");
  // Jobs whose precon checklist someone has started: their Precon tab stays
  // after the job leaves the PreCon phases.
  const [preconStarted, setPreconStarted] = useState<Set<string>>(new Set());

  // The last 30 days of hours and dollars per job, for the island heat map.
  const [recent, setRecent] = useState<RecentActivity | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/jobs-hub/recent-activity")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: RecentActivity) => alive && setRecent(d))
      // No answer: an empty map that says so, not a spinner that never ends.
      .catch(() => alive && setRecent({ since: "", until: "", days: 30, money: false, jobs: [] }));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/jobs?withPhase=1")
      .then((r) => r.json())
      .then((d) => !cancelled && setJobs(d.error ? [] : (d.jobs ?? [])))
      .catch(() => !cancelled && setJobs([]));
    // The Job Board's cards under this page's own gate (field holds it, not "job-board").
    fetch("/api/jobs-hub/cards")
      .then((r) => r.json())
      .then(
        (d: {
          error?: string;
          active?: JobsPageCard[];
          precon?: JobsPageCard[];
          complete?: JobsPageCard[];
        }) => {
          if (cancelled) return;
          const all = [...(d.active ?? []), ...(d.precon ?? []), ...(d.complete ?? [])];
          setDetails(new Map(all.map((c) => [c.id, c])));
        },
      )
      .catch(() => !cancelled && setDetails(new Map()));
    // Only for the billing month's name: the month the rings open on.
    if (!billingYm && seesMoney)
      fetch("/api/jobs/to-be-invoiced")
        .then((r) => r.json())
        .then((d) => !cancelled && !d?.error && setDefaultYm(d.ym ?? ""))
        .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [billingYm, seesMoney]);

  // The month: the billing month until someone picks another.
  const [pickedYm, setPickedYm] = useState<string | null>(null);
  const ym = pickedYm ?? defaultYm;
  const months = useMemo(() => billingMonths(), []);
  // No outline: it sits in the card's top right corner, a word you can change
  // (owner, 2026-11-01).
  // Raw select, not `Select`: that draws the bordered field this must not have.
  const monthSelect = (
    <select
      aria-label="Month"
      value={ym}
      onChange={(e) => setPickedYm(e.target.value)}
      className="cursor-pointer rounded-inner bg-transparent py-1 text-right text-[13px] font-semibold text-neutral-600 hover:text-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 dark:text-neutral-300"
    >
      {months.map((m) => (
        <option key={m.value} value={m.value}>
          {m.label}
        </option>
      ))}
    </select>
  );
  // Bumped when the open job's figure changes, so the list re-reads the month.
  const [monthRefresh, setMonthRefresh] = useState(0);
  const refreshMonth = useCallback(() => setMonthRefresh((n) => n + 1), []);
  // No month figures without Tracking Sheets: "" asks for none.
  const { jobs: monthJobs } = useMonthJobs(seesMoney ? ym : "", monthRefresh);

  // Jobs whose every bill this month is marked Reviewed (Sunset's included, as
  // are invoiced ones). A job with no bills gets no mark.
  const [allReviewed, setAllReviewed] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!seesMoney || !ym) return;
    let alive = true;
    const [y, m] = ym.split("-");
    fetch(`/api/trackingsheet/all-bills?year=${y}&month=${Number(m)}&includeInvoiced=1`)
      .then((r) => r.json())
      .then((d: { bills?: { jobId: string; reviewed?: boolean }[] }) => {
        if (!alive || !d.bills) return;
        const open = new Set<string>();
        const seen = new Set<string>();
        for (const b of d.bills) {
          seen.add(b.jobId);
          if (!b.reviewed) open.add(b.jobId);
        }
        setAllReviewed(new Set([...seen].filter((id) => !open.has(id))));
      })
      .catch(() => alive && setAllReviewed(new Set()));
    return () => {
      alive = false;
    };
  }, [seesMoney, ym, monthRefresh]);

  // Jobs whose draft client invoice no longer matches its bills and labor
  // (src/lib/invoiceDrift.ts): a ⚠ on the row. Office and admin only.
  const drift = useInvoiceDrift(seesMoney && can("bill-manage") && (role === "admin" || role === "office"));
  const onInvoiceDrift = drift.reload;

  // The open job's board says when its last bill is marked (or unmarked)
  // Reviewed, so the blue check moves without a reload.
  const onAllReviewed = useCallback((jobId: string, all: boolean) => {
    setAllReviewed((prev) => {
      if (prev.has(jobId) === all) return prev;
      const next = new Set(prev);
      if (all) next.add(jobId);
      else next.delete(jobId);
      return next;
    });
  }, []);

  // Each client job's month: bills and labor, sales tax and warranty out.
  const ranked = useMemo(
    () =>
      monthJobs
        ? twoFamilies(monthJobRows(monthJobs.filter((j) => !isAscentOwn(j.customerName))))
        : null,
    [monthJobs],
  );
  const byJob = useMemo(() => new Map((ranked ?? []).map((r) => [r.key, r])), [ranked]);
  // The all-jobs rings: every client job, plus the month's warranty work on
  // those jobs as one grey slice — in the month's total, on no job.
  const ringItems = useMemo(() => {
    if (!ranked || !monthJobs) return ranked;
    const w = monthWarrantyRow(monthJobs.filter((j) => !isAscentOwn(j.customerName)));
    return w ? [...ranked, { ...w, laborColor: w.color }] : ranked;
  }, [ranked, monthJobs]);
  // The list: every working client job, and any other with cost this month.
  const listed = useMemo(
    () =>
      (jobs ?? [])
        .filter(
          (j) =>
            !isAscentOwn(j.customer) && (WORKING_PHASES.includes(j.phase ?? "") || byJob.has(j.id)),
        )
        .sort(
          (a, b) =>
            sortName(a.customer).localeCompare(sortName(b.customer)) ||
            jobLabel(a).localeCompare(jobLabel(b)),
        ),
    [jobs, byJob],
  );
  // Grouped by phase: the working phases in their usual order, then any other
  // phase a job with cost this month is in, A–Z (owner, 2026-11-01).
  const byPhase = useMemo(() => {
    const groups = new Map<string, HubJob[]>();
    for (const j of listed) {
      const p = j.phase || "No phase";
      groups.set(p, [...(groups.get(p) ?? []), j]);
    }
    const rank = (p: string) => {
      const i = LIST_PHASES.indexOf(p);
      return i < 0 ? LIST_PHASES.length : i;
    };
    return [...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
  }, [listed]);

  // The jobs a new note can be tagged with while no job is picked.
  const noteJobs = useMemo(() => listed.map((j) => ({ id: j.id, label: jobLabel(j) })), [listed]);
  const selected = jobs?.find((j) => j.id === selectedId) ?? null;
  /** A linked bill clicked in a note: the board opens it and scrolls to it. */
  const [focusBill, setFocusBill] = useState<{ docId: string; label: string; nonce: number } | null>(null);
  /** Bills the picked job has notes on (bill id → newest note id), for the bill rows' Note link. */
  const [noteDocs, setNoteDocs] = useState<Map<string, number>>(new Map());
  const [noteRequest, setNoteRequest] = useState<NoteRequest | null>(null);
  const onJobNotes = (notes: Note[]) => {
    const m = new Map<string, number>();
    // Newest first, so the first note seen for a bill is its newest.
    for (const n of notes) for (const b of n.bills) if (!m.has(b.docId)) m.set(b.docId, n.id);
    setNoteDocs(m);
  };
  const onBillNote = (bill: { docId: string; label: string }, noteId?: number) => {
    const nonce = Date.now();
    setNoteRequest(
      noteId !== undefined
        ? { nonce, kind: "show", noteId }
        : { nonce, kind: "add", bill: { docId: bill.docId, label: bill.label, jobId: selectedId ?? undefined } },
    );
  };
  const onAddNote = () => setNoteRequest({ nonce: Date.now(), kind: "add" });
  // Go to the bill's job and the note's billing month, on the Tracking sheet
  // tab, and ask the board for the bill. False = this page cannot show it (no
  // Tracking sheet, or a job not in the list), so the link opens normally.
  const openBill = (note: Note, bill: NoteBill): boolean => {
    const jid = bill.jobId || note.jobId;
    if (!canTrackingSheet || !jid || !jobs?.some((j) => j.id === jid)) return false;
    if ((jid !== selectedId || tab !== "sheet") && !confirmLeaveIfDirty()) return true;
    if (note.billingYm) setPickedYm(note.billingYm);
    setSelectedId(jid);
    setTab("sheet");
    setFocusBill({ docId: bill.docId, label: bill.label, nonce: Date.now() });
    return true;
  };
  // A bill link (/bill/<id> sends here as ?bill=<id>&jobId=…): read the bill
  // for its job and billing month, then open it like a note's bill. A bill
  // this page cannot show (no job, no Tracking sheet) goes to its own page.
  const [linkedBill, setLinkedBill] = useState<{ docId: string; jobId: string; ym: string; label: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const docId = q.get("bill");
    if (!docId) return;
    window.history.replaceState(null, "", window.location.pathname);
    // A bill is money: without Tracking Sheets the link opens the page alone.
    if (!seesMoney) return;
    const fallback = () =>
      window.location.replace(
        `/bill/${encodeURIComponent(docId)}?page=1${q.get("jobId") ? `&jobId=${encodeURIComponent(q.get("jobId")!)}` : ""}`,
      );
    fetch(`/api/bill?docId=${encodeURIComponent(docId)}`)
      .then((r) => r.json())
      .then((d: { error?: string; jobId?: string; header?: { issueDate?: string; vendorName?: string; number?: string } }) => {
        if (d.error || !d.jobId) return fallback();
        const label = [d.header?.vendorName, d.header?.number && `#${d.header.number}`].filter(Boolean).join(" ") || "Bill";
        setLinkedBill({ docId, jobId: d.jobId, ym: (d.header?.issueDate ?? "").slice(0, 7), label });
      })
      .catch(fallback);
  }, [seesMoney]);
  useEffect(() => {
    if (!linkedBill || !jobs) return;
    setLinkedBill(null);
    if (!canTrackingSheet || !jobs.some((j) => j.id === linkedBill.jobId)) {
      window.location.replace(`/bill/${encodeURIComponent(linkedBill.docId)}?page=1`);
      return;
    }
    if (/^\d{4}-\d{2}$/.test(linkedBill.ym)) setPickedYm(linkedBill.ym);
    setSelectedId(linkedBill.jobId);
    setTab("sheet");
    setFocusBill({ docId: linkedBill.docId, label: linkedBill.label, nonce: Date.now() });
  }, [linkedBill, jobs, canTrackingSheet]);
  // Direct links: /jobs-hub/<job>/<Month>/<billId> opens that job, month and bill;
  // the address bar follows the page so any state can be copied (src/lib/hubUrl.ts).
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const urlRead = useRef(false);
  useEffect(() => {
    if (!jobs || (urlRead.current && !linkedJobId)) return;
    urlRead.current = true;
    const q = new URLSearchParams(window.location.search);
    const qJob = q.get("jobId");
    // The month alone rides in too: /trackingsheet?ym= redirects here.
    const qYm = q.get("ym");
    if (qYm && /^\d{4}-\d{2}$/.test(qYm)) setPickedYm(qYm);
    if (qJob) {
      if (!jobs.some((j) => j.id === qJob)) return;
      setSelectedId(qJob);
      // Home's week bars link a job's schedule: ?jobId=…&tab=schedule.
      const qTab = q.get("tab");
      if (qTab === "schedule") setTab("schedule");
      else if (qTab === "checks" || qTab === "status") setTab(qTab);
      else if (qTab === "closeout") setTab("closeout");
      else if (canTrackingSheet) {
        setTab("sheet");
        setLaborFocus(readLaborFocus(q));
      }
      return;
    }
    const { jobId, ym: pathYm, docId } = parseHubPath(window.location.pathname, jobs);
    if (!jobId) return;
    if (pathYm) setPickedYm(pathYm);
    setSelectedId(jobId);
    if (docId && canTrackingSheet) {
      setTab("sheet");
      setFocusBill({ docId, label: "Bill", nonce: Date.now() });
    }
  }, [jobs, canTrackingSheet, linkedJobId, search]);
  useEffect(() => {
    if (!jobs || !urlRead.current || new URLSearchParams(window.location.search).has("bill")) return;
    const path = hubPath(selected, jobs, ym, tab === "sheet" ? openDocId : null);
    if (path !== decodeURI(window.location.pathname)) window.history.replaceState(null, "", path);
  }, [jobs, selected, ym, tab, openDocId, linkedJobId]);
  // A new job or tab unmounts the view under the header, so an embedded page's
  // unsaved edits (the House Manual) would go without a word. Ask first.
  const pick = (id: string) => {
    if (!confirmLeaveIfDirty()) return;
    setLaborFocus(null);
    setSelectedId((cur) => (cur === id ? null : id));
    // The Month tab belongs to "no job"; a picked job opens on its sheet.
    setTab((t) => (t === "month" ? (canTrackingSheet ? "sheet" : "schedule") : t));
  };
  /** The month's three buttons (invoice email, create invoices, approve bills), unfolded. */
  const [monthActionsOpen, setMonthActionsOpen] = useState(false);
  /**
   * Jobs as the heat map wants them: a label and a spot on the island. Ascent's
   * own jobs (Office, Shop, Electrical) count once, as "Shop / Office", at the
   * first of them that has an address, else at the shop.
   */
  const heatJobs = useMemo(() => {
    const all = jobs ?? [];
    const own = all.filter((j) => isAscentOwn(j.customer));
    const at = own.find((j) => j.lat != null && j.lng != null) ?? SHOP_OFFICE_AT;
    const client = all
      .filter((j) => !isAscentOwn(j.customer))
      .map((j) => ({ id: j.id, name: jobLabel(j), lat: j.lat, lng: j.lng, internal: false }));
    return [...client, { id: SHOP_OFFICE_ID, name: SHOP_OFFICE_NAME, lat: at.lat, lng: at.lng, internal: true }];
  }, [jobs]);
  /** The last 30 days with Ascent's own jobs folded into the one Shop / Office. */
  const heatRecent = useMemo(
    () =>
      recent
        ? {
            ...recent,
            jobs: mergeInternalActivity(
              recent.jobs,
              new Set((jobs ?? []).filter((j) => isAscentOwn(j.customer)).map((j) => j.id)),
            ),
          }
        : null,
    [recent, jobs],
  );
  const files = useJobFiles(selected && (tab === "plans" || tab === "photos") ? selected.id : null);

  // Switching tabs swaps a tall view for one still loading, so the page would
  // shrink and the browser pull the view up. Hold the page at its height
  // through the switch and put the scroll back; a new job lets go.
  const mainRef = useRef<HTMLElement>(null);
  const [heldHeight, setHeldHeight] = useState<number | undefined>(undefined);
  const switchTab = (t: Tab) => {
    if (t === tab || !confirmLeaveIfDirty()) return;
    const y = appScrollY();
    setHeldHeight(mainRef.current?.offsetHeight);
    setTab(t);
    requestAnimationFrame(() => appScrollTo(y));
  };
  useEffect(() => setHeldHeight(undefined), [selectedId]);

  // The map, right of the cards, the full height of the row the list sets,
  // with little room around the island (owner, 2026-11-01).
  const map = (
    <div className="h-full w-full [&_svg]:min-h-0 [&_svg]:flex-1">
      {jobs ? (
        <LopezMap
          jobs={jobs}
          selectedId={hoverId ?? selectedId}
          focusId={selectedId}
          onSelect={pick}
          legend={false}
          pad={6}
          className="h-full"
        />
      ) : (
        <Loading />
      )}
    </div>
  );

  // With no job picked the job tabs have nothing to show: the row is the
  // month's own — its work, its checks, its invoice status.
  const canChecks = can("invoice-review");
  const canStatus = can("invoicing-summary");
  const shown: Tab = selected || tab === "checks" || tab === "status" ? tab : "month";
  // Checks and Invoice Status have no tab here (owner, 2026-11-21). Check All
  // Jobs and the invoicing pages still open them.
  const monthTabs: { value: "checks" | "status"; label: string }[] = [];
  const tabOptions: { value: Tab; label: string }[] =
        selected
          ? [
              ...(canTrackingSheet
                ? [
                    { value: "sheet" as const, label: "Tracking sheet" },
                    ...(wide ? [{ value: "rail" as const, label: "Budget" }] : []),
                  ]
                : []),
              ...monthTabs,
              { value: "schedule" as const, label: "Schedule" },
              { value: "plans" as const, label: "Plans" },
              { value: "photos" as const, label: "Photos" },
              ...(can("precon") && (PRECON_PHASES.includes(selected.phase ?? "") || preconStarted.has(selected.id))
                ? [{ value: "precon" as const, label: "Precon" }]
                : []),
              { value: "punch" as const, label: "Punch List" },
              ...(can("closeout") ? [{ value: "closeout" as const, label: "Closeout" }] : []),
              ...(can("change-orders") ? [{ value: "co" as const, label: "Change Orders" }] : []),
              // The job's own pages, drawn here instead of opened (owner, 2026-11-02).
              // Each shows only to someone who holds its view.
              ...(can("clients") ? [{ value: "record" as const, label: "Job Details" }] : []),
              ...(can("budget-import") ? [{ value: "budget" as const, label: "Budget Import" }] : []),
              ...(can("specs") ? [{ value: "specs" as const, label: "Specifications" }] : []),
              ...(can("house-manual") ? [{ value: "manual" as const, label: "House Manual" }] : []),
            ]
          : [
              ...(canTrackingSheet ? [{ value: "month" as const, label: "Month" }] : []),
              ...monthTabs,
            ];
  // A phone gets the underline tab row (DESIGN.md: four or more views): it
  // scrolls sideways and fades at the edge. From `pad` the switch stays.
  const phoneTabs = (
    <Tabs
      label="Job sections"
      className="!mb-0"
      items={tabOptions.map((o) => ({
        key: o.value,
        label: o.label,
        active: o.value === shown,
        onClick: () => switchTab(o.value),
      }))}
    />
  );
  const tabs = (
    <Segmented
      label="Show"
      className={wide ? "2xl:flex 2xl:w-full 2xl:[&>*]:flex-1" : ""}
      value={shown}
      onChange={switchTab}
      options={tabOptions}
    />
  );

  useEffect(() => setRingScope("month"), [selectedId, ym]);
  const canPrecon = can("precon");
  useEffect(() => {
    if (!canPrecon) return;
    let cancelled = false;
    fetch("/api/precon-checklist?summary=1")
      .then((r) => r.json())
      .then((d) => !cancelled && d.summary && setPreconStarted(new Set(Object.keys(d.summary))))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canPrecon]);
  // The Budget tab is the same board, showing its budget column.
  const onBoard = tab === "sheet" || tab === "rail";
  const allTimeOn = !!selectedId && onBoard && ringScope === "job";
  // One row — the rings' scope switch, then the month.
  // The month only picks money (rings, the sheet's month): none without it.
  // Not on a phone: the masthead's big month picks the page's month there, and
  // the rings the scope switch flips are not on a phone's card.
  const monthControls = seesMoney ? (
    <div className="flex items-center gap-3 max-pad:hidden">
      {selected && onBoard && <div ref={setScopeSlot} />}
      {!allTimeOn && monthSelect}
    </div>
  ) : null;

  // The picked job's month buttons. The board draws them in the menu that opens
  // beside Save Changes, so the job card carries none (owner, 2026-11-14).
  // Opens the hub's own Checks tab; it used to leave for /invoice-review.
  const checkAllJobs = canChecks ? (
    <Button variant="secondary" className="min-h-11" onClick={() => switchTab("checks")}>
      Check All Jobs
    </Button>
  ) : null;
  // No job-scoped "Sheet synced" line: the board draws that one itself.
  const jobStatuses = selected && ym && !allTimeOn && can("jobs-hub") ? <CheckForBills /> : null;
  const jobActions =
    selected && ym && !allTimeOn ? (
      <>
        <DraftInvoicingEmail ym={ym} />
        {checkAllJobs}
        {can("tracking-sheet") && <SheetSyncButton jtJobId={selected.id} ym={ym} className="min-h-11" />}
      </>
    ) : null;

  return (
    <main
      ref={mainRef}
      className="w-full px-4 pb-10 pt-3 pad:px-7 pad:pt-5"
      style={{ minHeight: heldHeight }}
    >
      {/* The picked job's name stays in the header bar. */}
      {selected && <HeaderTitle>{jobLabel(selected)}</HeaderTitle>}
      {/* Home's masthead and ribbon: the date, as on Home (owner, 2026-11-21). */}
      <HomeMasthead
        backdrop={
          seesMoney ? <YearRibbon url="/api/jobs-hub/ribbon" focusId={selected?.id ?? null} /> : undefined
        }
        subtitle={selected ? jobLabel(selected) : undefined}
        pinned
        slim={wide}
        phoneCompact
        // Only this page's month: Home's picker sets the billing month.
        viewMonth={
          seesMoney && ym
            ? { ym, currentYm: defaultYm, onChange: (next) => setPickedYm(next === defaultYm ? null : next) }
            : undefined
        }
      />
      <div className={`min-w-0 space-y-6 ${wide ? "2xl:grid 2xl:grid-cols-[19rem_minmax(0,1fr)] 2xl:items-start 2xl:gap-6 2xl:space-y-0" : ""}`}>
        {/* THE HEADER (owner, 2026-11-01): two cards — the jobs list, and the
            picked job's Job Board card with the map in its top right (the
            month's totals beside the map while no job is picked). */}
        <div className={`grid gap-6 max-2xl:landscape:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] max-2xl:landscape:grid-rows-[360px_auto] ${wide ? "2xl:flex 2xl:h-[calc(100dvh-var(--appheader-h)-12rem)] 2xl:min-h-[40rem] 2xl:flex-col 2xl:gap-4 2xl:rounded-card 2xl:border 2xl:border-line-soft 2xl:bg-neutral-50 2xl:p-3 2xl:dark:bg-white/[0.03]" : "2xl:h-[360px] 2xl:grid-cols-[320px_minmax(0,1fr)_280px] 2xl:grid-rows-[minmax(0,1fr)]"}`}>
          {/* From 2xl (a wide monitor) this is the LEFT COLUMN, top to bottom: the
              list, the job card, the map; the job's tabs and bills sit in the
              columns to its right (owner, 2026-12-05). The list scrolls inside
              its box. Under 2xl the row is 360px (owner, 2026-11-01). Below 2xl, held
              sideways, the list (3/5) and the map (2/5) share it and the card
              spans the row under them: at xl the card was too narrow and its
              footer covered the notes (owner, 2026-11-10).
              A phone or iPad held upright picks from the dropdown over the map instead. */}
          <Card pad={false} className={`hidden min-h-0 min-w-0 flex-col overflow-hidden p-3 landscape:flex 2xl:flex ${wide ? "2xl:h-[36%] 2xl:shrink-0" : ""} max-2xl:landscape:col-start-1 max-2xl:landscape:row-start-1`}>
            {!jobs && <Loading />}
            {/* Which layout to show: the current one, or the wide one for a big monitor. */}
            <Segmented
              label="Page layout"
              value={wide ? "wide" : "standard"}
              onChange={(v) => pickWide(v === "wide")}
              options={[
                { value: "standard" as const, label: "Standard" },
                { value: "wide" as const, label: "Wide" },
              ]}
              className="mb-1 self-end [&>*]:!min-h-0 [&>*]:!px-2 [&>*]:!py-0.5 [&>*]:!text-[10px] [&>*]:font-semibold"
            />
            <div className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto">
              {byPhase.map(([phase, list]) => (
                <section key={phase}>
                  <div className={`px-2 pb-0.5 ${caption}`}>{phase}</div>
                  <ul className="space-y-px">
                    {list.map((j) => {
                      const r = byJob.get(j.id);
                      return (
                        <li key={j.id}>
                          <button
                            type="button"
                            onClick={() => pick(j.id)}
                            data-job={j.id}
                            onMouseEnter={() => setHoverId(j.id)}
                            onMouseLeave={() => setHoverId(null)}
                            aria-pressed={j.id === selectedId}
                            className={`flex w-full items-center gap-2 rounded-inner px-2 py-1 text-left text-[13px] hover:bg-line-soft ${j.id === selectedId ? "bg-accent/10 font-semibold shadow-[inset_3px_0_0_rgb(var(--accent))]" : j.id === hoverId ? "bg-line-soft" : ""}`}
                          >
                            <span className="min-w-0 flex-1 truncate">{jobLabel(j)}</span>
                            {drift.marks.jobs[j.id] && (
                              <span
                                role="img"
                                aria-label={drift.marks.jobs[j.id].title}
                                title={drift.marks.jobs[j.id].title}
                                className="shrink-0 text-[12px] font-bold text-warn"
                              >
                                ⚠
                              </span>
                            )}
                            {seesMoney && allReviewed.has(j.id) && (
                              <span
                                role="img"
                                aria-label="All of this month's bills are reviewed"
                                title="All of this month's bills are reviewed"
                                className="shrink-0 text-[12px] font-bold text-sky-700 dark:text-sky-300"
                              >
                                ✓
                              </span>
                            )}
                            {seesMoney && (
                              <span className="shrink-0 text-[12px] font-normal tabular-nums text-neutral-500 dark:text-neutral-400">
                                {r && r.bills + r.labor > 0 ? money0(r.bills + r.labor) : "—"}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          </Card>

          {/* The second card, with the month picker in its top right corner. */}
          {/* A phone puts the month controls in a row above the card: laid
              over its corner they covered the rings (owner, 2026-11-03). */}
          <div className={`relative flex min-h-0 min-w-0 flex-col gap-3 ${selected ? "pad:block" : "pad:flex"} ${wide ? "2xl:flex 2xl:flex-1" : ""} max-2xl:landscape:col-span-2 max-2xl:landscape:row-start-2`}>
            {selected ? (
              details?.get(selected.id) ? (
                <JobCard
                  c={details.get(selected.id)!}
                  nameLink={false}
                  jtLink={jtLinks}
                  onCustomer={can("clients") ? () => setCustomerOf(selected.id) : undefined}
                  // No buttons on the card: the month's actions are in the menu
                  // beside Save Changes (`jobActions`, owner 2026-11-14).
                  hub={{
                    total:
                      onBoard && canTrackingSheet ? <div ref={setSummarySlot} /> : undefined,
                    controls: monthControls,
                    alerts: wide && onBoard && canTrackingSheet ? <div ref={setAlertsSlot} className="empty:hidden" /> : undefined,
                    rings:
                      onBoard && canTrackingSheet ? <div ref={setRingsSlot} /> : undefined,
                    // The job's Drive folder, or the button that makes it from
                    // the job template (office and admin, owner 2026-12-13).
                    folder:
                      (role === "admin" || role === "office") && can("office") ? (
                        <JobFolderButton
                          key={selected.id}
                          jobId={selected.id}
                          jobName={jobLabel(selected)}
                          customer={details.get(selected.id)!.customer || selected.customer || ""}
                        />
                      ) : undefined,
                    // The job's notes: only this job's, newest first.
                    notes: (
                      <NotesPanel
                        jobId={selected.id}
                        jobLabel={jobLabel(selected)}
                        ym={ym}
                        jobs={noteJobs}
                        hideHeading
                        hideAdd={wide}
                        phoneCompactEmpty
                        onOpenBill={openBill}
                        onNotes={onJobNotes}
                        request={noteRequest}
                        className="min-h-48 flex-1 2xl:min-h-0"
                      />
                    ),
                  }}
                />
              ) : details ? (
                <Card />
              ) : (
                <Skeleton className="h-40 w-full rounded-card" />
              )
            ) : !seesMoney ? (
              // No money: the month card's rings and actions are all figures.
              <EmptyState className="h-full">Pick a job to see its schedule, plans, photos, notes and punch list.</EmptyState>
            ) : (
              // All jobs: the totals, the last 30 days on the island, the busiest
              // jobs, and the month's notes as one line until there are some.
              <div className="no-scrollbar flex min-w-0 flex-col gap-3 pad:h-full pad:overflow-y-auto">
                {ringItems ? (
                  <MonthSummary items={ringItems} jobs={heatJobs} recent={heatRecent} />
                ) : (
                  <Skeleton className="h-24 w-full rounded-card" />
                )}
                {heatRecent ? (
                  <JobsHeatPanel jobs={heatJobs} recent={heatRecent} onPick={pick} />
                ) : (
                  <Skeleton className="h-64 w-full rounded-card" />
                )}
                <Card pad={false} className="px-3 py-2">
                  <NotesPanel
                    jobId={null}
                    ym={ym}
                    jobs={noteJobs}
                    onOpenBill={openBill}
                    hideHeading
                    hideAdd
                    inlineEmpty
                    request={noteRequest}
                    className="max-h-96"
                  />
                </Card>
              </div>
            )}
            {/* A picked job's card carries these in its head row (owner, 2026-11-06). */}
            {!selected && seesMoney && (
              <div className="order-first flex items-center justify-end gap-4 max-pad:portrait:hidden">
                {monthControls}
              </div>
            )}
          </div>
          {/* The map, on the page beside the cards (owner, 2026-11-01). Below
              2xl, held sideways, it shares the top row with the jobs list and the
              job card spans the row under them. Held upright, the map comes
              first, short enough to fit the screen, with the jobs dropdown
              under it (owner, 2026-11-06). */}
          <div className={`order-first flex min-h-0 flex-col gap-3 landscape:order-none 2xl:order-none ${wide ? "2xl:h-56 2xl:shrink-0" : ""} max-2xl:landscape:col-start-2 max-2xl:landscape:row-start-1`}>
            {/* The job picker. */}
            <div className="order-last flex items-center gap-3 landscape:hidden 2xl:hidden">
            <Select
              aria-label="Job"
              value={selectedId ?? ""}
              disabled={!jobs}
              // "All jobs" closes the open job: pick() toggles it off.
              onChange={(e) => {
                const id = e.target.value || selectedId;
                if (id) pick(id);
              }}
              className="min-w-0 flex-1"
            >
              <option value="">{jobs ? "All jobs" : "Loading jobs…"}</option>
              {byPhase.map(([phase, list]) => (
                <optgroup key={phase} label={phase}>
                  {list.map((j) => {
                    const r = byJob.get(j.id);
                    return (
                      <option key={j.id} value={j.id}>
                        {jobLabel(j)}
                        {seesMoney && r && r.bills + r.labor > 0 ? ` · ${money0(r.bills + r.labor)}` : ""}
                      </option>
                    );
                  })}
                </optgroup>
              ))}
            </Select>
            </div>
            {/* No map on a phone: the job picker and the job's figures sit right
                under the masthead (DESIGN.md §8). */}
            <div className="min-h-64 flex-1 pt-2 landscape:min-h-0 landscape:pt-0 2xl:min-h-0 max-2xl:portrait:h-[min(16rem,35svh)] max-2xl:portrait:min-h-0 max-2xl:portrait:flex-none max-pad:hidden">
              {map}
            </div>
          </div>
        </div>

        {/* Everything under the list/map row holds at least an open bill card's
            height (its cap, `.max-h-below-header`), so the page scrolls before
            a bill opens (owner, 2026-11-16). */}
        <div className={`space-y-6 ${wide ? "2xl:space-y-2" : ""} xl:min-h-[calc(100dvh-var(--appheader-h)-var(--tabbar-h)-1.5rem)]`}>
        {/* The tabs, a row of their own under the header: at the card's foot
            they ran off a narrow screen (owner, 2026-11-03). Too wide still,
            the row scrolls sideways. With no job picked they are the month's. */}
        {selected && (
          <>
            <div className="pad:hidden">{phoneTabs}</div>
            <div className="no-scrollbar overflow-x-auto max-pad:hidden">
              <div className={wide ? "mx-auto w-max 2xl:w-full" : "mx-auto w-max"}>{tabs}</div>
            </div>
          </>
        )}

        {/* UNDER THE HEADER */}
        {/* The queue and the to-dos that sat here are Home's now (2026-11-13). */}
        {shown === "checks" && canChecks ? (
          ym && <InvoiceReview key={ym} embedYm={ym} focusJobId={selected?.id} />
        ) : shown === "status" && canStatus ? (
          ym && <InvoicingSummary key={ym} embedYm={ym} focusJobId={selected?.id} />
        ) : !selected ? (
          canTrackingSheet && ym ? (
            <MonthWork
              ym={ym}
              toolsLead={
                seesMoney ? (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => setMonthActionsOpen((o) => !o)}
                      aria-expanded={monthActionsOpen}
                      className="min-h-11 rounded-control"
                    >
                      Month actions <span aria-hidden className="text-[9px]">{monthActionsOpen ? "▲" : "▼"}</span>
                    </Button>
                    <Button variant="secondary" onClick={onAddNote} className="min-h-11 rounded-control">
                      + Add note
                    </Button>
                  </>
                ) : undefined
              }
              toolsExtra={
                seesMoney && monthActionsOpen ? (
                  <div className="flex flex-wrap items-start gap-2 border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50">
                    <DraftInvoicingEmail ym={ym} />
                    <CreateAllInvoices ym={ym} />
                    <ApproveAllBills ym={ym} />
                  </div>
                ) : undefined
              }
            />
          ) : null
        ) : onBoard && canTrackingSheet ? (
          /* The job's Tracking Sheet, as /trackingsheet draws it, less its
             tabs and header. Keyed by job and month: a new pick is a fresh
             board. Staged coding survives it — the board restores unsynced
             work on load and says so. */
          ym && (
            <Suspense fallback={null}>
              <Board key={`${selected.id}-${ym}`} embed={{ jobId: selected.id, ym, actions: jobActions, statuses: jobStatuses, wide, view: tab === "rail" ? "budget" : undefined, alertsSlot, onAddNote, summarySlot, ringsSlot, scopeSlot, onFigureChange: refreshMonth, onAllReviewed, onInvoiceDrift, onScopeChange: setRingScope, focusBill, onFocusBillDone: () => setFocusBill(null), laborFocus, noteDocs, onBillNote, onOpenBill: setOpenDocId }} />
            </Suspense>
          )
        ) : tab === "plans" ? (
          <JobPlans state={files} />
        ) : tab === "photos" ? (
          <JobPhotos state={files} />
        ) : tab === "precon" && can("precon") ? (
          <PreconChecklist key={selected.id} jobId={selected.id} />
        ) : tab === "punch" ? (
          <PunchList key={selected.id} jobId={selected.id} />
        ) : tab === "closeout" && can("closeout") ? (
          <JobCloseout key={selected.id} jobId={selected.id} jobName={selected.name} onOpen={switchTab} canManual={can("house-manual")} />
        ) : tab === "co" && can("change-orders") ? (
          <ChangeOrders key={selected.id} jobId={selected.id} />
        ) : tab === "record" && can("clients") ? (
          <ClientsBrowser key={selected.id} jobId={selected.id} />
        ) : tab === "budget" && can("budget-import") ? (
          <BudgetImport key={selected.id} embedJobId={selected.id} />
        ) : tab === "specs" && can("specs") ? (
          <Suspense fallback={null}>
            <Specs key={selected.id} embedJobId={selected.id} />
          </Suspense>
        ) : tab === "manual" && can("house-manual") ? (
          <Suspense fallback={null}>
            <HouseManualPage key={selected.id} embedJobId={selected.id} />
          </Suspense>
        ) : (
          /* Keyed so a new job starts its own fetch rather than showing the last one's. */
          <JobOverview key={selected.id} jobId={selected.id} jtLinks={jtLinks} />
        )}
        </div>
      </div>
      {customerOf && (
        <CustomerPopup
          jobId={customerOf}
          onClose={() => setCustomerOf(null)}
          onOpenJob={(id) => {
            if (id !== selectedId) pick(id);
          }}
        />
      )}
    </main>
  );
}

/**
 * The rings' colours (owner, 2026-11-01): Bills warm and Labor cool, so the
 * two rings never read as one — Tableau 20's warm and cool halves, distinct
 * hues that read on the light and the dark card. A job keeps the same slot in
 * both (its rank by the month's total). ponytail: 8 slots per family; colours
 * repeat from the 9th job, and a slice names its job on hover.
 */
const BILL_COLORS = [
  "#F28E2B",
  "#E15759",
  "#EDC948",
  "#FF9D9A",
  "#B6992D",
  "#FFBE7D",
  "#9D7660",
  "#D37295",
];
const LABOR_COLORS = [
  "#4E79A7",
  "#59A14F",
  "#76B7B2",
  "#A0CBE8",
  "#8CD17D",
  "#499894",
  "#B07AA1",
  "#86BCB6",
];
function twoFamilies<T extends { color: string }>(rows: T[]): (T & { laborColor: string })[] {
  return rows.map((r, i) => ({
    ...r,
    color: BILL_COLORS[i % BILL_COLORS.length],
    laborColor: LABOR_COLORS[i % LABOR_COLORS.length],
  }));
}

/**
 * No job picked: one tight card. The month's total (bills and labor) on the
 * left; the last 30 days' hours and active job count on the right; one line
 * under it for the split and the busiest job.
 */
function MonthSummary({
  items,
  jobs,
  recent,
}: {
  items: { key: string; label: string; bills: number; labor: number }[];
  jobs: { id: string; name: string }[];
  /** The last 30 days of hours and dollars per job; null while loading or if it failed. */
  recent: RecentActivity | null;
}) {
  const bills = items.reduce((n, r) => n + r.bills, 0);
  const labor = items.reduce((n, r) => n + r.labor, 0);
  const names = new Map(jobs.map((j) => [j.id, j.name]));
  const active = (recent?.jobs ?? []).filter((r) => names.has(r.jobId));
  const hours = active.reduce((n, r) => n + r.hours, 0);
  const topId = recent
    ? [...heatScores(active, "combined", recent.money)].sort((a, b) => b[1] - a[1])[0]?.[0]
    : undefined;
  return (
    <Card className="space-y-1 tabular-nums">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className={caption}>All jobs · billing month</div>
          <div className="text-[28px] font-bold leading-tight tracking-tight">{money0(bills + labor)}</div>
        </div>
        {recent && (
          <div className="shrink-0 text-right">
            <div className="text-xl font-bold leading-tight">{Math.round(hours).toLocaleString("en-US")} h</div>
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              {active.length} active {active.length === 1 ? "job" : "jobs"} · last 30 days
            </div>
          </div>
        )}
      </div>
      <div className="truncate text-[13px] text-neutral-500 dark:text-neutral-400">
        Bills {money0(bills)} · Labor {money0(labor)}
        {topId && ` · Busiest: ${names.get(topId)}`}
      </div>
    </Card>
  );
}
