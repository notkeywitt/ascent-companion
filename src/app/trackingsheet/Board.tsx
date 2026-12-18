"use client";

import { createPortal } from "react-dom";
import { setUrlParam } from "@/lib/urlParam";
import Link from "next/link";
import {
  Banner,
  EmptyState,
  Loading,
  MetaLine,
  PageHeader,
  Select,
  Spinner,
  StatementBlock,
} from "@/components/ui";
import { JobPicker, WORKING_PHASES } from "@/components/JobPicker";
import { SplitGrid } from "@/components/SplitGrid";
import { money } from "./BillCodingCard";
import { DepositCard } from "./DepositCard";
import { BudgetRail } from "./BudgetRail";
import { CodeDrillSheet } from "./CodeDrillSheet";
import { InvoiceReconcile } from "@/components/InvoiceReconcile";
import { UncapturedBills } from "@/components/UncapturedBills";
import { TrackingSheetRisks } from "@/components/TrackingSheetRisks";
import { InvoicingTabs } from "@/components/InvoicingTabs";
import { billingMonths } from "@/lib/billingMonths";
import { MonthPicker } from "@/components/MonthPicker";
import { useBoard } from "./useBoard";
import { CenterCol, RingsBlock, SummaryBlock, TotalBlock } from "./BoardCenterCol";
import { CodingCol } from "./BoardCodingCol";
import { BoardAlerts, BoardOverlays } from "./BoardOverlays";
import { ClosingActions } from "./BoardClosing";

/**
 * Invoicing coding board — the desktop workbench for deciding which cost code
 * each of a month's expenditures should land on.
 *
 * The premise: the decision is "we're maxed out on Gypsum Drywall but have room
 * in Interior Finishes", and until now the bills and that headroom lived on
 * different screens (the bill page vs. the project's Google Tracking Sheet).
 * Here they share one: a cost-code reference rail on the left carrying live
 * budget headroom, the month's bills in the middle, and a coding drawer on the
 * right.
 *
 * STAGED, NOT SAVED. A recode updates the on-screen math immediately and
 * nothing else; JobTread is written only when you press Sync. That's what makes
 * "try moving this and see what it does to the budget" cheap.
 *
 * WHAT A RECODE IS. A bill line's cost code is derived by JobTread from the
 * budget leaf it's coded to, so re-pointing `jobCostItemId` is the whole edit —
 * verified live across 793 lines with zero divergence. Only cost codes that
 * already have a budget leaf can be targets; codes with none render dimmed,
 * because coding to them would mean inventing budget rows.
 *
 * Everything the board reads comes from /api/trackingsheet in one fetch.
 */
export type {
  BillRef,
  BoardEmbed,
  BoardPayload,
  BudgetItem,
  CostCodeTimeContributor,
  DrillBillRow,
  JobBillLine,
  JobCostContributors,
} from "./boardTypes";
import type { BoardEmbed } from "./boardTypes";

/** Per-cost-code money, after staged moves. */
// The budget math — Headroom, usedOf, remainingOf, isCommitted and the rail /
// ring builders — lives in ./headroom.ts, with its tests. The board's other
// money math (tax per bill, totals, the rail's groups, the lanes, hours) lives
// in ./boardMath.ts, with its tests.

/* <Meter> now lives in components/ui — the budget bar is the same object here,
   on the mobile headroom rail, and on any future page that shows spend against
   a budget, so it belongs to the design system rather than to this board. */

// State, figures and handlers: ./useBoardData + ./useBoard. The panels:
// BoardCenterCol (bills, labor, rings), BoardCodingCol, BoardOverlays,
// BoardClosing (the month's closing actions), BoardBillRow.
export function Board({ embed }: { embed?: BoardEmbed } = {}) {
  const s = useBoard(embed);
  const {
    belowXl, budgetByCode, c, can, canManage, canSheetGap, canWrite, codeDrill, codeQuery,
    collapsedDivs, contributorsError, contributorsLoading, data, dragLineIds, dragOverCode,
    drillBills, drillTime, dropHandlers, error, headerAddress, headerTitle, headLabel, headroom,
    headroomMostLeft, headSub, headValue, jobId, loading, noHover, onPickJob, openCodeDrill,
    openDocId, railCollapsed, railGroups, railHidden, railOff, railRows, recon, reconNonce,
    refreshing, scrollToWorkbench, setCodeDrill, setCodeQuery, setCollapsedDivs,
    setHeadroomMostLeft, setRailCollapsed, setRecon, setYm, tightestCodes, toggleDiv,
    toggleRailHidden, trackingSync, trackingTarget, wide, ym,
  } = s;

  // Defensive only: ClientInvoicing.tsx routes the no-job case to <AllJobs />
  // before this component ever mounts, so this is the guard for a direct render,
  // not a state the office can reach.
  if (!jobId) {
    return (
      <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">
        <PageHeader title={c("page.recode.title")} />
        <EmptyState>
          {c("recode.empty.noJob")}{" "}
          <Link href="/trackingsheet" className="text-accent underline">
            {c("recode.empty.noJobLink")}
          </Link>
          .
        </EmptyState>
      </main>
    );
  }

  /**
   * The billing month, as the desktop toolbar's control (lg up). Below lg the
   * title line carries Home's MonthPicker instead. CSS can hide a box but it
   * cannot move one between two parents, so the month renders twice and only
   * one copy is ever visible.
   */
  const monthSelect = (cls: string, id?: string) => (
    <Select
      id={id}
      value={ym}
      onChange={(e) => {
        setYm(e.target.value);
        // Into the address too, so the workspace tabs carry the month.
        setUrlParam("ym", e.target.value);
      }}
      className={cls}
      aria-label="Billing month"
    >
      {billingMonths().map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );

  // The budget column. In the hub it is its own tab (owner, 2026-12-05), never a column.
  const renderRail = (hidden: boolean, phoneHidden = false) => (
    <BudgetRail
              budgetByCode={budgetByCode}
              c={c}
              canSheetGap={canSheetGap}
              codeQuery={codeQuery}
              collapsedDivs={collapsedDivs}
              dragLineIds={dragLineIds}
              dragOverCode={dragOverCode}
              dropHandlers={dropHandlers}
              headroomMostLeft={headroomMostLeft}
              jobId={jobId}
              openCodeDrill={(code) => {
                scrollToWorkbench();
                openCodeDrill(code);
              }}
              railCollapsed={railCollapsed}
              railGroups={railGroups}
              railHidden={hidden}
              noHide={wide}
              phoneHidden={phoneHidden}
              railRows={railRows}
              setCodeQuery={setCodeQuery}
              setCollapsedDivs={setCollapsedDivs}
              setHeadroomMostLeft={setHeadroomMostLeft}
              setRailCollapsed={setRailCollapsed}
              tightestCodes={tightestCodes}
              toggleDiv={(code) => {
                scrollToWorkbench();
                toggleDiv(code);
              }}
              toggleRailHidden={toggleRailHidden}
              trackingTarget={trackingTarget}
            />
  );
  const Frame = embed ? "div" : "main";
  return (
    <Frame
      className={
        embed
          ? "flex w-full flex-col pb-[calc(6rem+env(safe-area-inset-bottom))]"
          : "flex w-full max-w-2xl flex-col px-4 pad:px-7 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 lg:max-w-[110rem]"
      }
    >
      {!embed && <InvoicingTabs ym={ym} />}
      {/* The title IS the picker — this page's subject is one job, so the name
          of the job and the control that changes it are the same thing. The
          address is INSIDE the title slot, not the header's `description`: the
          toolbar wraps below the title on a phone, so a description would print
          the address under the whole toolbar instead of under the job it
          names. */}
      {!embed && (
        <PageHeader
          titleSlot={
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex min-w-0 items-center gap-2">
                <JobPicker
                  variant="title"
                  value={jobId}
                  onChange={onPickJob}
                  fallbackLabel={headerTitle}
                  allLabel="All jobs"
                  allDescription="Every job's month, side by side"
                  showPhaseFilter
                  defaultPhases={WORKING_PHASES}
                  showToBeInvoiced={can("recode")}
                />
                {/* The month, in the empty half of the title line — it used to
                    take a labelled full-width row of its own under the address,
                    which is a lot of phone for one word and a year. Home's
                    picker, so the month reads the same on both pages. */}
                <MonthPicker
                  value={ym}
                  options={billingMonths()}
                  onChange={(next) => {
                    setYm(next);
                    setUrlParam("ym", next);
                  }}
                  className="ml-auto min-h-11 shrink-0 lg:hidden"
                />
              </div>
              {headerAddress && (
                <p className="mt-1 truncate text-sm text-neutral-500 dark:text-neutral-400">
                  {headerAddress}
                </p>
              )}
            </div>
          }
          actionsClassName="w-full min-w-0 items-center lg:w-auto"
          actions={
            // The toolbar carries the month and nothing else. Revert, Save
            // Changes and the staged-change count moved to the docked action bar
            // at the foot of the screen, which is now rendered at EVERY width:
            // the commit belongs where the coding happens, and the top of the
            // page is the one place you are not looking after dragging a line.
            <div className="flex w-full min-w-0 flex-col gap-3 lg:w-auto lg:flex-row lg:flex-wrap lg:items-center lg:justify-end">
              {/* The desktop copy of the month. */}
              <div className="flex w-full min-w-0 flex-col gap-1.5 lg:w-52">
                {monthSelect("hidden lg:block w-full", "recode-month")}
              </div>
            </div>
          }
        />
      )}

      {/* The month's headline figure — the one number worth reading from arm's
          length, so on a phone it comes FIRST, directly under the address, with
          the budget folded in under it. From lg up it heads the bills column
          instead, where the eye already starts. It renders on each side of that
          breakpoint because CSS can hide a box but cannot move one between two
          parents; it is a pure read of `recon`, so two mounts cost nothing.

          No accent rule over it — the page header's own brand hairline is a few
          lines up, and a second one read as a stray divider between the two. The
          `sub` line carries the split that matters at invoicing time: JobTread
          won't pull a draft onto an invoice, so the figure is what the month
          WILL bill and the approved half is what it can bill today. */}
      {!embed?.summarySlot && <StatementBlock
        rule={false}
        className="mb-4 lg:hidden"
        label={headLabel}
        value={headValue}
        sub={
          headSub
        }
      />}

      {/* This job's ingested bills that never reached JobTread — the green
          "all in JobTread" all-clear, or the amber "Not in JobTread" queue.
          Under the month's figure, which is the one thing asked to come first;
          this is the next, because the figure is only true if nothing is
          stranded outside JobTread. They're absent from every
          figure on this page (budget rail, "to be invoiced", coding queue)
          because none of it is in JobTread yet. Scoped to this job; the all-jobs
          view lists the rest. Renders nothing when the queue is empty. */}
      {jobId && !loading && canManage &&
        (wide ? (
          // The Jobs page: under the bills, not between the tabs and the lists (owner, 2026-12-05).
          <div className="order-last mt-4 empty:hidden">
            <UncapturedBills jobId={jobId} />
          </div>
        ) : (
          <UncapturedBills jobId={jobId} />
        ))}

      {wide && embed?.alertsSlot ? createPortal(<BoardAlerts s={s} />, embed.alertsSlot) : <BoardAlerts s={s} />}
      {trackingSync && (
        <div className="mb-4">
          {(trackingSync.status === "queued" || trackingSync.status === "running") && (
            <div className="flex items-center gap-1.5 text-xs text-neutral-500">
              <Spinner />
              {trackingSync.status === "queued"
                ? "Queued for the Tracking Sheet…"
                : "Syncing to the Tracking Sheet…"}
            </div>
          )}
          {trackingSync.status === "error" && (
            <Banner tone="error" className="!py-2 text-xs">
              Tracking Sheet: {trackingSync.error}
            </Banner>
          )}
          {trackingSync.status === "done" && trackingSync.result && (
            <>
              <p className="text-xs text-neutral-500">
                Tracking Sheet: wrote{" "}
                <span className="font-semibold">{trackingSync.result.rowCount}</span> row
                {trackingSync.result.rowCount === 1 ? "" : "s"} ·{" "}
                <span className="font-semibold">{money(trackingSync.result.total)}</span> ·{" "}
                <a
                  href={trackingSync.result.trackingSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-accent"
                >
                  {trackingSync.result.trackingSheetName}
                </a>
              </p>
              <TrackingSheetRisks
                unmatched={trackingSync.result.unmatched}
                deadColumns={trackingSync.result.deadColumns}
                compact
                className="mt-1.5 !py-2"
              />
            </>
          )}
        </div>
      )}
      {error && (
        <Banner tone="error" className="mb-4">
          {error}
        </Banner>
      )}

      {loading && <Loading label={c("recode.loading.billsAndBudget")} />}

      {/* A refresh keeps the board where it is and says so quietly here. */}
      {refreshing && (
        <MetaLine
          className="mb-2"
          items={[
            <>
              <Spinner /> Refreshing…
            </>,
          ]}
        />
      )}

      {/* What this month is worth, and whether JobTread is ready to bill it.
          Same endpoint and same rectangle the Invoicing page uses, so the two
          pages can't drift.

          The HEADLINE is everything the month will bill — invoiceable now PLUS
          bills still sitting in draft — because that's the figure you're working
          toward while coding. JobTread's own `remaining` excludes drafts (it
          won't pull a draft onto an invoice), which on a fully-draft month reads
          as $0.00 and looks broken next to an "Include drafts" toggle that's
          switched on. That distinction is real and still shown, but demoted to
          one line describing the state of JobTread rather than driving the
          number. */}
      {/* `order-last` (not a DOM move) is what drops this BELOW the bills list
          on a phone — where it's the last thing on screen, since the coding
          drawer is xl-only — while leaving it above the columns from lg up,
          exactly as before. It works because <main> is a flex column; the
          modals below are `fixed`, so they're out of flow and unaffected. */}
      {/* Embedded (the Jobs page) it stays mounted but unseen: it is what
          reads the to-be-invoiced figure (`onData`), and the owner wants the
          check's own sentences off that page (2026-11-01). */}
      {jobId && !loading && (
        <div className={embed ? "hidden" : "order-last mt-4 lg:order-none lg:mb-4 lg:mt-0"}>
          <InvoiceReconcile key={reconNonce} jobId={jobId} ym={ym} onData={setRecon} />
        </div>
      )}

      {/* `lg:order-1` pushes the whole workbench BELOW the month's closing-action
          row, which is DOM-later — so on desktop those buttons read directly
          under the "to be invoiced" figures instead of a full workbench away at
          the foot of the page. Nothing moves on a phone: the row is `order-last`
          there and this class starts at lg. */}
      {data && !loading && embed?.view === "budget" && (
        <div className="lg:order-1">{renderRail(false)}</div>
      )}
      {data && !loading && embed?.view !== "budget" && (
        <SplitGrid
          className={`lg:order-1 ${
            railOff ? "lg:grid-cols-[0px_minmax(0,1fr)] lg:gap-x-0" : "lg:grid-cols-2"
          }`}
          hideFirst={railOff}
          thirdOpen={Boolean(openDocId)}
          head={!embed?.summarySlot && !belowXl ? <SummaryBlock s={s} /> : undefined}
        >
          {wide ? <div /> : renderRail(railHidden, true)}

          <CenterCol s={s} />

          <CodingCol s={s} />
        </SplitGrid>
      )}

      {/* THE MONTH'S LAST STEP, on touch: approve the month's draft bills, then
          raise its invoice in JobTread. `order-last` drops it below the columns.

          Desktop does NOT render this row — the same three buttons ride in the
          commit bar below and appear when the pointer comes for that corner.
          Keeping both would put the month's terminal action on screen twice. */}
      {jobId && (
        <div className={`order-last mt-4 border-t border-line pt-4 ${noHover ? "" : "lg:hidden"}`}>
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2">
            <ClosingActions s={s} panel={false} />
          </div>
        </div>
      )}

      {/* The deposit card, at the foot of the page on every width. `order-last`
          puts it after the workbench (`lg:order-1`); it is DOM-before the
          sticky action bar, which also claims `order-last`, so the bar stays
          the last thing in the column. */}
      {jobId && !loading && canManage && (
        <div className="order-last">
          <DepositCard jobId={jobId} recon={recon} writes={canWrite} />
        </div>
      )}




      <CodeDrillSheet
        c={c}
        codeDrill={codeDrill}
        contributorsError={contributorsError}
        contributorsLoading={contributorsLoading}
        drillBills={drillBills}
        drillTime={drillTime}
        headroom={headroom}
        jobId={jobId}
        setCodeDrill={setCodeDrill}
      />



      <BoardOverlays s={s} />
      {/* With a `ringsSlot` too, the figure and the rings go to separate places
          in the job card (owner, 2026-11-06). */}
      {embed?.summarySlot &&
        createPortal(embed.ringsSlot !== undefined ? <TotalBlock s={s} /> : <SummaryBlock s={s} />, embed.summarySlot)}
      {embed?.ringsSlot && createPortal(<RingsBlock s={s} />, embed.ringsSlot)}
    </Frame>
  );
}
