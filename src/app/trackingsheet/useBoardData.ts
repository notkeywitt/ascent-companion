"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useBillMove } from "@/components/BillMove";
import type { CostDonutRow } from "./CostDonuts";
import { buildHeadroom, jobRingRows, monthRingRows } from "./headroom";
import type { LineEdit } from "@/lib/billLineMath";
import {
  billsCostTotal,
  billTaxOf,
  isTaxDirty,
  railGroupsOf,
  railRowsOf,
  splitLinesByDoc,
  tightestCodesOf,
  toBeInvoiced,
} from "./boardMath";
import { useTimeCoding } from "./useTimeCoding";
import { useCodingDraft } from "./useCodingDraft";
import { useMonthLoad } from "./useMonthLoad";
import { useRailView } from "./useRailView";
import { useTrackingPush } from "./useTrackingPush";
import { useLineOps } from "./useLineOps";
import { usePreSendCheck } from "./usePreSendCheck";
import type { Recon } from "@/components/InvoiceReconcile";
import { type Detail, driveMainWindowToDoc } from "@/components/BillingSummary";
import { useAccess } from "@/components/AccessProvider";
import { useCopy } from "@/components/CopyProvider";
import { useUnsavedChanges } from "@/lib/useUnsavedChanges";
import type { CombineRequest } from "@/lib/combineLines";
import { orgParts } from "@/lib/orgTime";
import { type Entry as LaborEntry, inCardOrder, saveApproval } from "@/app/labor/JobCard";
import type { BoardEmbed, BoardPayload, BudgetItem, JobBillLine } from "./boardTypes";

/**
 * Sunset Builders Supply, matched the same way the rest of the codebase does
 * (`/sunset/i` on the vendor name — see getUninvoicedBills / getMonthlyInvoiceJobs).
 * The high invoice count makes it noise when you're deciding where to move money,
 * so in the by-bill list it's split off into its own collapsible pane instead of
 * cluttering the main list. Its cost stays in every budget figure on this page —
 * the split is a view convenience only, never a change to a number.
 */
const isSunsetVendor = (vendor: string) => /sunset/i.test(vendor);

/**
 * Default billing month. A bill's billing month is simply the month of its
 * Invoice Date; the 10th-of-the-month rule is an INGESTION convention (it
 * decides which issueDate a newly-arrived bill gets), so it belongs here only as
 * the sensible default guess at "the month you're working on", never as a filter.
 */
function defaultYm(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), 1);
  if (now.getDate() <= 10) d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * True below the `xl` boundary — where the coding column itself is hidden.
 * Mirrors the `hidden xl:block` on that section: one source of truth would be
 * better, but a media query is what CSS is doing there too.
 *
 * There used to be a SECOND hook on the `lg` line, and the gap between them was
 * a bug. The bill list sent `lg` and below to /bill, but the column it kept the
 * rest for only exists from `xl` — so between 1024 and 1280 a tapped bill
 * selected a row and rendered its card nowhere. One line now: below xl a bill
 * opens the bill page, which shows the same BillCodingCard the column does, and
 * a time entry opens it as a sheet.
 */
function useIsBelowXl() {
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1279px)");
    const update = () => setBelow(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return below;
}

/**
 * Where the screen's chrome ends: the app header, plus the Jobs Hub's pinned
 * job name from `pad` up (HomeMasthead `pinned`, flush under the header).
 * Below `pad` that header scrolls away, so only the app header counts.
 */
function chromeBottom(): number {
  const header =
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--appheader-h")) || 0;
  const pin = document.querySelector<HTMLElement>("main > header[data-pinned]");
  if (!pin || getComputedStyle(pin).position !== "sticky") return header;
  return header + pin.offsetHeight;
}

/**
 * The board's state and the figures read off it, first half: the month's
 * load, staged work, the budget rail's headroom and the bill lists. The
 * second half (approval, the open bill, save) is ./useBoard, which returns both.
 */
export function useBoardData(embed: BoardEmbed | undefined) {
  // Office-edited wording (Admin → Page Text); see src/lib/copy.ts.
  const c = useCopy();
  const params = useSearchParams();
  const router = useRouter();
  // Bill moves run in the background, owned by the root layout — see BillMove.tsx.
  const billMove = useBillMove();
  const startBillMove = billMove.start;
  const belowXl = useIsBelowXl();
  const jobId = embed?.jobId ?? params.get("jobId") ?? "";

  const [ym, setYm] = useState(() => embed?.ym || params.get("ym") || defaultYm());
  // Whether the Sunset pane in the by-bill list is expanded. Collapsed by
  // default, same as the Labor block below it — Sunset is the noise you
  // fold away, and its cost is already in every figure on the page regardless.
  const [sunsetBlockOpen, setSunsetBlockOpen] = useState(false);
  /** …and the main bill list, which folds the SAME way but starts OPEN — it is
   *  the month's actual work, not the noise either of its neighbours is. */
  const [billBlockOpen, setBillBlockOpen] = useState(true);
  const [data, setData] = useState<BoardPayload | null>(null);
  /** Closed on Invoice Status: every edit on the board is off for the month. */
  const closed = data?.closed ?? null;
  const canWrite = Boolean(data?.writesEnabled) && !closed;
  const [loading, setLoading] = useState(true);
  /** A reload over a board that's already on screen. Unlike `loading` it does
      NOT unmount the page — every write here (approve, sync, delete, combine)
      re-pulls the month, and blanking the board threw away your scroll spot
      every time. Only the FIRST pull of a job+month has nothing to show. */
  const [refreshing, setRefreshing] = useState(false);
  /** The job+month the board is currently showing, so load() can tell a first
      pull from a refresh without depending on `data` (which would rebuild
      load() and re-fire its effect). */
  const shownKey = useRef("");
  const [error, setError] = useState("");

  /** costItemId → the budget leaf it's been staged onto. */
  const [staged, setStaged] = useState<Map<string, string>>(new Map());
  /** costItemId → in-flight description / qty / unit-cost text, draft bills only. */
  const [edits, setEdits] = useState<Record<string, LineEdit | undefined>>({});
  /** docId → in-flight sales-tax text, staged the same way as edits/staged. */
  const [taxEdits, setTaxEdits] = useState<Record<string, string>>({});
  /** docId → the Bill/Expense type staged for it. Save writes it (name AND
   *  QuickBooks' "Push as"); it is in here only while it differs from JobTread. */
  const [typeEdits, setTypeEdits] = useState<Record<string, "Bill" | "Expense">>({});
  /** The merge waiting for Save — see combineRows. */
  const [combinePending, setCombinePending] = useState<CombineRequest | null>(null);
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const codingColRef = useRef<HTMLElement>(null);
  const [mode, setMode] = useState<"bill" | "code" | "summary">("bill");
  /**
   * The client-facing billing summary for this job and month, from the SAME
   * endpoint the all-jobs roster reads (/api/stage?jobId=). Fetched on demand
   * when Summary mode is opened rather than derived from the board's own
   * payload: the printed document and the roster card have to agree to the
   * cent, and they only can if they're built from one source.
   */
  const [summary, setSummary] = useState<Detail | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [summaryByCsi, setSummaryByCsi] = useState(false);
  // Lifted out of the reconcile rectangle so the header can show the same
  // authoritative "to be invoiced" figure without fetching it twice.
  const [recon, setRecon] = useState<Recon | null>(null);
  /** Bumped after a draft invoice is created or updated: re-reads the month's
   *  invoices, so Create draft invoice turns into Update draft invoice. */
  const [reconNonce, setReconNonce] = useState(0);
  // Tell the Jobs page when the figure moves, not when it first arrives: the
  // list beside it read the same month on load and is only stale after a write.
  const figure = recon ? toBeInvoiced(recon) : null;
  const lastFigure = useRef<number | null>(null);
  const onFigureChange = embed?.onFigureChange;
  const wide = Boolean(embed?.wide);
  useEffect(() => {
    if (figure === null) return;
    if (lastFigure.current !== null && lastFigure.current !== figure) onFigureChange?.();
    lastFigure.current = figure;
  }, [figure, onFigureChange]);
  // The Jobs page: its rings' All Time also swaps the month's lists for the
  // job's whole history, read-only (AllTimeLists).
  const [ringScope, setRingScope] = useState<"month" | "job">("month");
  const allTime = !!embed && ringScope === "job";
  // The Jobs page's headline also says how much of the customer's deposit is
  // left (owner, 2026-11-02) — the Deposit card's own read (/api/deposits).
  const [depositLeft, setDepositLeft] = useState<{ left: number; deposit: number } | null>(null);
  // …and, under Job to date, what the client has been invoiced, with tax — so
  // cost to date and billed to date sit together (owner, 2026-11-02).
  const [invoiced, setInvoiced] = useState<number | null>(null);
  useEffect(() => {
    if (!embed || !jobId) return;
    let alive = true;
    fetch(`/api/deposits?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const d = j?.deposit;
        if (alive && typeof j?.invoicedTotal === "number") setInvoiced(j.invoicedTotal);
        if (alive && typeof d?.left === "number") setDepositLeft({ left: d.left, deposit: d.amount });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [embed, jobId]);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);




  // The Tracking Sheet push is its own button in the closing row, never a step
  // inside Save. It still needs target resolution and result state held HERE
  // the way /stage drives TrackingSheetSync, rather than the self-contained
  // TrackingSheetSyncFor, so a result outlives whatever the office does next.
  const { can, role } = useAccess();
  const canTrack = can("tracking-sheet");
  const canApprove = can("bill-approve");
  // Heavy bill writes (views.ts "bill-manage"); a lead codes lines only.
  const canManage = can("bill-manage");
  // Admin-only: the tracking-sheet-vs-JobTread gap panel in the budget rail
  // reads /api/historical-cost, which carries the same view gate.
  const canSheetGap = can("historical-cost");
  // The job's tracking sheet and the last push into it — ./useTrackingPush.
  const { trackingTarget, trackingChecked, trackingSync, setTrackingSync, trackingBusy, autoSyncAt, pinnedYm } = useTrackingPush({
    canTrack,
    jobId,
    ym,
  });

  // ---- pre-send check (the invoice review's checks, on this job) — ./usePreSendCheck
  const { preSend, preSendRunning, runPreSend, recheck, clear, unclear } = usePreSendCheck({ jobId, ym });
  /**
   * The check runs on every month load — the open, and the re-read after each
   * save — instead of behind a button (Phase 6). A load that lands while a
   * check is still going queues one more run, not one per load: the route
   * reads the whole job and the rate limit is the cost.
   */
  const canCheck = can("invoice-review");
  const checkQueued = useRef(false);
  useEffect(() => {
    if (!canCheck || !jobId || !data) return;
    if (preSendRunning) checkQueued.current = true;
    else runPreSend();
    // `data` is the trigger: a new payload is a new load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, canCheck, jobId]);
  useEffect(() => {
    if (preSendRunning || !checkQueued.current) return;
    checkQueued.current = false;
    runPreSend();
  }, [preSendRunning, runPreSend]);

  // The budget column's screen state (search, folds, hide) — ./useRailView.
  const {
    codeQuery,
    setCodeQuery,
    collapsedDivs,
    setCollapsedDivs,
    railCollapsed,
    setRailCollapsed,
    railHidden,
    toggleRailHidden,
    headroomMostLeft,
    setHeadroomMostLeft,
  } = useRailView();
  // ---- time coding: state and handlers live in ./useTimeCoding ---------------
  const leafById = useMemo(() => {
    const m = new Map<string, BudgetItem>();
    for (const b of data?.budget ?? []) m.set(b.id, b);
    return m;
  }, [data]);
  const {
    timeBlockOpen,
    setTimeBlockOpen,
    openTimeId,
    setOpenTimeId,
    addTimeOpen,
    setAddTimeOpen,
    timeSelected,
    setTimeSelected,
    timeStaged,
    setTimeStaged,
    timeEdits,
    setTimeEdits,
    timeTouched,
    timeLeafOf,
    timeCodeOf,
    monthTime,
    monthTimeTotal,
    monthTimeHours,
    timeFilters,
    timeSelectedEntries,
    stageTimeSelection,
    stageTimeEdit,
    stageTimeType,
    timeTypeOf,
    undoTimeStage,
    toggleTimeFlag,
    markTimeApproved,
    openTime,
    timeCodeOptions,
  } = useTimeCoding({
    data,
    setData,
    jobId,
    ym,
    leafById,
    onStaged: () => setSyncMsg(null),
  });

  /**
   * The month's time in the labor card's own shape (src/app/labor/JobCard.tsx,
   * the SAME card the Labor page draws). A staged recode shows under the code
   * it moves to, as the old list did.
   */
  const laborCardEntries = useMemo<LaborEntry[]>(() => {
    const names = new Map(timeFilters.present.codes.map((c) => [c.number, c.name]));
    return timeFilters.visible
      .map((t) => {
        const code = timeCodeOf(t);
        return {
          ...t,
          date: orgParts(t.startedAt).date,
          userId: t.userId ?? "",
          endedAt: t.endedAt ?? null,
          hourlyRate: t.hours ? t.cost / t.hours : 0,
          code,
          codeName: code === t.code ? t.codeName : (names.get(code) ?? ""),
          costItemId: timeLeafOf(t) || null,
          jobId,
          jobName: "",
          flagged: (t as { flagged?: boolean }).flagged,
        };
      })
      .sort(inCardOrder);
  }, [timeFilters.visible, timeFilters.present.codes, timeCodeOf, timeLeafOf, jobId]);
  const [approvingTime, setApprovingTime] = useState("");
  async function approveTime(id: string) {
    setApprovingTime(id);
    try {
      const err = await saveApproval(id);
      if (err) setSyncMsg({ tone: "error", text: err });
      else markTimeApproved([id]);
    } finally {
      setApprovingTime("");
    }
  }

  // ---- derived: bills + their lines ---------------------------------------
  // Declared here, ABOVE taxDirty: taxDirty runs during render and calls
  // billTax, and a `const` read before its line throws (it crashed the board
  // whenever a sales-tax figure was staged).
  // Codeable lines per bill, with the 88 80 00 sales-tax line taken OUT — it is
  // not something the office codes, and leaving it in would let a tax amount be
  // edited as if it were a material line. `taxByDoc` keeps what each one carried.
  const { linesByDoc, taxByDoc } = useMemo(() => splitLinesByDoc(data?.lines ?? []), [data]);

  /**
   * A bill's sales tax: its 88 80 00 line plus any legacy `nonRecoverableTax`.
   * Summed, not preferred, so a bill halfway through the migration reports all
   * of its tax. Exactly one of the two is non-zero in practice.
   */
  const billTax = useCallback(
    (b: { id: string; nonRecoverableTax?: number } | undefined | null) => billTaxOf(taxByDoc, b),
    [taxByDoc],
  );

  const taxDirty = isTaxDirty(taxEdits, data?.bills, billTax);
  /** The staged structural edits — delete, add, buyback, void. One save rule
   *  (Phase 6): they change money, so they wait for Save Changes too. */
  const lineOps = useLineOps();
  const dirty =
    staged.size > 0 ||
    timeStaged.size > 0 ||
    Object.keys(timeEdits).length > 0 ||
    Object.keys(edits).length > 0 ||
    taxDirty ||
    Object.keys(typeEdits).length > 0 ||
    combinePending !== null ||
    lineOps.count > 0;
  /** Everything Sync would write, for the toolbar's chip. A staged merge counts
   *  as one change however many lines it folds together — it is one decision. */
  const stagedCount =
    staged.size +
    timeTouched.size +
    Object.keys(typeEdits).length +
    (combinePending ? 1 : 0) +
    lineOps.count;
  // Still worth a prompt — leaving means the coding hasn't reached JobTread —
  // but it no longer says "lose them", because it isn't true any more: the
  // autosave below has already put the work somewhere it survives (see
  // src/lib/codingDraft.ts). The dialog is now a reminder, not the safety net.
  useUnsavedChanges(
    dirty,
    "You have staged coding changes that haven't been synced to JobTread. They'll be saved and offered back when you return — leave now?",
  );

  // ---- durable drafts — saved, offered back and reconciled in ./useCodingDraft
  const { draftKey, restoreMsg, setRestoreMsg, restoreStartedRef, autosaveArmedRef } = useCodingDraft({
    jobId,
    ym,
    loading,
    data,
    staged,
    setStaged,
    edits,
    setEdits,
    taxEdits,
    setTaxEdits,
    timeStaged,
    setTimeStaged,
    timeEdits,
    setTimeEdits,
    typeEdits,
    setTypeEdits,
  });

  // The month load — one read, and what it does to staged work — ./useMonthLoad.
  const load = useMonthLoad({
    jobId,
    ym,
    shownKey,
    setLoading,
    setRefreshing,
    setError,
    setData,
    setStaged,
    setEdits,
    setTaxEdits,
    setTypeEdits,
    setTimeStaged,
    setTimeEdits,
    setTimeSelected,
  });

  /**
   * Load the billing summary when Summary mode is open. `data` is a real
   * dependency, not a refresh hack: the summary describes the same month the
   * board has just loaded, so it waits for that load and re-runs after one —
   * which is also what refreshes it after a Sync writes new coding to JobTread.
   */
  useEffect(() => {
    if (mode !== "summary" || !jobId || !data) return;
    let alive = true;
    (async () => {
      setSummaryLoading(true);
      setSummaryError("");
      try {
        const [y, m] = ym.split("-").map(Number);
        const p = new URLSearchParams({ jobId, year: String(y), month: String(m) });
        p.set("includeInvoiced", "1");
        p.set("includeDrafts", "1");
        const res = await fetch(`/api/stage?${p.toString()}`);
        const j = await res.json();
        if (!alive) return;
        if (res.ok) {
          setSummary({
            customer: j.customer ?? null,
            job: j.job,
            lines: j.lines ?? [],
            total: j.total ?? 0,
            invoice: j.invoice,
          });
        } else {
          setSummaryError(j.error ?? "Couldn't load the billing summary");
        }
      } catch (e) {
        if (alive) setSummaryError(e instanceof Error ? e.message : "Network error");
      } finally {
        if (alive) setSummaryLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, jobId, ym, data]);

  // Returning from a bill's detail page (mobile) lands here with a `#bill-<id>`
  // hash naming the bill that was tapped. The list renders async, so the browser
  // can't do the hash scroll itself — do it once the bills are on screen, which
  // drops you back at your exact spot. Guarded so it fires only on that first
  // load, not on every later data refresh.
  const didHashScroll = useRef(false);
  useEffect(() => {
    if (loading || !data || didHashScroll.current) return;
    const hash = window.location.hash;
    if (!hash.startsWith("#bill-")) return;
    const el = document.getElementById(hash.slice(1));
    if (el) {
      didHashScroll.current = true;
      el.scrollIntoView({ block: "center" });
    }
  }, [loading, data]);

  // ---- derived: coding targets -------------------------------------------

  const leavesByCode = useMemo(() => {
    const m = new Map<string, BudgetItem[]>();
    for (const b of data?.budget ?? []) {
      const arr = m.get(b.number) ?? [];
      arr.push(b);
      m.set(b.number, arr);
    }
    return m;
  }, [data]);

  /** The leaf a line currently points at, staged edits winning. */
  const leafOf = useCallback(
    (l: JobBillLine) => staged.get(l.id) ?? l.jobCostItemId ?? "",
    [staged],
  );

  /** The cost code a line currently sits under, staged edits winning. */
  const codeOf = useCallback(
    (l: JobBillLine) => {
      const leaf = leafOf(l);
      return leafById.get(leaf)?.number ?? l.code;
    },
    [leafOf, leafById],
  );

  // ---- derived: headroom per cost code ------------------------------------
  const headroom = useMemo(
    () =>
      buildHeadroom({
        divisions: data?.costDetail?.divisions ?? [],
        leavesByCode,
        lines: data?.lines ?? [],
        timeEntries: data?.timeEntries ?? [],
        codeOf,
        timeCodeOf,
      }),
    [data, codeOf, timeCodeOf, leavesByCode],
  );

  /**
   * cost code → its JobTread budget, for the admin sheet-vs-JobTread panel.
   * Taken off `headroom` rather than re-fetched, so the panel compares the
   * sheet against the same budget the rail under it draws.
   */
  const budgetByCode = useMemo(
    () => new Map([...headroom.values()].map((h) => [h.code, h.budget])),
    [headroom],
  );

  /**
   * The cost rings' JOB-TO-DATE scope — the SAME `headroom` map the budget rail
   * draws, so the rings cannot disagree with the rail beside them and a staged
   * recode moves a slice the moment you drop a line. Bills folds drafts in,
   * matching `usedOf`: on this page a draft is coded money, it is just not
   * committed yet. Codes with no cost at all sit out, so the rings never carry
   * a legend of zeroes.
   */
  const costDonutRows = useMemo<CostDonutRow[]>(() => jobRingRows(headroom), [headroom]);

  /**
   * …and the rings' SELECTED-MONTH scope, which is the one they open on. Built
   * from the month's own bill lines and time entries rather than sliced out of
   * `headroom`, because `headroom` is job-to-date by construction — it starts
   * from `costDetail`, which has no month in it.
   *
   * Coded through `codeOf`/`timeCodeOf`, the same staged-aware readers the rail
   * and every drill-down use, so a drag moves a slice here too. Bills counts
   * every line in the month, draft and committed alike: the board always loads
   * the month with `includeDrafts` and `includeInvoiced` on, and on this page a
   * draft is coded money. Names come off `headroom` first so a code reads the
   * same in both scopes, with the line's own `codeName` as the fallback for a
   * code that never reached the budget.
   */
  const costDonutMonthRows = useMemo<CostDonutRow[]>(
    () =>
      monthRingRows({
        lines: data?.lines ?? [],
        timeEntries: data?.timeEntries ?? [],
        codeOf,
        timeCodeOf,
        headroom,
      }),
    [data, codeOf, timeCodeOf, headroom],
  );

  // Labor-only codes count: a code with hours but no budget and no bills is
  // over budget by definition, and hiding it would hide that.
  const railRows = useMemo(() => railRowsOf(headroom, codeQuery), [headroom, codeQuery]);

  /**
   * The rail, grouped into collapsible CSI divisions. A division's figures are
   * the sum of its codes', so a collapsed division still says whether there's
   * room in it — otherwise collapsing would hide the answer you came for.
   */
  const railGroups = useMemo(() => railGroupsOf(railRows), [railRows]);

  /**
   * The tightest cost codes, for the phone's headroom rail.
   *
   * The full rail is a desktop instrument — 24-odd codes you scan while dragging
   * — and on a phone it's collapsed behind a tap, which in practice meant the
   * budget simply wasn't visible on the device the month gets reviewed on. This
   * is the answer to the question you actually have there ("what am I about to
   * run out of?"): every code with a real budget, fewest DOLLARS left first.
   *
   * Ranked by dollars, not by percent of budget. A percentage put a $400 code
   * $250 over ahead of a $60,000 code $9,000 over, which is the wrong end of the
   * list to be looking at — the money is what has to be covered, and a small
   * code's big percentage is usually a rounding decision. Codes with no budget
   * are still excluded: the card divides by the budget for its bar and its
   * percentage, and an unbudgeted code would sit at the front forever.
   *
   * Reversed, it answers the OTHER question — "where do I still have room?" —
   * so it flips the whole list before taking the eight, rather than reading the
   * same eight backwards. The cards you get are different ones.
   */
  const tightestCodes = useMemo(
    () => tightestCodesOf(railRows, headroomMostLeft),
    [railRows, headroomMostLeft],
  );

  const toggleDiv = (code: string) =>
    setCollapsedDivs((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  // Start every division rolled up so the rail opens as a scannable index of
  // divisions rather than a wall of codes — expand the ones you're working in.
  // Seed once, when the job's data first arrives (railGroups is empty until
  // then); after that the user's toggles own the state, so we don't re-collapse.
  const didSeedCollapse = useRef(false);
  useEffect(() => {
    if (didSeedCollapse.current || railGroups.length === 0) return;
    didSeedCollapse.current = true;
    setCollapsedDivs(new Set(railGroups.map((g) => g.code)));
  }, [railGroups, setCollapsedDivs]);


  /**
   * Splitting Sunset off is a VIEW convenience and nothing more. Every budget
   * figure on the page (rail meters, per-bill chips, remaining, the
   * committed/draft split) reads `data.lines` / `data.bills` in full above, so
   * the split below never changes a number — only which pane a bill is listed
   * in.
   */
  const sunsetDocIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of data?.bills ?? []) if (isSunsetVendor(b.vendor)) s.add(b.id);
    return s;
  }, [data]);

  // The by-bill list, split in two: everything else in the main list, Sunset in
  // its own collapsible pane at the bottom.
  /**
   * The cost code the bill list is narrowed to, or null for the whole month.
   * Set by clicking a ring slice or its legend row — the rings answer "what is
   * this month made of", and the obvious next question is "show me those". It
   * carries a list of CODES rather than one, because the grey "Other" arc
   * stands for every code the ring folded away.
   */
  /** The bills list's Reviewed filter: "" all · "yes" · "no". */
  const [billReviewed, setBillReviewed] = useState<"" | "yes" | "no">("");
  const [billCodeFilter, setBillCodeFilter] = useState<{
    key: string;
    label: string;
    codes: string[];
    /** The ring slice's own colour, when the pick came from the ring — it is
     *  what ties the banner below to the arc that set it. */
    color?: string;
  } | null>(null);
  // The Tools card's filter and sort panels start folded; its icons open them.
  const [laborFilterOpen, setLaborFilterOpen] = useState(false);
  const [laborSortOpen, setLaborSortOpen] = useState(false);

  /**
   * The month's bills, narrowed to the picked codes. A bill is IN when any of
   * its lines is coded there — reading a code's bills means the whole bill, not
   * the one line that touched it, because the rest of that bill is the context
   * for why it did. Staged recodes count, through `codeOf`, so a line dragged
   * onto the picked code joins the list before Save.
   */
  const filteredBills = useMemo(() => {
    const all = (data?.bills ?? []).filter(
      (b) => !billReviewed || Boolean(b.reviewed) === (billReviewed === "yes"),
    );
    if (!billCodeFilter) return all;
    const want = new Set(billCodeFilter.codes);
    const keep = new Set<string>();
    for (const l of data?.lines ?? []) if (want.has(codeOf(l))) keep.add(l.docId);
    return all.filter((b) => keep.has(b.id));
  }, [data, billCodeFilter, billReviewed, codeOf]);

  /**
   * The cost codes this month's bills actually touch, for the list's own
   * dropdown — the twin of the labor list's "Cost code" select, so the two
   * lists are narrowed the same way. Read off the lines through `codeOf`, so a
   * staged recode moves a bill between options before Save. "" is the uncoded
   * bucket and is offered as its own row, because "which of these is still
   * uncoded" is the question the queue exists for.
   */
  const billCodeOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const l of data?.lines ?? []) {
      const code = codeOf(l);
      if (!seen.has(code)) seen.set(code, headroom.get(code)?.name || l.codeName || "");
    }
    return [...seen.entries()]
      .map(([number, name]) => ({ number, name }))
      .sort((a, b) => (a.number || "\uffff").localeCompare(b.number || "\uffff"));
  }, [data, codeOf, headroom]);

  const nonSunsetBills = useMemo(
    () => filteredBills.filter((b) => !sunsetDocIds.has(b.id)),
    [filteredBills, sunsetDocIds],
  );
  const sunsetBills = useMemo(
    () => filteredBills.filter((b) => sunsetDocIds.has(b.id)),
    [filteredBills, sunsetDocIds],
  );
  /** The two panes read end to end — the order a person works down the page,
   *  and so the order "the next bill" means after an approve. */
  const orderedBills = useMemo(
    () => [...nonSunsetBills, ...sunsetBills],
    [nonSunsetBills, sunsetBills],
  );
  // THE CARD OPENS IN THE CURRENT WINDOW (owner, 2026-11-30). The coding
  // column is sticky from xl, so the open bill stays put while the list beside
  // it scrolls with the page. Opening a bill or a time entry never scrolls the
  // page (it used to jump to the top); the pin holds the card once the page
  // scrolls past it. `stickyTop` clears the app header AND, on the Jobs
  // Hub from `pad` up, the pinned job name; measured on open only.
  const [stickyTop, setStickyTop] = useState(0);
  const scrollToWorkbench = useCallback(() => {
    const col = codingColRef.current;
    if (!col || !col.offsetParent) return 0;
    const top = chromeBottom() + 8;
    setStickyTop(top);
    return top;
  }, []);
  useLayoutEffect(() => {
    if (openDocId || openTimeId) scrollToWorkbench();
  }, [openDocId, openTimeId, scrollToWorkbench]);

  // Previous / next through the list, in the order it reads down the page.
  // The column is pinned, so the card and its buttons stay put on screen.
  const openIndex = orderedBills.findIndex((b) => b.id === openDocId);
  const stepBill = (dir: 1 | -1) => {
    const next = orderedBills[openIndex + dir];
    if (!next) return;
    if (sunsetDocIds.has(next.id)) setSunsetBlockOpen(true);
    driveMainWindowToDoc(jobId, next.id);
    setOpenTimeId(null);
    setOpenDocId(next.id);
  };
  // Up / Down arrows step the open bill, the same as Previous / Next. They
  // stand down while a field, a menu or a dialog has the keyboard, so a
  // select or a text box still uses its own arrows.
  const stepBillRef = useRef(stepBill);
  stepBillRef.current = stepBill;
  useEffect(() => {
    if (!openDocId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, select, textarea, [contenteditable='true'], [role='dialog'], [role='listbox']")) return;
      e.preventDefault();
      stepBillRef.current(e.key === "ArrowUp" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openDocId]);

  const sunsetTotal = useMemo(() => billsCostTotal(sunsetBills), [sunsetBills]);
  const nonSunsetTotal = useMemo(
    () => billsCostTotal(nonSunsetBills),
    [nonSunsetBills],
  );

  return {
    embed,
    c, params, router, billMove, startBillMove, belowXl, jobId, ym, setYm, sunsetBlockOpen,
    setSunsetBlockOpen, billBlockOpen, setBillBlockOpen, data, setData, closed, canWrite, loading,
    setLoading, refreshing, setRefreshing, shownKey, error, setError, staged, setStaged, edits,
    setEdits, taxEdits, setTaxEdits, typeEdits, setTypeEdits, combinePending, setCombinePending,
    openDocId, setOpenDocId, codingColRef, mode, setMode, summary, setSummary, summaryLoading,
    setSummaryLoading, summaryError, setSummaryError, summaryByCsi, setSummaryByCsi, recon,
    setRecon, reconNonce, setReconNonce, figure, lastFigure, onFigureChange, wide, ringScope,
    setRingScope, allTime, depositLeft, setDepositLeft, invoiced, setInvoiced, syncing, setSyncing,
    syncMsg, setSyncMsg, can, role, canTrack, canApprove, canManage, canSheetGap, trackingTarget,
    trackingChecked, trackingSync, setTrackingSync, trackingBusy, autoSyncAt, pinnedYm, preSend,
    preSendRunning, runPreSend, recheck, clear, unclear, canCheck, checkQueued, codeQuery,
    setCodeQuery, collapsedDivs, setCollapsedDivs, railCollapsed, setRailCollapsed, railHidden,
    toggleRailHidden, headroomMostLeft, setHeadroomMostLeft, leafById, timeBlockOpen,
    setTimeBlockOpen, openTimeId, setOpenTimeId, addTimeOpen, setAddTimeOpen, timeSelected,
    setTimeSelected, timeStaged, setTimeStaged, timeEdits, setTimeEdits, timeTouched, timeLeafOf,
    timeCodeOf, monthTime, monthTimeTotal, monthTimeHours, timeFilters, timeSelectedEntries,
    stageTimeSelection, stageTimeEdit, stageTimeType, timeTypeOf, undoTimeStage, toggleTimeFlag,
    markTimeApproved, openTime, timeCodeOptions, laborCardEntries, approvingTime, setApprovingTime,
    approveTime, linesByDoc, taxByDoc, billTax, taxDirty, lineOps, dirty, stagedCount, draftKey,
    restoreMsg, setRestoreMsg, restoreStartedRef, autosaveArmedRef, load, didHashScroll,
    leavesByCode, leafOf, codeOf, headroom, budgetByCode, costDonutRows, costDonutMonthRows,
    railRows, railGroups, tightestCodes, toggleDiv, didSeedCollapse, sunsetDocIds, billReviewed,
    setBillReviewed, billCodeFilter, setBillCodeFilter, laborFilterOpen, setLaborFilterOpen,
    laborSortOpen, setLaborSortOpen, filteredBills, billCodeOptions, nonSunsetBills, sunsetBills,
    orderedBills, stickyTop, setStickyTop, scrollToWorkbench, openIndex, stepBill, stepBillRef,
    sunsetTotal, nonSunsetTotal,
  };
}
