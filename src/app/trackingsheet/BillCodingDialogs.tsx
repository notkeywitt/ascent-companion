"use client";

import { CostCodeSelect } from "@/components/CostCodeSelect";
import { ReplaceInvoiceDialog } from "./ReplaceInvoiceDialog";
import { Button, Checkbox, Dialog, Input, Label, Spinner, Textarea } from "@/components/ui";
import { money } from "@/lib/money";
import type { CodingCardCtl } from "./billCodingTypes";
import type { BillCodingTools } from "./useBillCodingTools";

/**
 * The coding card's dialogs: Buy back, Split Bill, Recode All, Replace
 * Invoice and Create File. Moved out of BillCodingCard.tsx as-is.
 */
export function BillCodingDialogs({ ctl, tools }: { ctl: CodingCardCtl; tools: BillCodingTools }) {
  const {
    bill,
    lines,
    math,
    jobId,
    codeOptions,
    bulkCode,
    setBulkCode,
    applyCodeToAll,
    reloadBill,
    reassignJob,
    reassigning,
  } = ctl;
  const {
    buybackOpen,
    setBuybackOpen,
    showBuyback,
    buybackRunning,
    buybackSel,
    setBuybackSel,
    buybackTotal,
    runBuyback,
    shopJobId,
    buybackRows,
    splitOpen,
    setSplitOpen,
    showSplit,
    splitRunning,
    splitBlocked,
    splitSel,
    setSplitSel,
    splitTotal,
    runSplit,
    recodeAllOpen,
    setRecodeAllOpen,
    showRecodeAll,
    replaceOpen,
    setReplaceOpen,
    setCreateFileMsg,
    setMadeFiles,
    createFileOpen,
    setCreateFileOpen,
    creatingFile,
    prefillLoading,
    createFile,
    createFileDesc,
    setCreateFileDesc,
    createFileFields,
    setCreateFileField,
    createFileMsg,
  } = tools;
  return (
    <>
      {/* Buy back — pick the lines. A Dialog, like Recode All. The tick boxes
        are the whole point; nothing writes until the button at the foot is
        pressed. */}
      {buybackOpen && showBuyback && (
        <Dialog
          label="Buy back lines"
          size="sm"
          busy={buybackRunning}
          onClose={() => setBuybackOpen(false)}
          title="Buy back to Ascent - Shop"
          description={
            <>
              Ticked lines move onto a draft bill on the Shop job and come off this bill. They all
              land on the SAME Shop bill. This writes to JobTread straight away.
            </>
          }
          footer={
            <>
              <span className="mr-auto text-[11px] tabular-nums text-neutral-500">
                {buybackSel.length === 0
                  ? "Nothing selected"
                  : `${buybackSel.length} line${buybackSel.length === 1 ? "" : "s"} · ${money(buybackTotal)}`}
              </span>
              <Button
                variant="secondary"
                size="xs"
                disabled={buybackRunning}
                onClick={() => setBuybackOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={buybackSel.length === 0 || buybackRunning}
                onClick={() => void runBuyback()}
              >
                {buybackRunning ? <Spinner className="mr-1.5" /> : null}
                {buybackRunning ? "Buying back…" : `Buy back ${buybackSel.length || ""}`.trim()}
              </Button>
            </>
          }
        >

            {/* The WHOLE bill is a different operation, not "tick every line".
              Moving every line one at a time would leave an empty bill behind on
              the client job; moving the BILL is the job reassignment — one
              delete+recreate on Shop, PDF and all, re-filed in Drive. So it is the
              reassign path, and it runs in the background like any other move. */}
            {shopJobId && shopJobId !== jobId && (
              <Button
                variant="secondary"
                size="xs"
                disabled={buybackRunning || reassigning}
                onClick={() => {
                  setBuybackOpen(false);
                  reassignJob({ id: shopJobId, name: "Shop", customer: "Ascent" });
                }}
                className="mb-2 w-full !flex-col !items-start !whitespace-normal !py-2 text-left"
              >
                <span className="block text-xs font-semibold">Buy back the entire bill</span>
                <span className="mt-0.5 block text-[11px] font-normal text-neutral-500">
                  Moves the whole bill — every line and its PDF — onto Ascent - Shop, instead of
                  copying lines across. {money(math.isDraft ? math.total : (bill?.cost ?? 0))}
                </span>
              </Button>
            )}

            <ul className="-mx-1 px-1">
              {buybackRows.map((r) => (
                <li
                  key={r.line.id}
                  className="border-t border-line-soft first:border-0 dark:border-neutral-800"
                >
                  <label className="flex cursor-pointer items-start gap-2 py-2">
                    <Checkbox
                      checked={buybackSel.includes(r.line.id)}
                      disabled={buybackRunning}
                      onChange={() =>
                        setBuybackSel((sel) =>
                          sel.includes(r.line.id)
                            ? sel.filter((x) => x !== r.line.id)
                            : [...sel, r.line.id],
                        )
                      }
                      className="mt-0.5"
                    />
                    <span className="min-w-0 flex-1 text-xs">{r.name}</span>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {money(r.extended)}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
        </Dialog>
      )}

      {/* Split — tick the lines that go on the new bill. Nothing writes until
          the button at the foot. */}
      {splitOpen && showSplit && (
        <Dialog
          label="Split bill"
          size="sm"
          busy={splitRunning}
          onClose={() => setSplitOpen(false)}
          title="Split this bill"
          description={
            <>
              Ticked lines move to a new draft bill on this job: same vendor, same dates, invoice
              number with “-2”, and a copy of the PDF. The rest stay here. This writes to JobTread
              straight away.
            </>
          }
          footer={
            <>
              <span className="mr-auto text-[11px] tabular-nums text-neutral-500">
                {splitBlocked && splitSel.length > 0
                  ? splitBlocked
                  : splitSel.length === 0
                    ? "Nothing selected"
                    : `${splitSel.length} line${splitSel.length === 1 ? "" : "s"} · ${money(splitTotal)}`}
              </span>
              <Button variant="secondary" size="xs" disabled={splitRunning} onClick={() => setSplitOpen(false)}>
                Cancel
              </Button>
              <Button size="xs" disabled={Boolean(splitBlocked) || splitRunning} onClick={() => void runSplit()}>
                {splitRunning ? <Spinner className="mr-1.5" /> : null}
                {splitRunning ? "Splitting…" : "Split"}
              </Button>
            </>
          }
        >
          <ul className="-mx-1 px-1">
            {buybackRows.map((r) => (
              <li key={r.line.id} className="border-t border-line-soft first:border-0 dark:border-neutral-800">
                <label className="flex cursor-pointer items-start gap-2 py-2">
                  <Checkbox
                    checked={splitSel.includes(r.line.id)}
                    disabled={splitRunning}
                    onChange={() =>
                      setSplitSel((sel) =>
                        sel.includes(r.line.id) ? sel.filter((x) => x !== r.line.id) : [...sel, r.line.id],
                      )
                    }
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1 text-xs">{r.name}</span>
                  <span className="shrink-0 text-xs font-semibold tabular-nums">{money(r.extended)}</span>
                </label>
              </li>
            ))}
          </ul>
        </Dialog>
      )}

      {/* Recode All Lines. A Dialog at every width — a bottom sheet on a
        phone, a centred dialog from sm up, like the board's other dialogs — so
        the one code it asks for is the only thing on screen, and picking it
        can't be mistaken for coding the line it sat above. */}
      {recodeAllOpen && showRecodeAll && (
        <Dialog
          size="sm"
          onClose={() => setRecodeAllOpen(false)}
          title="Recode all lines"
          description={
            <>
              One cost code for all {lines.length} lines of this bill. Staged like any other recode
              — nothing writes until you sync.
            </>
          }
          footer={
            <>
              <Button variant="secondary" size="xs" onClick={() => setRecodeAllOpen(false)}>
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={!bulkCode}
                onClick={() => {
                  applyCodeToAll(bulkCode);
                  setRecodeAllOpen(false);
                }}
              >
                Apply to all {lines.length}
              </Button>
            </>
          }
        >
          <CostCodeSelect options={codeOptions} value={bulkCode} onChange={setBulkCode} inline />
        </Dialog>
      )}

      {replaceOpen && bill && reloadBill && (
        <ReplaceInvoiceDialog
          docId={bill.id}
          lines={lines}
          onClose={() => setReplaceOpen(false)}
          onSaved={(msg, fresh) => {
            setReplaceOpen(false);
            setCreateFileMsg(msg);
            if (fresh) setMadeFiles(fresh);
            void reloadBill();
          }}
        />
      )}

      {/* Create File. A Dialog, like the two above. Every field on the record is
        pre-filled from the bill and editable: a hand-entered bill can carry a
        misspelled vendor or the wrong job label, and the ONE fact the bill
        can't supply — what the charge was for — is the field below them. */}
      {createFileOpen && bill && (
        <Dialog
          busy={creatingFile}
          onClose={() => setCreateFileOpen(false)}
          title="Create a file for this bill"
          description={
            <>
              Makes an Ascent record PDF — its {lines.length} line{lines.length === 1 ? "" : "s"}{" "}
              and {money(math.total)} — and attaches it in JobTread. Pre-filled from the bill;
              change anything before creating it.
              {prefillLoading && " Loading…"}
            </>
          }
          footer={
            <>
              <Button
                variant="secondary"
                size="xs"
                disabled={creatingFile}
                onClick={() => setCreateFileOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="xs"
                disabled={creatingFile || !createFileDesc.trim()}
                onClick={createFile}
              >
                {creatingFile ? "Creating…" : "Create File"}
              </Button>
            </>
          }
        >
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label htmlFor="cf-vendor">Vendor</Label>
                <Input
                  id="cf-vendor"
                  autoFocus
                  value={createFileFields.vendor}
                  onChange={setCreateFileField("vendor")}
                />
              </div>
              <div>
                <Label htmlFor="cf-number">Bill number</Label>
                <Input
                  id="cf-number"
                  value={createFileFields.billNumber}
                  onChange={setCreateFileField("billNumber")}
                />
              </div>
              <div>
                <Label htmlFor="cf-job">Job</Label>
                <Input
                  id="cf-job"
                  value={createFileFields.job}
                  onChange={setCreateFileField("job")}
                />
              </div>
              <div>
                <Label htmlFor="cf-customer">Customer</Label>
                <Input
                  id="cf-customer"
                  value={createFileFields.customer}
                  onChange={setCreateFileField("customer")}
                />
              </div>
              <div>
                <Label htmlFor="cf-issue">Bill date</Label>
                <Input
                  id="cf-issue"
                  type="date"
                  value={createFileFields.issueDate}
                  onChange={setCreateFileField("issueDate")}
                />
              </div>
              <div>
                <Label htmlFor="cf-due">Payment due</Label>
                <Input
                  id="cf-due"
                  value={createFileFields.dueDate}
                  placeholder="e.g. net-30"
                  onChange={setCreateFileField("dueDate")}
                />
              </div>
            </div>
            <div className="mt-2.5">
              <Label htmlFor="cf-desc">Description</Label>
              <Textarea
                id="cf-desc"
                rows={4}
                value={createFileDesc}
                placeholder="e.g. Counter charge for lumber picked up 8/14 — no invoice given at the yard."
                onChange={(e) => setCreateFileDesc(e.target.value)}
              />
            </div>
            {createFileMsg && (
              <p className="mt-1.5 text-[11px] text-danger">{createFileMsg}</p>
            )}
        </Dialog>
      )}
    </>
  );
}
