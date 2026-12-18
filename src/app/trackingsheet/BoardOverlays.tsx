"use client";

import { APPROVE_SEND_NOTE, approveSendConfirm, approveSendTitle } from "@/lib/approveCopy";
import Link from "next/link";
import { Banner, Button, Dialog, SectionLabel, StickyActionBar } from "@/components/ui";
import { money, money0 } from "./BillCodingCard";
import { approvalTaxOn, billsCostTotal } from "./boardMath";
import { TimeCodingCard } from "./TimeCodingCard";
import { AddTimeCard } from "./AddTimeCard";
import { BillPopup } from "./BillPopup";
import { draftSavedAtLabel } from "@/lib/codingDraft";
import { SALES_TAX_LINE_NAME } from "@/lib/salesTax";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import type { BoardState } from "./useBoard";
import { ClosingActions } from "./BoardClosing";

  // Every overlay — dialogs, the docked commit bar, the narrow-screen labor
  // panel. Fixed-position, so where they sit in the DOM does not move them;
  // gathered in one place.
export function BoardOverlays({ s }: { s: BoardState }) {
  const {
    addTimeOpen, approvalTarget, approveAll, approveOpen, approveWithLabor, approving, barHover,
    belowXl, billOrder, billPopup, billTax, canWrite, closed, data, dirty, draftBills, jobId,
    jobTitle, laborApproving, laborToApprove, leafPicker, leavesByCode, load, moveLinesToLeaf,
    noHover, openBillInPlace, openTime, revertAll, save, setAddTimeOpen, setApproveOpen,
    setBarHover, setBillPopup, setLeafPicker, setOpenTimeId, stagedCount, stageTimeEdit, syncing,
    timeCodeOptions, timeEdits, timeStaged, ym,
  } = s;
  return (
    <>
    {billPopup && (
      <BillPopup
        key={billPopup.docId}
        sel={billPopup}
        fullPageHref={
          `/bill/${billPopup.docId}?jobId=${encodeURIComponent(jobId)}&from=recode` +
          `&ym=${encodeURIComponent(ym)}`
        }
        nav={
          billOrder.includes(billPopup.docId)
            ? {
                position: billOrder.indexOf(billPopup.docId) + 1,
                count: billOrder.length,
                onPrev: () => {
                  const i = billOrder.indexOf(billPopup.docId);
                  if (i > 0) openBillInPlace(billOrder[i - 1]);
                },
                onNext: () => {
                  const i = billOrder.indexOf(billPopup.docId);
                  if (i < billOrder.length - 1) openBillInPlace(billOrder[i + 1]);
                },
              }
            : undefined
        }
        onClose={() => {
          setBillPopup(null);
          load({ preserveStaged: true });
        }}
      />
    )}
    {/* THE COMMIT BAR — a compact card docked in the LOWER RIGHT corner, at
        every width. It carries the staged count, Revert and Save Changes: the
        write, and nothing else. The month's closing actions — check, sheet
        push, approve — are one centred row above, since none of them commits
        the staged coding this bar is about.
    
        It used to be `lg:hidden`, with Revert and Save duplicated in the top
        toolbar and Save duplicated AGAIN in the coding drawer — so the desktop
        workbench, the one that scrolls furthest, was the only surface with no
        commit in reach. One bar, three call sites collapsed into it.
    
        It was a full-bleed strip until 2026-09-09, and this page runs to
        110rem: a band that wide floating over the workbench read as an
        overlay, not as a foot. `dock="right"` sizes it to its buttons and
        pushes it to the column's right edge instead.
    
        It pins above the tab bar (`--tabbar-h`), so it clears the tab bar at
        desktop widths too. `order-last` keeps it at the bottom of the flex
        column even though the reconcile block above also claims that order on
        a phone; both are last in DOM order here, so they stack in source
        order. */}
    {jobId && (
      <StickyActionBar
        dock="right"
        className="order-last mt-4 flex-wrap justify-end"
        onMouseEnter={() => setBarHover(true)}
        onMouseLeave={() => setBarHover(false)}
      >
        {/* The month's closing actions, revealed while the pointer is on the
            bar — see `barHover`. `hidden lg:flex` keeps them out of the bar on
            touch, where they have their own row under the columns. */}
        {/* Hidden, not unmounted, when the pointer leaves: the Labor Report
            runs for up to four minutes, and unmounting would drop its result. */}
        {/* A menu over the bar, not a row inside it: a row widened the bar
            across the page and scattered the lines (owner, 2026-11-14). The
            `pb-2` gap is inside the bar's hover area, so it stays open on the
            way up. */}
        <div
          className={`absolute bottom-full right-0 hidden w-[26rem] max-w-[calc(100vw-2rem)] pb-2 ${barHover && !noHover ? "lg:block" : ""}`}
        >
          <div className="flex flex-col gap-3 rounded-card border border-line bg-white p-4 shadow-lg dark:bg-ink-raised">
            <ClosingActions s={s} panel />
          </div>
        </div>
        {dirty && (
          <span className="text-xs font-bold tabular-nums text-warn">
            {stagedCount} staged change{stagedCount === 1 ? "" : "s"}
            <span className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
              Nothing is written until you save
            </span>
          </span>
        )}
        <div className="flex items-center gap-2">
          {dirty && (
            <Button
              variant="secondary"
              size="sm"
              onClick={revertAll}
              disabled={syncing}
              className="min-h-11"
            >
              Revert
            </Button>
          )}
          {/* The coding commit, and only that. The tracking sheet is pushed
              by its own button in the closing row — see save(). */}
          <Button
            size="sm"
            onClick={save}
            disabled={!dirty || syncing || !!closed}
            title={closed ? "This month is closed" : "Write staged coding to JobTread"}
            className="min-h-11"
          >
            {syncing ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      </StickyActionBar>
    )}
    {/* The Labor panel, where the coding column doesn't fit. Same
        component, same behaviour — a bottom sheet on a phone and a centred
        dialog from sm up, exactly like the cost-code drill-down below, so the
        Close button lands where the thumb already is. Rendered EITHER here or
        in the column, never both: two mounts would duplicate its field ids
        and its state. */}
    {openTime && belowXl && (
      // No panel of its own: TimeCodingCard IS a Card.
      <Dialog label="Edit time entry" bare onClose={() => setOpenTimeId(null)}>
          <TimeCodingCard
            entry={openTime}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            staged={timeEdits[openTime.id]}
            stagedLeafId={timeStaged.get(openTime.id)}
            onStage={(patch) => stageTimeEdit(openTime.id, patch)}
            onSaved={() => {
              setOpenTimeId(null);
              load({ preserveStaged: true });
            }}
            onClose={() => setOpenTimeId(null)}
          />
      </Dialog>
    )}
    {/* The Add time dialog. A modal at EVERY width, unlike the edit panel:
        the panel belongs to the coding column (a bill or an entry is always
        open there), while adding time is a short errand that ends in a Close
        — and it must not push the bill being coded out of that column. */}
    {addTimeOpen && (
      <Dialog label="Add time" bare onClose={() => setAddTimeOpen(false)}>
          <AddTimeCard
            jobId={jobId}
            jobLabel={jobTitle}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            entries={data?.timeEntries}
            onSaved={() => {
              setAddTimeOpen(false);
              // The write already landed in JobTread — a re-read, not a sync,
              // and it must keep the staged bill work untouched.
              load({ preserveStaged: true });
            }}
            onClose={() => setAddTimeOpen(false)}
          />
      </Dialog>
    )}
    {/* A dropped-on code with several MEANINGFUL budget rows (Labor vs
        Materials vs Allowance) is a real coding decision — ask, don't guess. */}
    {leafPicker && (
      <Dialog
        onClose={() => setLeafPicker(null)}
        title={`Which budget line under ${leafPicker.code}?`}
        description={
          <>
            This cost code has several budget rows. Moving{" "}
            {leafPicker.lineIds.length === 1 ? "1 line" : `${leafPicker.lineIds.length} lines`}.
          </>
        }
        footer={
          <Button
            variant="secondary"
            className="min-h-11 sm:min-h-0"
            onClick={() => setLeafPicker(null)}
          >
            Cancel
          </Button>
        }
      >
          {/* Each option is a decision you commit with one tap, so they get
              full-height rows rather than 34px slivers. */}
          <ul className="space-y-2">
            {(leavesByCode.get(leafPicker.code) ?? []).map((leaf) => (
              <li key={leaf.id}>
                <button
                  type="button"
                  onClick={() => {
                    moveLinesToLeaf(leafPicker.lineIds, leaf.id);
                    setLeafPicker(null);
                  }}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-control border border-line px-3 py-2 text-left text-sm transition hover:border-accent hover:bg-accent/5 dark:border-neutral-700"
                >
                  <span className="min-w-0 truncate">
                    {leaf.detail || leaf.name}
                    {leaf.costType && (
                      <span className="ml-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                        {leaf.costType}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                    {money0(leaf.cost ?? 0)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
      </Dialog>
    )}
    {approveOpen && (
      <Dialog
        busy={approving || laborApproving}
        onClose={() => setApproveOpen(false)}
        title={
          approveWithLabor && laborToApprove.length > 0
            ? draftBills.length > 0
              ? "Approve bills and labor"
              : "Approve labor"
            : approveSendTitle(draftBills.length)
        }
        description={
          <>
            {billingMonths().find((o) => o.value === ym)?.label ?? ym}
            {jobTitle ? ` · ${jobTitle}` : ""}. Bills move to Pending (approved for payment);
            Expenses move straight to Approved (paid). {APPROVE_SEND_NOTE}
          </>
        }
        footer={
          // This posts real writes to JobTread, so the confirm button is
          // full-width in the sheet's thumb zone with Cancel beside it — not
          // two small pills tucked into a corner.
          <div className="grid w-full grid-cols-2 gap-2">
            <Button
              variant="secondary"
              className="min-h-11 w-full"
              onClick={() => setApproveOpen(false)}
              disabled={approving || laborApproving}
            >
              Cancel
            </Button>
            <Button
              className="min-h-11 w-full"
              onClick={() => void approveAll()}
              disabled={
                approving ||
                laborApproving ||
                (draftBills.length === 0 && !(approveWithLabor && laborToApprove.length > 0))
              }
            >
              {approving || laborApproving
                ? "Approving…"
                : approveWithLabor && laborToApprove.length > 0
                  ? "Approve all"
                  : approveSendConfirm(draftBills.length)}
            </Button>
          </div>
        }
      >
          <ul className="space-y-2">
            {draftBills.map((b) => {
              const target = approvalTarget(b);
              const taxOn = approvalTaxOn(billTax(b));
              const pushQb = !b.qboIsIgnored;
              return (
                <li
                  key={b.id}
                  className="rounded-control border border-line px-3 py-2.5 text-sm dark:border-neutral-700"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{b.label}</span>
                    <span className="shrink-0 tabular-nums font-semibold">{money(b.cost)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <span>→ {target === "approved" ? "Approved (paid)" : "Pending"}</span>
                    <span
                      className={
                        pushQb
                          ? "text-ok"
                          : "text-neutral-500 dark:text-neutral-400"
                      }
                    >
                      Push to QuickBooks: {pushQb ? "On" : "Off"}
                    </span>
                    <span
                      className={
                        taxOn
                          ? "text-warn"
                          : "text-neutral-500 dark:text-neutral-400"
                      }
                    >
                      {SALES_TAX_LINE_NAME}: {taxOn ? money(billTax(b)) : "Off"}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 dark:border-neutral-700">
            <SectionLabel>Total</SectionLabel>
            <span className="text-xl font-bold tabular-nums">
              {money(billsCostTotal(draftBills))}
            </span>
          </div>
          {approveWithLabor && laborToApprove.length > 0 && (
            <div className="mt-4 border-t border-line pt-3 dark:border-neutral-700">
              <SectionLabel className="mb-2">Labor</SectionLabel>
              <p className="text-sm">
                {laborToApprove.length} time {laborToApprove.length === 1 ? "entry" : "entries"} ·{" "}
                {laborToApprove.reduce((s, t) => s + t.hours, 0).toFixed(1)}h ·{" "}
                {money(laborToApprove.reduce((s, t) => s + t.cost, 0))}
              </p>
              <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                Marks these hours approved in JobTread and changes nothing else.
              </p>
            </div>
          )}
          {data && !data.writesEnabled && (
            <p className="mt-2 text-[11px] text-warn">
              Writes are disabled on this deployment — this will preview only.
            </p>
          )}
      </Dialog>
    )}
    </>
  );
}

  // Notices about this job's sheet. The Jobs page draws them in the job card (embed.alertsSlot).
export function BoardAlerts({ s }: { s: BoardState }) {
  const {
    approveMsg, closed, data, restoreMsg, setRestoreMsg, syncMsg, ym,
  } = s;
  return (
    <>
      {data && !data.writesEnabled && (
        <p className="mb-4 text-[11px] text-warn">
          Writes are disabled on this deployment — Sync will preview only.
        </p>
      )}

      {closed && (
        <Banner tone="info" className="mb-4">
          {monthLabel(ym)} is closed for this job
          {closed.at ? ` (${new Date(closed.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${closed.by ? `, ${closed.by}` : ""})` : ""}.
          Edits are off. Unlock it on{" "}
          <Link className="underline" href={`/invoicing-summary?ym=${ym}`}>
            Invoice Status
          </Link>
          .
        </Banner>
      )}

      {/* Unsynced work came back. Said out loud rather than restored silently:
          the figures on this page now include coding JobTread doesn't have yet,
          and that has to be visible the moment you land. Revert is one tap
          away in the toolbar and the sticky bar. */}
      {restoreMsg && (
        <Banner tone="info" className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Restored {restoreMsg.kept} unsynced coding change
              {restoreMsg.kept === 1 ? "" : "s"} from {draftSavedAtLabel(restoreMsg.savedAt)}
              {restoreMsg.dropped > 0 && (
                <> · {restoreMsg.dropped} no longer applied and were dropped</>
              )}
              . Nothing is in JobTread until you press Sync.
            </span>
            <button
              type="button"
              onClick={() => setRestoreMsg(null)}
              className="shrink-0 text-xs underline underline-offset-2 opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        </Banner>
      )}

      {syncMsg && (
        <Banner tone={syncMsg.tone} className="mb-4">
          {syncMsg.text}
        </Banner>
      )}
      {approveMsg && (
        <Banner tone={approveMsg.tone} className="mb-4">
          {approveMsg.text}
        </Banner>
      )}
    </>
  );
}
