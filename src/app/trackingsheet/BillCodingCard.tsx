"use client";

import { APPROVE_SEND } from "@/lib/approveCopy";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { Menu, MenuItem, MenuSeparator } from "@/components/Menu";
import { useAccess } from "@/components/AccessProvider";
import { BillTaskLink } from "@/app/schedule/BillTaskLink";
import { BillStatusBadge } from "@/components/BillStatusBadge";
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  SectionLabel,
  Segmented,
  Spinner,
} from "@/components/ui";
import { InvoiceAttachment } from "@/components/InvoiceViewer";
import { money, money0 } from "@/lib/money";
import type { CodingCardCtl } from "./billCodingTypes";
import { quietSm } from "./DraftLineFields";
import { useDriveBackup } from "./useDriveBackup";
import { useBillCodingTools } from "./useBillCodingTools";
import { BillActions } from "./BillActions";
import { BillCodingLines } from "./BillCodingLines";
import { BillCodingDialogs } from "./BillCodingDialogs";
export { money, money0 };
export type { BillFile, CodingBill, CodingLine, CodingCardCtl } from "./billCodingTypes";

/**
 * THE CODING CARD — the one place a vendor bill gets coded, wherever you
 * reached it from.
 *
 * Tracking Sheets shows this card in two different contexts:
 *
 *   - with a job selected, as the right column of the job workbench (Board.tsx),
 *     against that job's month of bills;
 *   - with NO job selected, as the right column of the needs-coding queue
 *     (DraftWorkbench.tsx), against whichever draft in the all-jobs list is
 *     picked.
 *
 * They used to be two hand-written cards, which is exactly how they drifted:
 * an edit to one (the Bill Number field, say) simply didn't appear in the
 * other. So the MARKUP lives here once and both callers render it. What
 * differs between them — where the bill came from, how a write is refreshed,
 * whether coding is staged for a page-level Sync or saved a bill at a time —
 * is supplied through `CodingCardCtl` and never forked inside the JSX.
 *
 * Adding something to the card? Add it here, and both surfaces get it.
 */

/** Re-exported: this card owned it before /bill wanted the same answer. */
export { isImageFile, flatImageSrc } from "@/components/InvoiceViewer";

export function BillCodingCard({ ctl }: { ctl: CodingCardCtl }) {
  const {
    bill,
    lines,
    math,
    jobId,
    c,
    writes,
    staged,
    edits,
    toggleReviewed,
    setDueDate,
    dueDateSaving,
    setBillType,
    review,
    approveBill,
    approvingBill,
    approveBlocked,
    combineSelected,
    toggleCombineSel,
    canCombine,
    combining,
    combineRows,
    combineMsg,
    combinePending,
    cancelCombine,
    combineCodeSet,
    combineHasEdit,
    reloadBill,
    filesLoading,
    standalone = false,
    scrollWithPage = false,
    scanMaxHClass = "max-h-[32rem]",
    actionsSlot,
    actionsBar = false,
  } = ctl;
  /** Docked in a sticky column: capped at the viewport, scrolling inside itself. */
  const boxed = !standalone && !scrollWithPage;
  /** The zoomed scan opens to the left of this, so the lines stay beside it:
   *  the card, or — when the scan sits beside the lines (`wide`) — the lines'
   *  own column, so the zoom covers the small scan too (owner, 2026-11-01). */
  const cardRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  /** Docked (Tracking Sheets, the popup), the scan goes beside the lines once
      the card BODY is wide enough for both — its own width, not the screen's,
      because the board's columns are dragged to any size. 44rem is two
      phone-width columns: the lines need no less than a phone gives them. */
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!bodyEl || standalone) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 704));
    ro.observe(bodyEl);
    return () => ro.disconnect();
  }, [bodyEl, standalone]);
  // Either field can say Expense — "Push as Expense" may be set in JobTread alone.
  const isExpense = bill?.qboDocumentType === "purchase" || bill?.name === "Expense";

  // The bill's Drive backup, beside the JobTread attachment the hosts fetch.
  const drive = useDriveBackup(bill?.id);

  // "Recode All Lines" is a BUTTON that opens a dialog, never an open cost-code
  // field sitting above the list — inline, that field read as the first line's
  // own code. The button moved to the top of the list; the picker did not.
  /**
   * Client access — open on demand, never on mount. The list costs two JobTread
   * reads, and a card that opened them for every bill you click would pay for
   * them on the many bills nobody shares.
   */
  const [accessOpen, setAccessOpen] = useState(false);

  const tools = useBillCodingTools(ctl);
  const {
    setRecodeAllOpen,
    splitRunning,
    createFileMsg,
    setCreateFileOpen,
    shownFiles,
    setReplaceOpen,
    combineOpen,
    setCombineOpen,
    showRecodeAll,
    manage,
    showCombine,
    showBuyback,
    shownTotal,
    openBuyback,
    buybackBusy,
    buybackRunning,
    showSplit,
    openSplit,
  } = tools;

  const billActions = bill ? (
    <BillActions
      ctl={ctl}
      bill={bill}
      shownFiles={shownFiles}
      drive={drive}
      manage={manage}
      accessOpen={accessOpen}
      setAccessOpen={setAccessOpen}
    />
  ) : null;
  /** The card's own Actions footer, for a host with no actions menu. */
  const [footerOpen, setFooterOpen] = useState(false);
  /** The Bill / Expense pills, in the card's header or in the wide layout's bar. */
  const typeToggle = bill && setBillType ? (
    manage ? (
      <span
        className="inline-flex"
        title="Bill: paid later, on terms. Expense: already paid. QuickBooks records it the same way."
      >
        <Segmented
          label="Bill or expense"
          value={isExpense ? "Expense" : "Bill"}
          options={[
            { value: "Bill", label: "Bill" },
            { value: "Expense", label: "Expense" },
          ]}
          onChange={(t) => {
            const on = (isExpense ? "Expense" : "Bill") === t;
            const qbo = t === "Expense" ? "purchase" : "bill";
            // "On" trusts either field, so a tap on it still writes when the two disagree.
            if (!on || bill.name !== t || (bill.qboDocumentType ?? "bill") !== qbo) setBillType(t);
          }}
        />
      </span>
    ) : (
      <span className="font-semibold text-neutral-700 dark:text-neutral-300">{isExpense ? "Expense" : "Bill"}</span>
    )
  ) : null;
  // Due date as ONE chip: the word and the date never part, and the date field
  // is wide enough that a phone draws "Dec 16, 2026" on one line instead of
  // stacking it three high in a squeezed column.
  const dueBox = bill ? (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <label className="relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-page py-0.5 pl-2.5 pr-1 text-xs dark:bg-ink-raised text-neutral-500 dark:text-neutral-400">
        <span className="font-semibold">Due</span>
        {/* No date yet: a quiet dash, with the date field laid invisibly over the
            pill so a tap still opens the date picker. */}
        {!bill.dueDate && <span className="px-1.5 py-1 tabular-nums">—</span>}
        <input
          type="date"
          value={(bill.dueDate ?? "").slice(0, 10)}
          min={(bill.issueDate ?? "").slice(0, 10) || undefined}
          disabled={!setDueDate || !manage || Boolean(dueDateSaving)}
          onChange={(e) => setDueDate?.(e.target.value)}
          title="Payment due — the date this vendor invoice has to be paid. JobTread calls it Payment Due."
          className={`${quietSm} whitespace-nowrap !rounded-pill text-neutral-800 tabular-nums disabled:opacity-60 dark:text-neutral-100 ${
            bill.dueDate ? "w-[9.5rem] min-w-[9.5rem]" : "absolute inset-0 h-full w-full cursor-pointer opacity-0"
          }`}
        />
      </label>
      {/* A bill with no due date is not undated — it is on net terms, and
          saying which is the difference between "nobody filled this in" and
          "30 days from the bill date". */}
      {!bill.dueDate && bill.dueDays ? (
        <span className="text-xs text-neutral-500 dark:text-neutral-400">net-{bill.dueDays}</span>
      ) : null}
      {dueDateSaving && <Spinner />}
    </span>
  ) : null;
  const [linkTaskOpen, setLinkTaskOpen] = useState(false);
  const canLinkTask = useAccess().can("schedule-links") && bill?.status !== "denied" && !!jobId;
  // The phone's Tools menu also carries what the one-row header has no room for.
  const phoneTools = Boolean(bill && standalone && !actionsBar);
  // Phone: the same due date as a compact chip. The date field lies invisibly over
  // it, so a tap still opens the picker; no date reads "Due —".
  const dueChipPhone = bill ? (
    <label
      className={`relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border border-line bg-page px-2 py-0.5 text-xs tabular-nums dark:bg-ink-raised ${
        setDueDate && manage ? "cursor-pointer" : ""
      }`}
    >
      <span className="font-semibold">Due</span>
      <span>{bill.dueDate ? bill.dueDate.slice(5, 10) : "—"}</span>
      <Input
        type="date"
        aria-label="Payment due date"
        value={(bill.dueDate ?? "").slice(0, 10)}
        min={(bill.issueDate ?? "").slice(0, 10) || undefined}
        disabled={!setDueDate || !manage || Boolean(dueDateSaving)}
        onChange={(e) => setDueDate?.(e.target.value)}
        className="absolute inset-0 !h-full !min-h-0 w-full cursor-pointer !border-0 !bg-transparent !p-0 opacity-0 disabled:cursor-default"
      />
    </label>
  ) : null;
  const actionsDialog = bill ? (
    <Dialog
                    size="md"
                    onClose={() => setFooterOpen(false)}
                    title="Bill actions"
                    footer={
                      <Button variant="secondary" size="xs" onClick={() => setFooterOpen(false)}>
                        Close
                      </Button>
                    }
                  >
                    {actionsBar && bill.reviewed && (
                      <Button
                        variant="secondary"
                        size="xs"
                        className="mb-4 w-full"
                        onClick={() => {
                          toggleReviewed(bill.id, false);
                          setFooterOpen(false);
                        }}
                      >
                        Un-review this bill
                      </Button>
                    )}
                    {billActions}
                  </Dialog>
  ) : null;

  return (
    <>
      {/* THE HEIGHT CAP GOES ON THIS WRAPPER, not on the Card, and that is the
        whole point of the wrapper: the cap is measured from the top of the
        sticky column, and the "Coding" caption sits inside that column too. Cap
        the Card alone and the card ends one caption's height too low — which is
        how Filing kept landing behind the commit bar. Capping the pair spends
        the same budget the column actually has.
        Docked only. Standalone or scrollWithPage the PAGE scrolls, and capping
        here would put a scrollbox inside a scrollbox. */}
      <div ref={cardRef} className={boxed ? "flex max-h-below-header flex-col" : ""}>
        {!standalone && !ctl.hideLabel && <SectionLabel className="mb-2">Coding</SectionLabel>}
        {/* THE BILL'S BUTTON BAR (Jobs page, wide layout): the same card as the Tools bar,
            above the bill, so the two line up across the page. */}
        {bill && actionsBar && (
          <Card pad={false} className="mb-2 shrink-0">
            <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-3 py-2">
              {ctl.step && (
                <span className="flex items-center">
                  <IconButton
                    label="Previous bill"
                    disabled={!ctl.step.prev}
                    onClick={ctl.step.prev}
                    className="!h-7 !w-7 text-base"
                  >
                    ‹
                  </IconButton>
                  <IconButton
                    label="Next bill"
                    disabled={!ctl.step.next}
                    onClick={ctl.step.next}
                    className="!h-7 !w-7 text-base"
                  >
                    ›
                  </IconButton>
                </span>
              )}
              {typeToggle}
              <BillTaskLink
                docId={bill.id}
                jobId={jobId}
                voided={bill.status === "denied"}
                className="!min-h-0 !rounded-control !border-accent !bg-transparent !px-2.5 !py-1.5 !text-accent hover:!bg-accent/10"
              />
              {actionsSlot === undefined && (
                <Button variant="outline" size="xs" aria-haspopup="dialog" onClick={() => setFooterOpen(true)}>
                  Bill actions
                </Button>
              )}
              {/* Mark reviewed, then the same spot approves (a draft) — un-review is in Bill actions. */}
              {!bill.reviewed ? (
                <Button variant="outline" size="xs" className="ml-auto" onClick={() => toggleReviewed(bill.id, true)}>
                  Mark reviewed
                </Button>
              ) : approveBill && bill.status === "draft" ? (
                <Button
                  size="xs"
                  className="ml-auto"
                  onClick={() => approveBill(bill.id)}
                  disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                  title={approveBlocked ?? undefined}
                >
                  {approvingBill ? "Approving…" : APPROVE_SEND}
                </Button>
              ) : (
                <span className="ml-auto px-1 text-xs font-semibold text-accent">✓ Reviewed</span>
              )}
              {review && (
                <IconButton
                  disabled={review.saving}
                  onClick={() => review.save(!review.flagged)}
                  label={review.flagged ? "Clear the review flag" : "Flag for review"}
                  aria-pressed={review.flagged}
                  className={`!h-7 !w-7 text-sm ${review.flagged ? "!bg-warn/15 !text-warn" : ""}`}
                >
                  {review.saving ? <Spinner /> : "⚑"}
                </IconButton>
              )}
            </div>
            {footerOpen && actionsDialog}
          </Card>
        )}
        {!bill ? (
          <EmptyState>{c("recode.empty.selectBill")}</EmptyState>
        ) : (
          // Docked, the card is a flex column of two parts: a header that stays,
          // and a body that scrolls. `min-h-0 flex-1` lets it take what the capped
          // wrapper has left. `pad={false}` because the two parts need their own
          // padding — the header's has to reach the card edge for its hairline.
          <Card
            pad={false}
            className={
              // Standalone on a desktop the card is a two-column grid: the
              // scan pinned on the left for its full height, and on the right
              // the bill's summary over its lines, so the invoice and the
              // coding read side by side. The body below steps aside
              // (`lg:contents`) so its two parts are the grid's own cells.
              standalone
                ? "p-2 pad:p-5 lg:grid lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8"
                : boxed
                  ? "flex min-h-0 flex-1 flex-col"
                  : ""
            }
          >
            {/* THE HEADER STAYS PUT. Vendor and total are what you check every
            line against, so they must not scroll away with the bill.
            Three rows, each with one job: who and how much; what state the
            bill is in (lines, status, type, due date); what to do next. They
            used to share two crowded rows, which wrapped the due date into a
            sliver and pushed the buttons onto lines of their own at random.
            Standalone on a desktop it is the right-hand column's top, beside
            the scan (the Card's grid below). */}
            <div
              className={
                standalone
                  ? "mb-2 pad:mb-4 pad:border-b pad:border-line-soft pad:pb-4 lg:col-start-2 lg:row-start-1"
                  : "shrink-0 border-b border-line-soft px-4 pb-3 pt-4"
              }
            >
              {/* The host's page header already names the bill and its total
              when the card is its whole content, so standalone drops this row. */}
              {!standalone && (
              <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate text-[15px] font-semibold tracking-tight">
                    {bill.vendor && bill.label.startsWith(bill.vendor) ? (
                      <>
                        <Link
                          href={`/vendors?vendor=${encodeURIComponent(bill.vendor)}`}
                          className="hover:underline"
                          title="Open this vendor's page"
                        >
                          {bill.vendor}
                        </Link>
                        {bill.label.slice(bill.vendor.length)}
                      </>
                    ) : (
                      bill.label
                    )}
                  </p>
                {/* Same size and weight as the vendor: the two together ARE the
              bill's identity, so neither is the quiet half. */}
                {actionsBar ? (
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <p className="text-2xl font-semibold tracking-tight tabular-nums">
                      {money(math.isDraft ? shownTotal : bill.cost)}
                    </p>
                    {dueBox}
                  </div>
                ) : (
                  <p className="shrink-0 text-[15px] font-semibold tracking-tight tabular-nums">
                    {money(math.isDraft ? shownTotal : bill.cost)}
                  </p>
                )}
              </div>
              )}
              {/* What state the bill is in: line count and status as one quiet
              phrase, then the type and the due date — the two you can change,
              so they alone look like controls. */}
              {/* PHONE: one row above the invoice. Left, what the bill is (status, date,
                  line count, due, terms); right, the ONE next step: Mark reviewed, then
                  Approve in the same spot. Type and the total are in the page's top row. */}
              {!actionsBar && standalone && (
                <div className="flex min-h-11 items-center gap-2 pad:hidden">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                    {bill.status && <BillStatusBadge status={bill.status} />}
                    {bill.issueDate && <span>{bill.issueDate.slice(0, 10)}</span>}
                    <span className="whitespace-nowrap">
                      · {lines.length} line{lines.length === 1 ? "" : "s"}
                    </span>
                    {dueChipPhone}
                    {!bill.dueDate && bill.dueDays ? <span>net-{bill.dueDays}</span> : null}
                    {dueDateSaving && <Spinner />}
                  </div>
                  {!bill.reviewed ? (
                    <Button variant="secondary" size="md" className="min-h-11 shrink-0 !rounded-control" onClick={() => toggleReviewed(bill.id, true)}>
                      Mark reviewed
                    </Button>
                  ) : approveBill && bill.status === "draft" ? (
                    <Button
                      size="md"
                      className="min-h-11 shrink-0 !rounded-control"
                      onClick={() => approveBill(bill.id)}
                      disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                      title={approveBlocked ?? undefined}
                    >
                      {approvingBill ? "Approving…" : "Approve"}
                    </Button>
                  ) : (
                    <span className="shrink-0 px-1 text-xs font-semibold text-accent">✓ Reviewed</span>
                  )}
                </div>
              )}
              <div
                className={`${standalone ? "max-pad:hidden" : "mt-2"} flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400`}
              >
                <span className="whitespace-nowrap">
                  {lines.length} line{lines.length === 1 ? "" : "s"}
                  {bill.status ? ` · ${bill.status}` : ""}
                </span>
                {/* Type: the name AND QuickBooks' Push as Bill/Expense. The host's
              Save writes it, and makes it this vendor's default. */}
                {setBillType && !actionsBar && typeToggle}
                {!actionsBar && dueBox}
              </div>
              {/* What to do next. The schedule task on the left; review and
              approve on the right, approve the one filled button once the bill
              is reviewed. On a phone approve takes the full width under the
              others rather than squeezing beside them. */}
              {!actionsBar && (
                <div className={`mt-3 flex flex-col gap-2 pad:flex-row pad:flex-wrap pad:items-center ${standalone ? "max-pad:hidden" : ""}`}>
                  <div className="grid grid-cols-2 gap-2 pad:contents [&>*:only-child]:col-span-2">
                  <BillTaskLink
                    docId={bill.id}
                    jobId={jobId}
                    voided={bill.status === "denied"}
                    className="!min-h-11 w-full !rounded-control pad:!min-h-9 pad:w-auto"
                  />
                  <Button
                    variant={bill.reviewed ? "ghost" : "secondary"}
                    size="xs"
                    className="min-h-11 w-full !rounded-control pad:ml-auto pad:min-h-9 pad:w-auto"
                    onClick={() => toggleReviewed(bill.id, !bill.reviewed)}
                    title={bill.reviewed ? "Tap to mark it not reviewed" : undefined}
                  >
                    {bill.reviewed ? "✓ Reviewed" : "Mark reviewed"}
                  </Button>
                  </div>
                  {/* Approve this ONE bill — the single-bill case of the closing
                row's "Approve & send to QuickBooks", same write, same gate and
                the same words (src/lib/approveCopy.ts): approving is what sends a
                bill to QuickBooks. Only a draft has a status to leave. */}
                  {approveBill && bill.status === "draft" && (
                    <Button
                      variant={bill.reviewed ? "primary" : "secondary"}
                      size="lg"
                      className="min-h-12 w-full !rounded-control pad:min-h-9 pad:w-auto pad:!py-1.5 pad:!text-xs"
                      onClick={() => approveBill(bill.id)}
                      disabled={Boolean(approvingBill) || Boolean(approveBlocked)}
                      title={approveBlocked ?? undefined}
                    >
                      {approvingBill ? "Approving…" : APPROVE_SEND}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* pb-8, not pb-3: the card now ENDS above the commit bar, so this is
            slack rather than the fix. A scroll container whose last line stops
            flush with its own bottom edge reads as cut off whether it is or
            not, and Filing is the block that gets read that way. */}
            <div
              ref={setBodyEl}
              className={
                // Side by side on a desktop: the scan pinned on the left, the
                // lines scrolling on the right. Standalone by screen width;
                // docked by the card's own width (`wide`). A phone keeps one column.
                (standalone
                  ? "lg:contents"
                  : boxed
                    ? "min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4"
                    : "px-4 pb-4 pt-4") + (wide ? " grid grid-cols-2 items-start gap-4" : "")
              }
            >
              {/* The scanned invoice, FIRST — the coding decision is read off it,
              so it opens the panel rather than sitting under a long line list.
              It scrolls away with everything else; the vendor and the total
              stay put in the header above.

              Shown as a flat image with a lightbox behind it — never an
              iframe. InvoiceViewer.tsx carries the reasoning; the cap is this
              card's own business. 32rem, because this panel is `sticky`: a
              sticky column taller than the viewport pins its own top and
              strands its bottom, so the invoice is not allowed to set the
              card's height. Reading it properly is the lightbox's job, not
              this thumbnail's. */}
              <div
                className={
                  "mb-4 border-b border-line-soft pb-4" +
                  (standalone
                    ? " sticky-below-header lg:sticky lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mb-0 lg:border-0 lg:pb-0"
                    : "") +
                  // Docked, the scroller is the card body, so pin to its top.
                  // Scrolling with the page, pin under the app header instead —
                  // top-0 parks the scan's top behind it.
                  (wide
                    ? (boxed ? " sticky top-0" : " sticky sticky-below-header") +
                      " !mb-0 !border-0 !pb-0"
                    : "")
                }
              >
                {filesLoading && <p className="text-xs text-neutral-400">Loading…</p>}
                {/* NO FILE. A bill with no document never reaches Drive, so the
                month's backup keeps a hole no amount of coding closes. Create
                File writes the missing document instead: the bill's own figures
                on Ascent paper, plus the office's note saying what the charge
                was for. Offered only while there is nothing attached — it is a
                substitute for a missing invoice, never a second copy over a
                real one. */}
                {!filesLoading && shownFiles.length === 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-neutral-400">No file attached to this bill.</p>
                    {bill && writes && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => setCreateFileOpen(true)}
                        title="Create an Ascent record PDF for this bill and attach it"
                      >
                        Create File
                      </Button>
                    )}
                  </div>
                )}
                {/* REPLACE INVOICE: the vendor sent an updated invoice. Same
                gates as Split (writes on, manage, not on a client invoice),
                and closed while coding is unsaved, because the pop-up starts
                from JobTread's lines, not the staged ones. */}
                {!filesLoading && shownFiles.length > 0 && bill && manage && !bill.invoiced && reloadBill && (
                  <div className="mb-2 flex justify-end">
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={lines.some((l) => staged.has(l.id) || edits[l.id] !== undefined)}
                      title={
                        lines.some((l) => staged.has(l.id) || edits[l.id] !== undefined)
                          ? "Save or discard your changes first"
                          : "Upload the vendor's updated invoice and change the lines to match"
                      }
                      onClick={() => setReplaceOpen(true)}
                    >
                      Replace invoice
                    </Button>
                  </div>
                )}
                {createFileMsg && (
                  <p className="mt-1.5 text-[11px] text-neutral-500">{createFileMsg}</p>
                )}
                <div className="space-y-2">
                  {shownFiles.map((f) => (
                    <InvoiceAttachment
                      key={f.id}
                      file={drive?.fileName ? { ...f, saveName: drive.fileName } : f}
                      maxHClass={scanMaxHClass}
                      // Docked beside the card only in the Tracking Sheets column.
                      // Standalone (the bill page, /bills) the space to the left is
                      // the scan column or the bill list, so it opens full screen.
                      dockLeftOf={standalone ? undefined : wide ? linesRef : cardRef}
                      hideLink
                    />
                  ))}
                </div>
              </div>

              {/* Everything under the scan, as ONE grid cell — the right-hand
                  column when standalone on a desktop, a plain block otherwise. */}
              <div
                ref={linesRef}
                className={`min-w-0${standalone ? " lg:col-start-2 lg:row-start-2" : ""}`}
              >
              {bill.invoiced && (
                <Banner tone="info" className="mb-3 !py-1.5 !text-[11px]">
                  Already on a customer invoice — coding is read-only here so recoding can&apos;t
                  change numbers already sent to the client.
                </Banner>
              )}

              {/* Bill-level tools, ABOVE the list they act on. Both apply to the
            whole bill rather than to one line, and both are things you decide
            BEFORE you start working down the lines — "code the whole thing to
            one place" is usually the first move on a bill, not the last. They
            used to sit under the list, past the tax row, where a long bill hid
            them below the fold.

            Combine writes to JobTread immediately — it is a structural merge,
            not a trial-and-error choice; a recode only stages. The hairline is
            BELOW the row here, so the tools read as a header over the list
            instead of a footer under the tax. */}
              {(showRecodeAll || showCombine || showSplit || showBuyback || (review && !actionsBar) || phoneTools) && (
                <div className="mb-2 pb-1">
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    {/* The reshaping tools live in one menu, so the top of the
                        list carries one button instead of a row of them. */}
                    {!combineOpen && !combinePending && (
                      <Menu
                        trigger={
                          <Button variant="secondary" size="xs" className="shrink-0">
                            Tools ▾
                          </Button>
                        }
                      >
                        {showRecodeAll && (
                          <MenuItem onClick={() => setRecodeAllOpen(true)}>Recode All Lines</MenuItem>
                        )}
                        {showCombine && (
                          <MenuItem onClick={() => setCombineOpen(true)}>Combine lines</MenuItem>
                        )}
                        {showSplit && (
                          <MenuItem disabled={splitRunning} onClick={openSplit}>
                            {splitRunning ? "Splitting…" : "Split Bill"}
                          </MenuItem>
                        )}
                        {showBuyback && (
                          <MenuItem disabled={buybackBusy} onClick={openBuyback}>
                            {buybackRunning ? "Buying back…" : "Buy back lines"}
                          </MenuItem>
                        )}
                        {phoneTools && canLinkTask && (
                          <MenuItem className="pad:hidden" onClick={() => setLinkTaskOpen(true)}>
                            Link to Task
                          </MenuItem>
                        )}
                        {phoneTools && bill.reviewed && (
                          <MenuItem className="pad:hidden" onClick={() => toggleReviewed(bill.id, false)}>
                            Mark not reviewed
                          </MenuItem>
                        )}
                        {review && !actionsBar && (
                          <>
                            <MenuSeparator />
                            <MenuItem disabled={review.saving} onClick={() => review.save(!review.flagged)}>
                              {review.flagged ? "Clear review flag" : "Flag for review"}
                            </MenuItem>
                          </>
                        )}
                      </Menu>
                    )}
                    {linkTaskOpen && bill && (
                      <BillTaskLink
                        docId={bill.id}
                        jobId={jobId}
                        voided={bill.status === "denied"}
                        startOpen
                        onClosed={() => setLinkTaskOpen(false)}
                      />
                    )}
                    {showCombine && combineOpen && !combinePending && (
                      <>
                        <Button
                          variant="secondary"
                          size="xs"
                          className="shrink-0"
                          onClick={() => {
                            setCombineOpen(false);
                            combineSelected.forEach(toggleCombineSel);
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="xs"
                          className="shrink-0"
                          onClick={() => {
                            combineRows();
                            setCombineOpen(false);
                          }}
                          disabled={!canCombine || combining}
                        >
                          {`Merge${combineSelected.length >= 2 ? ` (${combineSelected.length})` : ""}`}
                        </Button>
                      </>
                    )}
                    {/* Staged: the only thing left to do here is take it back. Save
                  applies it; Revert on the host's action bar drops it along
                  with everything else staged. */}
                    {combinePending && cancelCombine && (
                      <Button
                        variant="secondary"
                        size="xs"
                        className="shrink-0"
                        onClick={cancelCombine}
                      >
                        Undo merge
                      </Button>
                    )}
                  </div>

                  {/* What the button is waiting for, under it rather than above: the
                tick boxes it refers to are in the list below, so the sentence
                sits between the two. */}
                  {showCombine && combineOpen && !combinePending && (
                    <p className="mt-1.5 text-right text-[11px] text-neutral-500">
                      {combineSelected.length < 2
                        ? "Check 2+ lines with the same code."
                        : combineCodeSet.size > 1
                          ? "Different codes selected."
                          : combineHasEdit
                            ? "Save or discard those lines' edits first."
                            : `Merging ${combineSelected.length} lines.`}
                    </p>
                  )}
                  {combinePending && (
                    <p className="mt-1.5 text-right text-[11px] font-semibold text-warn">
                      {combinePending.deleteIds.length + 1} lines merge on Save.
                    </p>
                  )}
                  {combineMsg && (
                    <Banner tone="neutral" className="mt-1.5 !px-2 !py-1.5 !text-[11px]">
                      {combineMsg}
                    </Banner>
                  )}
                </div>
              )}

              <BillCodingLines ctl={ctl} bill={bill} tools={tools} />

              </div>
            </div>

            {/* No host menu: the actions fold into a footer, docked at the
                card's foot like the bill page's drawer. `hidden`, not
                unmounted, so an open client-access list survives a collapse. */}
            {actionsSlot === undefined && !actionsBar && (
              <div className="shrink-0 border-t border-line-soft">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setFooterOpen(true)}
                  aria-haspopup="dialog"
                  className="min-h-10 w-full !rounded-none"
                >
                  Bill actions
                </Button>
                {footerOpen && actionsDialog}
              </div>
            )}
          </Card>
        )}
      </div>
      {actionsSlot && billActions && createPortal(billActions, actionsSlot)}

      <BillCodingDialogs ctl={ctl} tools={tools} />
    </>
  );
}
