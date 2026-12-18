"use client";

import type { Dispatch, SetStateAction } from "react";
import { DocumentAccess } from "@/components/DocumentAccess";
import { JobPicker } from "@/components/JobPicker";
import { ChangeVendor } from "@/components/ChangeVendor";
import { useAccess } from "@/components/AccessProvider";
import { BillDeleteSection } from "./BillDeleteSection";
import {
  Banner,
  Button,
  Chip,
  Input,
  Label,
  ListCard,
  ListRow,
  SectionLabel,
  Select,
  Spinner,
  Textarea,
} from "@/components/ui";
import { isImageFile } from "@/components/InvoiceViewer";
import { billPdfName, namedPdfHref } from "@/lib/billPdfUrl";
import { ClosedMonthNote } from "@/components/ClosedMonthNote";
import type { BillFile, CodingBill, CodingCardCtl } from "./billCodingTypes";
import type { DriveBackup } from "./useDriveBackup";

  // THE BILL'S ACTIONS — the things you open or do ONCE to a bill, kept off the
  // coding surface so the lines read without them. One list for every host:
  // the bill page puts it in its bottom Actions drawer (`actionsSlot`); the
  // Tracking Sheets column and the popup show it in the card's own footer.
  //
  // One layout rule throughout: every section is a caption, a quiet line
  // saying what it is for, then its control. Places to GO are rows in one
  // list (↗ leaves the app, › stays in it). Things to DO are full-width
  // buttons — secondary, except Void, which is last and the only red one.
export function BillActions({
  ctl,
  bill,
  shownFiles,
  drive,
  manage,
  accessOpen,
  setAccessOpen,
}: {
  ctl: CodingCardCtl;
  bill: CodingBill;
  shownFiles: BillFile[];
  drive: DriveBackup | null;
  manage: boolean;
  accessOpen: boolean;
  setAccessOpen: Dispatch<SetStateAction<boolean>>;
}) {
  const canJournal = useAccess().can("journal");
  const {
    jobId,
    c,
    math,
    review,
    extraActions,
    stageVoid,
    onVoided,
    lineOps,
    billNumberDraft,
    setBillNumberDraft,
    saveBillNumber,
    billNumberSaving,
    monthOptions,
    setBillingMonth,
    monthSaving,
    reassignJob,
    changeVendor,
    reassigning,
    filingMsg,
  } = ctl;
  // Delete (owner, 2026-12-01): admin deletes, office and lead mark for
  // deletion. The section and its requests live in BillDeleteSection.tsx.
  const { role } = useAccess();
  const voidStaged = Boolean(bill && lineOps?.voids.has(bill.id));
  const actionFiles = shownFiles.filter((f) => f.url);
  const actionNote = "mb-2 text-[11px] text-neutral-500 dark:text-neutral-400";
  const actionBtn = "w-full";
  return (
    <div className="divide-y divide-line-soft text-left [&>*]:py-4 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
      <section>
        <SectionLabel className="mb-2">Open</SectionLabel>
        <ListCard>
          <ListRow
            href={`https://app.jobtread.com/jobs/${jobId}/documents/${bill.id}`}
            external
            label="JobTread"
            desc="This bill in JobTread"
          />
          {actionFiles.map((f) => (
            <ListRow
              key={f.id}
              href={isImageFile(f) ? f.url : namedPdfHref(f, false)}
              external
              label="Invoice"
              desc={f.name || "The attached file"}
            />
          ))}
          {/* A PDF saved from JobTread's own link keeps its long code as the
              name, so the save goes through the app, under the Drive name
              when the filed backup has one (else JobTread's). */}
          {actionFiles
            .filter((f) => !isImageFile(f))
            .map((f) => {
              const named = { url: f.url, name: drive?.fileName || f.name };
              return (
                <ListRow
                  key={`${f.id}-save`}
                  href={namedPdfHref(named, true)}
                  download={billPdfName(named.name, f.url ?? "")}
                  label="Download invoice"
                  desc={billPdfName(named.name, f.url ?? "")}
                />
              );
            })}
          {/* The Drive backup the hourly mirror keeps. Its filename is the one
              the re-file pipeline rewrites from this bill's coding, so it is
              where you check that a recode reached the filed backup. */}
          {drive?.fileUrl && (
            <ListRow
              href={drive.fileUrl}
              external
              label="Drive backup"
              desc={drive.fileName || "The filed PDF"}
            />
          )}
          {drive?.folderUrl && (
            <ListRow
              href={drive.folderUrl}
              external
              label="Drive folder"
              desc={drive.folderName || "Where the backup is filed"}
            />
          )}
          {/* Every write the app made to this bill, from the Financial Journal —
              only for someone who can open it (admin by default). */}
          {canJournal && (
            <ListRow
              href={`/journal?docId=${encodeURIComponent(bill.id)}`}
              label="History"
              desc="Every change the app made to this bill"
            />
          )}
        </ListCard>
      </section>

      {/* Filing — bill number, billing month and job. Writes-gated like the
          rest of the card, and hidden on an invoiced bill, whose month and
          job are fixed by what the client was already sent. */}
      {manage && !bill.invoiced && (
        <section className="space-y-3">
          <SectionLabel>Filing</SectionLabel>
          {/* Vendor Bill Number (JobTread externalId); commits on blur.
              JobTread's own document number is the placeholder when unset. */}
          <div>
            <Label htmlFor="filing-bill-number">Bill number</Label>
            <Input
              id="filing-bill-number"
              type="text"
              value={billNumberDraft}
              maxLength={32}
              disabled={billNumberSaving || monthSaving || reassigning}
              onChange={(e) => setBillNumberDraft(e.target.value)}
              onBlur={saveBillNumber}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder={bill.number ? `#${bill.number}` : "Invoice / bill number"}
              className="font-mono"
            />
          </div>
          <div>
            <Label htmlFor="filing-billing-month">Billing month</Label>
            <Select
              id="filing-billing-month"
              disabled={monthSaving || reassigning}
              value={(bill.issueDate ?? "").slice(0, 7)}
              onChange={(e) => setBillingMonth(e.target.value)}
            >
              <option value="">— set billing month —</option>
              {monthOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <ClosedMonthNote ym={(bill.issueDate ?? "").slice(0, 7)} />
          </div>
          {/* Draft-only: JobTread locks a committed bill, and the move is a
              delete+recreate. The picker is an action, not a selection — what
              it displays stays this bill's job — so the move runs off onSelect. */}
          {math.isDraft && (
            <div>
              <Label>Move to job</Label>
              <JobPicker
                value={jobId}
                includeAll={false}
                placeholder={c("recode.placeholder.chooseJob")}
                onChange={() => {}}
                onSelect={(j) => {
                  if (j) reassignJob(j);
                }}
              />
            </div>
          )}
          {/* Draft-only, same reason: JobTread can't change a bill's vendor, so
              the old draft is deleted and recreated under the new one. */}
          {math.isDraft && changeVendor && (
            <div>
              <Label htmlFor="filing-change-vendor">Change vendor</Label>
              <ChangeVendor disabled={reassigning} onPick={changeVendor} />
            </div>
          )}
          {(monthSaving || reassigning) && (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {reassigning ? "Moving…" : "Saving…"}
            </p>
          )}
          {filingMsg && (
            <Banner tone="neutral" className="!px-2 !py-1.5 !text-[11px]">
              {filingMsg}
            </Banner>
          )}
        </section>
      )}

      {/* Needs review — the note on a flagged bill: a correction this app cannot
          make itself. Companion-local, NOT a JobTread write, so an invoiced
          bill still gets it. The flag itself is the button on the bill. */}
      {review && (
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <SectionLabel>Needs review</SectionLabel>
            {review.flagged && <Chip tone="warning">⚑ Flagged</Chip>}
          </div>
          <p className={actionNote}>
            For a fix this app can&rsquo;t make — a paid, invoiced, or QuickBooks-pushed bill that
            needs work in JobTread or QuickBooks.
          </p>
          <Textarea
            value={review.note}
            onChange={(e) => review.setNote(e.target.value)}
            placeholder="What needs fixing?"
            rows={2}
          />
          <Button
            variant="secondary"
            size="sm"
            className={`mt-2 ${actionBtn}`}
            disabled={review.saving}
            onClick={() => review.save(true)}
            title="Saves the note and flags the bill"
          >
            {review.saving ? <Spinner className="mr-1.5" /> : null}
            {review.flagged ? "Save note" : "Save note and flag"}
          </Button>
          {(review.msg || (review.flagged && review.by)) && (
            <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
              {review.msg ||
                `Flagged by ${review.by}${
                  review.at
                    ? ` · ${new Date(review.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                    : ""
                }`}
            </p>
          )}
        </section>
      )}

      {/* Client access — this bill on the client's "Document Access" list in
          JobTread. Not hidden on an invoiced bill: that is exactly the one a
          client asks to see. */}
      {manage && (
        <section>
          <SectionLabel className="mb-2">Client access</SectionLabel>
          <p className={actionNote}>Let the client open this vendor invoice in JobTread.</p>
          <Button
            variant="secondary"
            size="sm"
            className={actionBtn}
            onClick={() => setAccessOpen((o) => !o)}
          >
            {accessOpen ? "Hide client access" : "Share this bill"}
          </Button>
          {accessOpen && (
            <div className="mt-2">
              <DocumentAccess docId={bill.id} scopeLabel="this bill" />
            </div>
          )}
        </section>
      )}

      {/* The host's own actions (the bill page's tracking-sheet push). */}
      {/* `empty:hidden`: the push renders nothing for a job with no sheet. */}
      {extraActions && <section className="empty:hidden">{extraActions}</section>}

      {/* DELETE. Admin deletes; office and lead mark for deletion. Not
          offered on an invoiced bill: its figures are already on the client's
          invoice. Last, so it is never the first thing a thumb lands on. */}
      {(stageVoid || onVoided) && !bill.invoiced && (
        <BillDeleteSection
          docId={bill.id}
          label={bill.label}
          role={role}
          canDelete={role === "admin" && manage}
          staged={voidStaged}
          stageDelete={stageVoid}
          onDeleted={onVoided}
          noteClass={actionNote}
          btnClass={actionBtn}
        />
      )}
    </div>
  );
}
