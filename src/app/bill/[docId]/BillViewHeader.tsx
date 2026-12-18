"use client";

import type { Dispatch, MouseEvent, SetStateAction } from "react";
import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
import { BillStatusBadge } from "@/components/BillStatusBadge";
import {
  Banner,
  Button,
  Chip,
  MetaLine,
  Segmented,
  StatementBlock,
} from "@/components/ui";
import { draftSavedAtLabel } from "@/lib/codingDraft";
import { money } from "@/lib/money";
import { QboPushConfirmDialog } from "@/components/QboPushConfirm";
import { driveMainWindowToDoc, type Header, type Line } from "./billPayload";
import type { useBillHeaderActions } from "./useBillHeaderActions";

type HeaderActions = ReturnType<typeof useBillHeaderActions>;

/**
 * The top of the bill, above the coding panel: Back, the needs-review banner,
 * the coding-queue arrows, the title, its metadata strip, the total and type,
 * and the split / save / restored-draft messages. Lifted out of BillView
 * unchanged; every value it shows is still BillView's.
 */
export function BillViewHeader({
  embedded,
  phoneRow,
  onBack,
  backLabel,
  backHref,
  goBack,
  billLink,
  qIdx,
  queue,
  prevId,
  nextId,
  docId,
  jobId,
  header,
  lines,
  title,
  total,
  canManage,
  isExpense,
  saved,
  reviewed,
  saveMsg,
  restored,
  setRestored,
  needsReview,
  reviewNote,
  split,
  patchBill,
  pushConfirm,
  pushSending,
  setPushConfirm,
  sendConfirmedPush,
}: Pick<
  HeaderActions,
  | "needsReview"
  | "reviewNote"
  | "split"
  | "patchBill"
  | "pushConfirm"
  | "pushSending"
  | "setPushConfirm"
  | "sendConfirmedPush"
> & {
  embedded: boolean;
  phoneRow: boolean;
  onBack?: () => void;
  backLabel: string;
  backHref: string;
  goBack: (e: MouseEvent<HTMLAnchorElement>) => void;
  billLink: (id: string) => string;
  qIdx: number;
  queue: string[];
  prevId: string | null;
  nextId: string | null;
  docId: string;
  jobId: string;
  header: Header | null;
  lines: Line[] | null;
  title: string;
  total: number;
  canManage: boolean;
  isExpense: boolean;
  saved: boolean;
  reviewed: boolean;
  saveMsg: string;
  restored: { kept: number; dropped: number; savedAt: string } | null;
  setRestored: Dispatch<SetStateAction<{ kept: number; dropped: number; savedAt: string } | null>>;
}) {
  return (
    <>
      {/* Back owns the top row at a 44px hit height (Apple HIG / WCAG 2.5.5
          target size). There is no Refresh here any more — the app header's
          reload button (in the job-picker bar) remounts this page, which
          re-runs the load effect and re-reads the bill from JobTread, so a
          second one on the page was the same action twice. */}
      {!embedded && (
        <div className="flex items-center gap-2">
          <Link
            href={backHref}
            onClick={goBack}
            className="-ml-2 inline-flex min-h-11 items-center rounded-control px-2 text-sm font-semibold text-accent transition hover:bg-accent/10 dark:text-accent-soft"
          >
            ‹ Back
          </Link>
        </div>
      )}

      {/* Flagged for a billing correction — shown up top, and made loud on
          purpose (thick red edge, uppercase heading) so it's the first thing
          seen without scrolling to the coding panel, where the note and its
          controls live. */}
      {needsReview && (
        <Banner tone="warning" className="mt-3 !py-2.5">
          <span aria-hidden className="mr-1.5">
            ⚑
          </span>
          <b>Needs review</b> — {reviewNote ? reviewNote : "flagged for a billing correction."}
        </Banner>
      )}

      {/* One top row, at least 44px tall: Back on the left, the bill's place in the
          queue and its two arrows on the right. Embedded on a phone this row is
          the only navigation above the bill (the section tabs and the list's own
          Back row step aside). */}
      {/* PHONE, embedded: ONE row replaces this one and the total/type block below.
          ‹ back, the total, ‹ 13/99 ›, then Bill | Expense. */}
      {phoneRow && (
        <div className="flex min-h-11 items-center gap-1 pad:hidden">
          <Button variant="ghost" size="md" aria-label={backLabel} onClick={onBack} className="-ml-2 !h-11 !w-9 !px-0 text-xl !text-accent">
            ‹
          </Button>
          <p className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight tabular-nums">
            {lines ? money(total) : ""}
          </p>
          {qIdx >= 0 && queue.length > 1 && (
            <span className="flex shrink-0 items-center">
              {prevId ? (
                <Link
                  href={billLink(prevId)}
                  onClick={() => driveMainWindowToDoc(jobId, prevId)}
                  aria-label="Previous bill"
                  className="inline-flex h-11 w-8 items-center justify-center rounded-control text-xl leading-none text-accent dark:text-accent-soft"
                >
                  ‹
                </Link>
              ) : (
                <span aria-hidden className="inline-flex h-11 w-8 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700">
                  ‹
                </span>
              )}
              <span className="text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                {qIdx + 1}/{queue.length}
              </span>
              {nextId ? (
                <Link
                  href={billLink(nextId)}
                  onClick={() => driveMainWindowToDoc(jobId, nextId)}
                  aria-label="Next bill"
                  className="inline-flex h-11 w-8 items-center justify-center rounded-control text-xl leading-none text-accent dark:text-accent-soft"
                >
                  ›
                </Link>
              ) : (
                <span aria-hidden className="inline-flex h-11 w-8 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700">
                  ›
                </span>
              )}
            </span>
          )}
          {lines &&
            (canManage ? (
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
                  if (!on || header?.name !== t || (header?.qboDocumentType ?? "bill") !== qbo) {
                    patchBill({ name: t, qboDocumentType: qbo });
                  }
                }}
              />
            ) : (
              <span className="text-sm font-semibold">{isExpense ? "Expense" : "Bill"}</span>
            ))}
        </div>
      )}
      {(embedded && onBack) || (qIdx >= 0 && queue.length > 1) ? (
        <nav aria-label="Coding queue" className={`flex min-h-11 items-center gap-0.5 ${phoneRow ? "max-pad:hidden" : ""}`}>
          {embedded && onBack && (
            <Button variant="ghost" size="md" onClick={onBack} className="-ml-3 !text-accent lg:hidden">
              ‹ {backLabel}
            </Button>
          )}
          {qIdx >= 0 && queue.length > 1 && (
            <>
              <span className="ml-auto mr-1 text-xs font-semibold tabular-nums text-neutral-500 dark:text-neutral-400">
                Bill {qIdx + 1} of {queue.length}
              </span>
              {prevId ? (
                <Link
                  href={billLink(prevId)}
                  onClick={() => driveMainWindowToDoc(jobId, prevId)}
                  aria-label="Previous bill"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control text-xl leading-none text-accent transition hover:bg-accent/10 dark:text-accent-soft"
                >
                  ‹
                </Link>
              ) : (
                <span
                  aria-hidden
                  className="inline-flex h-11 w-11 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700"
                >
                  ‹
                </span>
              )}
              {nextId ? (
                <Link
                  href={billLink(nextId)}
                  onClick={() => driveMainWindowToDoc(jobId, nextId)}
                  aria-label="Next bill"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-control text-xl leading-none text-accent transition hover:bg-accent/10 dark:text-accent-soft"
                >
                  ›
                </Link>
              ) : (
                <span
                  aria-hidden
                  className="inline-flex h-11 w-11 items-center justify-center text-xl leading-none text-neutral-300 dark:text-neutral-700"
                >
                  ›
                </span>
              )}
            </>
          )}
        </nav>
      ) : null}

      <header className="mb-3 mt-1 pad:mb-5">
        <PageTitle>{title}</PageTitle>
        {/* Status, the saved marker and the document's own identifiers are all
            metadata about the same thing, so they share one wrapping strip
            under the title rather than stacking as separate rows. */}
        {/* One quiet strip of metadata, not a row of pills. Status, the saved
            marker, the date and the id are all the same KIND of fact — "what
            this document is" — so they read as one line of small text, and the
            only thing that keeps a coloured chip is the flag, which is the one
            thing here that means act on it. */}
        <MetaLine
          className={`${phoneRow ? "max-pad:!hidden " : ""}mt-1 !flex-nowrap overflow-hidden whitespace-nowrap pad:mt-2 pad:!flex-wrap`}
          items={[
            needsReview && (
              <Chip
                key="flag"
                tone="danger"
                title="Flagged for a billing correction — see the note above"
              >
                ⚑ Needs review
              </Chip>
            ),
            header?.status && <BillStatusBadge key="status" status={header.status} />,
            saved && !reviewed && (
              <span
                key="saved"
                title="Save has been clicked on this bill"
                className="font-semibold text-ok"
              >
                ✓ Saved
              </span>
            ),
            header?.issueDate && (
              <span key="date" className="tabular-nums">
                {header.issueDate}
              </span>
            ),
            <span key="id" className="truncate font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
              {docId}
            </span>,
          ]}
        />

        {/* The total is the number checked on every single bill, so it leads at
            display size in tabular figures. The tax that makes it up is NOT
            here — it sits in the totals block under the line items, where a
            paper invoice puts it. */}
        {lines && (
          <div className={`${phoneRow ? "max-pad:hidden " : ""}mt-2 flex items-end justify-between gap-x-8 gap-y-3 pad:mt-4 pad:flex-wrap pad:justify-start`}>
            {/* The line count is the coding card's (it leaves out the tax line),
                so it is said once, there. */}
            <StatementBlock label="Bill total" value={money(total)} rule={false} className="pad:border-t-[3px] pad:border-accent pad:pt-3" />
            {/* Type: one tap sets the name AND QuickBooks' Push as Bill/Expense, and makes
               it this vendor's default (/api/bill-fields). */}
            <div className="flex items-center gap-2 pb-1">
              <span className="text-[10px] uppercase tracking-wide text-neutral-400">Type</span>
              {canManage ? (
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
                    if (!on || header?.name !== t || (header?.qboDocumentType ?? "bill") !== qbo) {
                      patchBill({ name: t, qboDocumentType: qbo });
                    }
                  }}
                />
              ) : (
                <span className="text-sm font-semibold">{isExpense ? "Expense" : "Bill"}</span>
              )}
            </div>
          </div>
        )}

        {split && (
          <Banner tone={split.matches ? "neutral" : "warning"} className="mt-3 !px-3 !py-2.5 !text-xs">
            Split bill: {split.pieces.map((p) => p.externalId || p.docId).join(" + ")} sum to {money(split.total)}
            {split.matches
              ? `, matches the original ${money(split.originalTotal)}.`
              : `, differs from the original ${money(split.originalTotal)} by ${money(split.totalDiff)}${
                  split.lineDiff ? ` and ${split.lineDiff > 0 ? "+" : ""}${split.lineDiff} lines` : ""
                }.`}
          </Banner>
        )}

        {saveMsg && (
          <Banner tone="neutral" className="mt-3 !px-3 !py-2.5 !text-xs">
            {saveMsg}
          </Banner>
        )}

        {/* Unsaved coding on this bill came back. Said out loud rather than
            restored silently: the figures below now include changes JobTread
            doesn't have, and Save is what sends them. */}
        {restored && (
          <Banner tone="info" className="mt-3 !px-3 !py-2.5 !text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>
                Restored {restored.kept} unsaved change{restored.kept === 1 ? "" : "s"} from{" "}
                {draftSavedAtLabel(restored.savedAt)}
                {restored.dropped > 0 && <> · {restored.dropped} no longer applied</>}. Nothing is
                in JobTread until you Save.
              </span>
              <Button variant="ghost" size="xs" onClick={() => setRestored(null)} className="-my-1 shrink-0">
                Dismiss
              </Button>
            </div>
          </Banner>
        )}

        {/* An admin confirms before a finished bill is sent to QuickBooks. */}
        {pushConfirm && (
          <QboPushConfirmDialog
            confirm={pushConfirm}
            busy={pushSending}
            onCancel={() => setPushConfirm(null)}
            onSend={sendConfirmedPush}
          />
        )}

        {/* Push-to-QB toggle and the Approve-for-payment / Record-payment
            action were hidden 2026-07-18 per request. Their handlers
            (patchBill/pushToQb, approveBill) stay for an easy restore; git holds
            the old markup. Restored, the toggle is a `Segmented` and the action
            a full-width primary `Button`, and a Yes on a bill that has left
            draft opens the admin confirm above. Status still shows via the
            BillStatusBadge above. */}
      </header>
    </>
  );
}
