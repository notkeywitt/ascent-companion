"use client";

import { approveSendLabel } from "@/lib/approveCopy";
import Link from "next/link";
import { Button } from "@/components/ui";
import { InvoiceDraftButton } from "./InvoiceDraftButton";
import { InvoiceUpdateButton } from "./InvoiceUpdateButton";
import { InvoiceConnectButton } from "./InvoiceConnectButton";
import type { InvoiceDrift } from "@/lib/jobtread";
import { sheetWriteBlocked } from "@/lib/monthClose";
import { runTrackingSync } from "@/components/TrackingSheetSync";
import { LastRun } from "@/components/LastRun";
import { LaborReportStatus } from "@/components/LaborReportButton";
import { monthLabel } from "@/lib/billingMonths";
import type { BoardState } from "./useBoard";

  /**
   * The month's draft invoice button, in the closing actions and in place of
   * the bills' Approve All once every bill is approved. Once a draft exists it
   * is Update (same number, never a second one), on offer even when the
   * reconcile banner is green. Without one it is Create, hidden once the banner
   * is already green — an invoice exists and holds the whole month, so this
   * would only raise a duplicate one. Staged coding blocks both: an invoice
   * built now would carry the OLD cost codes, so save first. The month CLOSES
   * on Invoice Status, after the invoice is sent (./CloseMonth). `small` is the
   * bills' toolbar size.
   */
export function InvoiceAction({ s, small = false }: { s: BoardState; small?: boolean }) {
  const {
    afterInvoice, canWrite, connectable, dirty, draftInvoice, jobId, jobTitle, reconReady, ym,
  } = s;
  return (
    reconReady && !draftInvoice ? null : dirty ? (
      <Button
        disabled
        size={small ? "xs" : undefined}
        title="Save staged coding changes to JobTread first"
        className={small ? "" : "min-h-11"}
      >
        {draftInvoice ? "Update draft invoice" : "Create draft invoice"}
      </Button>
    ) : draftInvoice ? (
      <InvoiceUpdateButton
        jobId={jobId}
        ym={ym}
        month={monthLabel(ym)}
        number={draftInvoice.number}
        writes={canWrite}
        small={small}
        onUpdated={afterInvoice}
      />
    ) : connectable.length ? (
      <>
        {connectable.map((p) => (
          <InvoiceConnectButton
            key={p.invoiceId}
            jobId={jobId}
            ym={ym}
            invoiceId={p.invoiceId}
            number={p.number}
            small={small}
            onDone={afterInvoice}
          />
        ))}
      </>
    ) : (
      <InvoiceDraftButton
        jobId={jobId}
        ym={ym}
        month={monthLabel(ym)}
        jobTitle={jobTitle}
        writes={canWrite}
        small={small}
        onCreated={afterInvoice}
      />
    )
  );
}

  /**
   * The per-job Tracking Sheet action, for the action bar. It writes the
   * selected month's sub/vendor invoices into this job's own Google tracking
   * sheet. With no sheet linked it instead links to the Tracking Sheet page to
   * connect one (the URL lives on the Projects sheet — no in-app write for it).
   * Rendered nothing until we've read whether the job has a sheet, so the label
   * is never wrong. `cls` carries whatever width the row it sits in wants.
   */
export function TrackingSheetAction({ s, cls }: { s: BoardState; cls: string }) {
  const {
    autoSyncAt, canTrack, closed, dirty, pinnedYm, setTrackingSync, stagedCount, syncing,
    trackingBusy, trackingChecked, trackingTarget, ym,
  } = s;
    if (!canTrack || !trackingChecked) return null;
    if (trackingTarget) {
      return (
        <>
        {/* The 30-minute timer pushes the pinned month into every sheet, so
            this is its stamp and a retry, not a button (Phase 6). A month the
            timer does not hold says so: only the retry pushes it. The sheet
            reads costCode off the bill lines IN JOBTREAD, so staged coding is
            not in it until saved — said in the detail, not a block. */}
        <LastRun
          className={`basis-full text-center ${cls}`}
          verb={`${trackingTarget.label} synced`}
          at={autoSyncAt}
          every="every 30 min"
          // A sheet write runs only in the sheets' month (src/lib/monthClose.ts);
          // any other month says why and offers no retry.
          quiet={(closed ? "Month closed: the sheet stays as filed." : sheetWriteBlocked(ym, pinnedYm)) || undefined}
          retry={closed || sheetWriteBlocked(ym, pinnedYm) ? "" : "Sync now"}
          busy={trackingBusy}
          busyLabel="Syncing sheet…"
          detail={
            dirty
              ? `${stagedCount} staged change${stagedCount === 1 ? "" : "s"} not saved yet, so not in the sheet.`
              : undefined
          }
          onRetry={() => {
            if (syncing) return;
            const [y, m] = ym.split("-").map(Number);
            runTrackingSync(trackingTarget.projectId, m, y, setTrackingSync);
          }}
        />
        {/* Finalize is a step of Close month on Invoice Status (./CloseMonth). */}
        </>
      );
    }
    // Not a link: Finalize lists only jobs that already have a sheet, so it was
    // a dead end. A sheet is linked by its row in the Projects sheet.
    return (
      <p className={`text-center text-xs text-neutral-500 dark:text-neutral-400 ${cls}`}>
        No tracking sheet linked. Add its link to this job&apos;s row in the Projects sheet.
      </p>
    );
}

  /**
   * The month's three closing actions, in the order you do them: check the job,
   * push the sheet, approve the drafts. ONE definition, rendered in two places
   * — its own centred row under the columns on touch, and inside the commit bar
   * on desktop, where it appears only as the pointer reaches that corner.
   *
   * The check wears the same secondary style as the sheet push, because both
   * are things you run and read; Approve stays primary — it is the one that
   * ends the month. The standalone sheet push only appears with NOTHING staged,
   * because Save Changes already runs it as part of the same commit.
   */
  // Two blocks (owner, 2026-11-14): the status lines, then the buttons. `panel`
  // is the desktop menu over Save Changes — lines left, buttons in a grid;
  // otherwise the touch row under the columns, centred.
export function ClosingActions({ s, panel }: { s: BoardState; panel: boolean }) {
  const {
    allApproved, approving, dirty, draftBills, draftInvoice, embed, invoiceDrift, jobId,
    setApproveMsg, setApproveOpen, setApproveWithLabor, showApprove, syncing, ym,
  } = s;
  return (
    <>
      {/* The job check has no button: it runs on every month load — open, and
          after each save — see the effect by usePreSendCheck. Its card carries
          "Check again". */}
      <div className={`flex basis-full flex-col gap-1 ${panel ? "[&>*]:!text-left" : ""}`}>
        <TrackingSheetAction s={s} cls="" />
        {embed?.statuses}
        {/* Company-wide, not this job — see LaborReportStatus. The office labor
            routes refile the month on their own after a write, so this is the
            stamp and a retry, not a button. */}
        <LaborReportStatus ym={ym} className="text-center" />
        <Link
          href={`/client-budget?jobId=${encodeURIComponent(jobId)}&month=${ym}`}
          target="_blank"
          className="text-center text-sm text-accent underline"
        >
          Client budget report
        </Link>
      </div>
      {/* Document Access has no button here: approval gives it to a job's one
          contact, Close month covers what is left, and the all-jobs card keeps
          the dialog for a job with several contacts. */}
      <div
        className={
          panel
            ? "grid basis-full grid-cols-2 gap-2 [&>*]:w-full"
            : "flex basis-full flex-wrap items-center justify-center gap-2"
        }
      >
      {embed?.actions}
      {/* Once the month has a draft invoice it is updated in place (same
          number), never created a second time — and that stays on offer even
          when the draft already holds the whole month, which is exactly when
          the reconcile banner reads green ("ready to send"). Staged coding
          blocks it: the draft would carry the OLD cost codes, so save first. */}
      {showApprove && draftInvoice && invoiceDrift && !invoiceDrift.inSync && (
        <p role="status" className="col-span-full basis-full text-sm text-warn">
          {driftSummary(invoiceDrift)}
        </p>
      )}
      {showApprove && draftInvoice && <InvoiceAction s={s} />}
      {showApprove &&
        (allApproved ? (
          /* Every bill is approved: the next step is the month's draft
             invoice (Create; once a draft exists it is Update, above). */
          draftInvoice ? null : <InvoiceAction s={s} />
        ) : (
          <Button
            onClick={() => {
              setApproveMsg(null);
              setApproveWithLabor(false);
              setApproveOpen(true);
            }}
            disabled={draftBills.length === 0 || dirty || syncing || approving}
            title={dirty ? "Save staged coding changes to JobTread first" : undefined}
            className="min-h-11"
          >
            {approveSendLabel(draftBills.length)}
          </Button>
        ))}
      </div>
    </>
  );
}

/**
 * What is off on the month's draft invoice, in one sentence, beside Update
 * draft invoice: "Draft invoice #412 doesn't match 2 bills and 1 time entry."
 */
function driftSummary(d: InvoiceDrift): string {
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const parts = [
    d.bills.length ? n(d.bills.length, "bill", "bills") : "",
    d.time.length ? n(d.time.length, "time entry", "time entries") : "",
  ].filter(Boolean);
  const name = `⚠ Draft invoice${d.number != null ? ` #${d.number}` : ""}`;
  const out: string[] = [];
  if (parts.length) out.push(`${name} doesn't match ${parts.join(" and ")} (each one is tagged in the lists).`);
  if (d.lines.length) {
    const lines = d.lines.map((l) => `"${l.name}"`).join(", ");
    out.push(`${parts.length ? "It also has" : `${name} has`} ${n(d.lines.length, "line", "lines")} no bill or labor explains (${lines}), maybe changed in JobTread.`);
  }
  if (d.unchecked) out.push(`${parts.length || d.lines.length ? "Its amounts" : `${name}'s amounts`} could not be compared: ${d.unchecked}`);
  return d.unchecked ? out.join(" ") : `${out.join(" ")} Update draft invoice brings it up to date.`;
}
