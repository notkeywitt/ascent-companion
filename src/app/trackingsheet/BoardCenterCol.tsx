"use client";

import { Button, Card, SectionLabel, Segmented, Select, StatementBlock } from "@/components/ui";
import { CostDonuts } from "./CostDonuts";
import { money } from "./BillCodingCard";
import { jobToDateTotal } from "./boardMath";
import { FilterIconButton, SortIconButton } from "@/components/FilterSortButtons";
import { AllTimeLists } from "./AllTimeLists";
import { timeFilterCount, TimeFilterStrip, TimeRecodeCard } from "@/components/TimeEntryList";
import { BillListView, UNCODED_KEY } from "./BillListView";
import { UNCODED } from "@/lib/timeEntryDates";
import { CodeLanesView } from "./CodeLanesView";
import { BillingSummaryView } from "./BillingSummaryView";
import { monthLabel } from "@/lib/billingMonths";
import { JobCard } from "@/app/labor/JobCard";
import type { BillRef } from "./boardTypes";
import type { BoardState } from "./useBoard";
import { billRow } from "./BoardBillRow";
import { InvoiceAction } from "./BoardClosing";

  // The month's bills column (the CENTRE of the board).
  // The month's to-be-invoiced figure and its rings — the head of the bills
  // column, or the Jobs page's job card when it hands the board a slot.
export function TotalBlock({ s }: { s: BoardState }) {
  const {
    allTime, allTimeRingRows, depositLeft, embed, headLabel, headSub, headValue, invoiced,
  } = s;
  return (
    <>
      {/* The desktop copy of the headline figure — see the mobile one
          under the page header for why there are two. */}
      <StatementBlock
        rule={false}
        className={embed?.summarySlot ? "" : "mb-4 hidden lg:block"}
        // All Time on the Jobs page: the job's cost to date, bills and labor,
        // from the same read as its All Time rings (owner, 2026-11-02).
        label={allTime ? "Job to date" : headLabel}
        value={
          allTime ? (
            <>
              {allTimeRingRows
                ? money(jobToDateTotal(allTimeRingRows))
                : "—"}
              {invoiced !== null && (
                <span className="mt-1 block text-sm font-semibold tracking-normal text-neutral-500 dark:text-neutral-400">
                  Invoiced: {money(invoiced)}
                </span>
              )}
            </>
          ) : (
            headValue
          )
        }
        // The Jobs page shows the deposit left, in both scopes, instead of the
        // approved/drafts split (owner, 2026-11-02).
        sub={
          embed?.summarySlot
            ? depositLeft
              ? `Deposit: ${money(depositLeft.left)} left of ${money(depositLeft.deposit)}`
              : undefined
            : headSub
        }
      />
    </>
  );
}

export function RingsBlock({ s }: { s: BoardState }) {
  const {
    allTimeRingRows, billCodeFilter, costDonutMonthRows, costDonutRows, donutDetail, embed,
    ensureContributors, setBillCodeFilter, setRingScope, setTimeBlockOpen, timeFilters, ym,
  } = s;
  return (
    <>
      {/* Where the money went, by cost code — bills in one ring, labor in
          the other. Opens on the SELECTED MONTH, which is what this page
          is for; the caption switches it to the whole job. It heads the
          bills column because that is where the eye starts, and because
          it frames the list under it: the rail answers "is there room in
          06 20 00", these answer "what is this month made of". Folded on
          a phone, open from lg. */}
      {(
      <CostDonuts
        month={costDonutMonthRows}
        jobToDate={(embed && allTimeRingRows) || costDonutRows}
        monthLabel={monthLabel(ym)}
        detail={donutDetail}
        ringSize={embed?.summarySlot ? 60 : undefined}
        compact={!!embed?.summarySlot}
        scopeSlot={embed?.summarySlot ? embed.scopeSlot ?? null : undefined}
        onScopeChange={
          embed
            ? (s) => {
                setRingScope(s);
                embed.onScopeChange?.(s);
              }
            : undefined
        }
        // Clicking a slice narrows the list under it. The rings say what
        // the month is made of; this is the way from that answer into the
        // bills behind it.
        onSelect={setBillCodeFilter}
        selectedKey={billCodeFilter?.key ?? null}
        // …and the labor ring narrows the LABOR list, through the same
        // code filter its own dropdown sets. Opening the block is part of
        // the click: a filter applied to a folded list is a click that
        // appears to do nothing.
        onSelectLabor={(sel) => {
          timeFilters.setCode(sel?.codes[0] ?? "");
          if (sel) setTimeBlockOpen(true);
        }}
        selectedLaborKey={timeFilters.code || null}
        // The job-scope card needs the whole-job contributors; the month
        // scope needs nothing. Fetching on first hover keeps a page load
        // that never touches the rings free of it.
        onDetailWanted={(scope) => {
          if (scope === "job") ensureContributors();
        }}
      />
      )}
    </>
  );
}

export function SummaryBlock({ s }: { s: BoardState }) {
  return (
    <>
      <TotalBlock s={s} />
      <RingsBlock s={s} />
    </>
  );
}

export function CenterCol({ s }: { s: BoardState }) {
  const {
    allApproved, allTime, approveTime, approving, approvingTime, beginDrag, belowXl, billBlockOpen,
    billCodeFilter, billReviewed, c, can, canWrite, contributors, contributorsError,
    contributorsLoading, data, dirty, draftBills, dragLineIds, dragOverCode, driftMarks,
    dropHandlers, embed, endDrag, filteredBills, jobId, laborCardEntries, laborFilterOpen,
    laborSortOpen, laborToApprove, laneRows, load, markTimeApproved, mode, monthTime,
    nonSunsetBills, nonSunsetTotal, openBillInPlace, openTimeId, railHidden, recon, setAddTimeOpen,
    setApproveMsg, setApproveOpen, setApproveWithLabor, setBillBlockOpen, setBillCodeFilter,
    setBillReviewed, setLaborFilterOpen, setLaborSortOpen, setMode, setOpenDocId, setOpenTimeId,
    setSummaryByCsi, setSunsetBlockOpen, setTimeBlockOpen, setTimeSelected, sharedCodeOptions,
    showApprove, staged, stageTimeSelection, stageTimeType, summary, summaryByCsi, summaryError,
    summaryLoading, sunsetBills, sunsetBlockOpen, sunsetTotal, syncing, timeBlockOpen,
    timeCodeOptions, timeFilters, timeHeadroomFor, timeLeafOf, timeSelected, timeSelectedEntries,
    timeStaged, timeTouched, timeTypeOf, toggleRailHidden, toggleTimeFlag, undoTimeStage, wide, ym,
  } = s;
  const groupSwitch = (
    <Segmented
      label="Group bills"
      value={mode}
      onChange={setMode}
      options={[
        { value: "bill", label: "By bill" },
        { value: "code", label: "By cost code" },
        { value: "summary", label: "Summary" },
      ]}
    />
  );
  const renderBillCard = (b: BillRef) => billRow(b, s);
  return (
    <>
    {/* ─────────── CENTRE: the month's bills ─────────── */}
    <section className={`min-w-0 ${wide ? "2xl:rounded-card 2xl:border 2xl:border-line-soft 2xl:bg-neutral-50 2xl:p-3 2xl:dark:bg-white/[0.03]" : ""}`}>
      {/* Embedded with a `summarySlot`, the Jobs page shows these in its
          job card instead (createPortal at the foot of the board). */}
      {/* From xl it heads the bills AND coding columns (SplitGrid's `head`). */}
      {/* THE TOOLS CARD: ONE filter and ONE sort for the labor and bills lists,
          and Add note, above both, on every layout (owner, 2026-12-13: the
          lists' own buttons are gone). It is outside both lists, so it works
          with either one open or shut. The cost code and Reviewed narrow both
          lists; people and dates narrow labor only (a bill has neither). On a
          phone it takes the budget column's place (the budget is not drawn
          there), directly over Labor (owner, 2026-12-13: it sat under the
          Jobs page's job card for a day, with a gap above Labor). */}
      {!allTime && (
        <Card pad={false} className="mb-2 overflow-hidden">
          <div className="flex min-h-11 items-center gap-1.5 px-3 py-2">
            <span className="mr-auto" aria-hidden />
            <FilterIconButton
              open={laborFilterOpen}
              onClick={() => setLaborFilterOpen((o) => !o)}
              label="Filter bills and labor"
              count={timeFilterCount(timeFilters) + (billCodeFilter && !timeFilters.code ? 1 : 0) + (billReviewed && !timeFilters.reviewed ? 1 : 0)}
            />
            <SortIconButton
              open={laborSortOpen}
              onClick={() => setLaborSortOpen((o) => !o)}
              label="Group bills and labor"
            />
            {/* Approve All, once every draft bill on the job is reviewed (owner,
                2026-12-08). The same confirm as the closing actions' Approve.
                Once every bill is approved it becomes the invoice button
                (owner, 2026-12-10), unless labor is still waiting. */}
            {showApprove && allApproved && laborToApprove.length === 0 && <InvoiceAction s={s} small />}
            {showApprove &&
              (draftBills.length > 0 || laborToApprove.length > 0) &&
              draftBills.every((b) => b.reviewed) && (
              <Button
                size="xs"
                onClick={() => {
                  setApproveMsg(null);
                  setApproveWithLabor(true);
                  setApproveOpen(true);
                }}
                disabled={dirty || syncing || approving}
                title={dirty ? "Save staged coding changes to JobTread first" : undefined}
              >
                Approve All
              </Button>
            )}
            {/* A phone has the job card's own Add note in its Notes, just
                above: one is enough there (DESIGN.md). */}
            {embed?.onAddNote && (
              <Button size="xs" variant="outline" onClick={embed.onAddNote} className="max-pad:hidden">
                Add note
              </Button>
            )}
          </div>
          {laborFilterOpen && (
            <>
              <div className="border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50">
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Cost code · bills and labor
                </div>
                <Select
                  aria-label="Cost code for bills and labor"
                  value={billCodeFilter?.key ?? (timeFilters.code === UNCODED ? UNCODED_KEY : timeFilters.code)}
                  onChange={(e) => {
                    const v = e.target.value;
                    timeFilters.setCode(v === UNCODED_KEY ? UNCODED : v);
                    if (!v) return setBillCodeFilter(null);
                    if (v === UNCODED_KEY) return setBillCodeFilter({ key: v, label: "Uncoded", codes: [""] });
                    const name = sharedCodeOptions.find((o) => o.number === v)?.name;
                    setBillCodeFilter({ key: v, label: name ? `${v} ${name}` : v, codes: [v] });
                  }}
                  className="!py-1 !text-xs"
                >
                  <option value="">All codes</option>
                  {sharedCodeOptions.map((o) => (
                    <option key={o.number || UNCODED_KEY} value={o.number || UNCODED_KEY}>
                      {o.number ? `${o.number} ${o.name}`.trim() : "Uncoded"}
                    </option>
                  ))}
                  {/* A ring slice can name a set of codes ("Other"). */}
                  {billCodeFilter && billCodeFilter.codes.length > 1 && (
                    <option value={billCodeFilter.key}>{billCodeFilter.label}</option>
                  )}
                </Select>
                <div className="mb-1 mt-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Reviewed · bills and labor
                </div>
                <Select
                  aria-label="Reviewed, for bills and labor"
                  value={billReviewed}
                  onChange={(e) => {
                    const v = e.target.value as "" | "yes" | "no";
                    setBillReviewed(v);
                    timeFilters.setReviewed(v);
                  }}
                  className="!py-1 !text-xs"
                >
                  <option value="">All</option>
                  <option value="yes">Reviewed</option>
                  <option value="no">Not reviewed</option>
                </Select>
              </div>
              {monthTime.length > 0 && <TimeFilterStrip filters={timeFilters} hideGroup hideCode hideReviewed />}
            </>
          )}
          {laborSortOpen && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line-soft bg-neutral-50 px-3 py-2 dark:bg-ink-raised/50">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                  Group by
                </span>
                {groupSwitch}
              </div>
            </div>
          )}
        </Card>
      )}

      {!embed?.summarySlot && belowXl && <SummaryBlock s={s} />}

      {allTime ? (
        <AllTimeLists data={contributors} loading={contributorsLoading} error={contributorsError} />
      ) : (
      <>

      {/* THE LISTS' OWN ROW — what is being filtered on the left, how the
          bills are arranged on the right.
    
          It used to carry "17 bills · $64,293.88" under a brand rule, and
          that line said nothing the three block headers below do not say
          better and per-block. What the spot is FOR is the thing there is
          no other room for: a filter that silently drops two thirds of
          the month off the page. */}
      {!wide && (railHidden || billCodeFilter) && (
      <div className={`mb-2 flex-wrap items-center justify-between gap-2 ${billCodeFilter ? "flex" : "hidden lg:flex"}`}>
        <div className="flex min-w-0 items-center gap-3">
        {/* The budget column's way back, styled as the page's headings, in
            this row so it costs no height (owner, 2026-11-02). Desktop
            only: below lg the rail folds under its own heading. */}
        {railHidden && (
          <button
            type="button"
            onClick={toggleRailHidden}
            title="Show the budget column"
            className="hidden shrink-0 items-center gap-2.5 transition hover:text-accent lg:flex"
          >
            <span aria-hidden className="h-0.5 w-5 shrink-0 rounded-pill bg-brand" />
            <SectionLabel>Budget</SectionLabel>
            <span aria-hidden className="text-[9px] text-neutral-500 dark:text-neutral-400">
              →
            </span>
          </button>
        )}
        {billCodeFilter ? (
          <button
            type="button"
            onClick={() => setBillCodeFilter(null)}
            title="Clear this cost-code filter"
            className="flex min-w-0 max-w-full items-center gap-2 rounded-control border border-accent bg-accent/10 py-1.5 pl-2.5 pr-2 text-left transition hover:bg-accent/20"
          >
            {/* The arc's own colour, so the banner and the slice that set
                it are visibly the same thing. Falls back to the accent
                when the pick came from the dropdown instead. */}
            <span
              aria-hidden
              className="h-3 w-3 shrink-0 rounded-sm"
              style={{ backgroundColor: billCodeFilter.color ?? "var(--accent)" }}
            />
            <span className="min-w-0 truncate">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                Filtered to
              </span>{" "}
              <span className="text-sm font-semibold">{billCodeFilter.label}</span>
              <span className="ml-2 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                {filteredBills.length} of {data?.bills.length ?? 0} bill
                {data?.bills.length === 1 ? "" : "s"}
              </span>
            </span>
            <span
              aria-hidden
              className="shrink-0 text-sm font-semibold text-neutral-500 dark:text-neutral-400"
            >
              ✕
            </span>
          </button>
        ) : null}
        </div>
      </div>
      )}
    
      {/* ---- this month's time entries ----
          THE LABOR CARD the Labor page draws (src/app/labor/JobCard.tsx), so
          a change to it shows on both pages: employee, then cost code, then
          the entries, each level collapsible. Not a drop target: a time
          entry is coded on its own, and this board's drag only moves bill
          lines. Tick entries to recode them together (the drawer takes the
          coding column); tap one to fix its hours, day, code or job. ---- */}
      {mode !== "summary" && (
        <div id="labor-block" className="mb-2 scroll-mt-20">
          <JobCard
            jobId={jobId}
            name="Labor"
            list={laborCardEntries}
            writes={canWrite}
            budget={null}
            leaves={undefined}
            openId={openTimeId ?? ""}
            selected={timeSelected}
            staged={timeTouched}
            drafts={{}}
            onToggle={(id) =>
              setTimeSelected((s) => {
                const next = new Set(s);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onToggleAll={(ids, on) =>
              setTimeSelected((s) => {
                const next = new Set(s);
                for (const id of ids) {
                  if (on) next.add(id);
                  else next.delete(id);
                }
                return next;
              })
            }
            changes={null}
            adding={false}
            approving={approvingTime}
            onOpen={(e) => {
              setOpenDocId(null);
              setOpenTimeId((cur) => (cur === e.id ? null : e.id));
            }}
            // Logging FOR somebody: /employee-time can only log for the person signed in.
            onAdd={() => setAddTimeOpen(true)}
            onCancelAdd={() => setAddTimeOpen(false)}
            onApprove={(e) => void approveTime(e.id)}
            accepting={false}
            onAccept={() => {}}
            onSaved={() => void load()}
            ym={ym}
            drift={driftMarks.time}
            link={
              can("labor")
                ? { href: `/labor?jobId=${encodeURIComponent(jobId)}&period=month&date=${ym}-01`, label: "Labor ↗" }
                : null
            }
            bottom={
              // BELOW xl the coding column isn't rendered, so the recode drawer
              // sits inline under the entries it acts on.
              belowXl && timeSelectedEntries.length > 0 ? (
                <div className="border-t border-line-soft p-3">
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <SectionLabel>Recode time</SectionLabel>
                    <Button variant="ghost" size="xs" onClick={() => setTimeSelected(new Set())}>
                      Clear selection
                    </Button>
                  </div>
                  <TimeRecodeCard
                    entries={timeSelectedEntries}
                    jobId={jobId}
                    codeOptions={timeCodeOptions}
                    leafOf={timeLeafOf}
                    onPick={stageTimeSelection}
                    typeOf={timeTypeOf}
                    onPickRate={stageTimeType}
                    isStaged={(t) => timeStaged.has(t.id)}
                    onUndo={undoTimeStage}
                    onApproved={markTimeApproved}
                    writes={canWrite}
                  />
                </div>
              ) : null
            }
            open={timeBlockOpen}
            onOpenChange={setTimeBlockOpen}
            onFlag={(id, flagged) => void toggleTimeFlag(id, flagged)}
            headroomFor={timeHeadroomFor}
            slim
          />
        </div>
      )}

      <BillingSummaryView
        onOpenBill={openBillInPlace}
        c={c}
        jobId={jobId}
        mode={mode}
        recon={recon}
        setSummaryByCsi={setSummaryByCsi}
        summary={summary}
        summaryByCsi={summaryByCsi}
        summaryError={summaryError}
        summaryLoading={summaryLoading}
        ym={ym}
      />
    
      <CodeLanesView
        beginDrag={beginDrag}
        belowXl={belowXl}
        onOpenBill={openBillInPlace}
        c={c}
        dragLineIds={dragLineIds}
        dragOverCode={dragOverCode}
        dropHandlers={dropHandlers}
        endDrag={endDrag}
        jobId={jobId}
        laneRows={laneRows}
        mode={mode}
        setOpenDocId={setOpenDocId}
        setOpenTimeId={setOpenTimeId}
        staged={staged}
        ym={ym}
      />
    
      <BillListView
        billBlockOpen={billBlockOpen}
        billCodeFilter={billCodeFilter}
        c={c}
        filteredBills={filteredBills}
        mode={mode}
        nonSunsetBills={nonSunsetBills}
        nonSunsetTotal={nonSunsetTotal}
        renderBillCard={renderBillCard}
        setBillBlockOpen={setBillBlockOpen}
        setBillCodeFilter={setBillCodeFilter}
        setSunsetBlockOpen={setSunsetBlockOpen}
        sunsetBills={sunsetBills}
        sunsetBlockOpen={sunsetBlockOpen}
        sunsetTotal={sunsetTotal}
      />
      </>
      )}
    </section>
    </>
  );
}
