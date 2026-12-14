"use client";

import { useState } from "react";
import { Button, Checkbox, Dialog, Spinner, btn } from "@/components/ui";
import { JtLink } from "@/components/JtLink";
import { COMPANY_TZ } from "@/lib/billing";
import { money } from "@/lib/money";
import type { DraftUpdatePlan, DraftUpdateResult } from "@/lib/jobtread";

type Preview = Omit<DraftUpdatePlan, "lineItems">;

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-US", { timeZone: COMPANY_TZ, month: "short", day: "numeric", year: "numeric" })
    : "";

/** At most `n` names, then "and N more". */
const some = (names: string[], n = 4) =>
  names.length <= n ? names.join("; ") : `${names.slice(0, n).join("; ")}; and ${names.length - n} more`;

/**
 * "Update draft invoice" — rebuild the month's draft client invoice from the
 * current bills and time, IN PLACE, so it keeps its number
 * (POST /api/invoice-draft/update). Opens on a preview of what will change;
 * nothing is written until Update draft.
 */
export function InvoiceUpdateButton({
  jobId,
  ym,
  month,
  number,
  writes,
  small = false,
  onUpdated,
}: {
  jobId: string;
  ym: string;
  /** "November 2026" — what the dialog calls the month. */
  month: string;
  /** The draft's JobTread number, when the board knows it. */
  number: number | string | null;
  /** Omit to take the server's answer from the preview (Invoice Status). */
  writes?: boolean;
  /** A small button, for the bills' toolbar or a card's header (Labor). */
  small?: boolean;
  onUpdated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [keep, setKeep] = useState<string[]>([]);
  const [done, setDone] = useState<DraftUpdateResult | null>(null);
  const [previewOnly, setPreviewOnly] = useState(false);
  const [serverWrites, setServerWrites] = useState<boolean | null>(null);
  const writesOff = (writes ?? serverWrites) === false;

  const call = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/invoice-draft/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, ym, ...body }),
    });
    const j = await res.json();
    if (!res.ok || j?.error) throw new Error(j?.error || `Request failed (${res.status})`);
    return j;
  };

  const start = async () => {
    setOpen(true);
    setBusy(true);
    setError("");
    try {
      const j = await call({});
      setPreview(j.preview);
      setKeep(j.preview.kept);
      setServerWrites(j.writes !== false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the draft.");
    } finally {
      setBusy(false);
    }
  };

  const update = async () => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const j = await call({ invoiceId: preview.invoiceId, fingerprint: preview.fingerprint, keep, confirm: true });
      if (j.wrote) {
        setDone(j.result);
      } else {
        setPreviewOnly(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  };

  // On close, not on update: the board's re-read can hide this button (the
  // month fully invoiced), which would take the result off screen.
  const close = () => {
    if (done) onUpdated();
    setOpen(false);
    setPreview(null);
    setDone(null);
    setError("");
    setPreviewOnly(false);
  };

  const label = preview?.number != null ? `#${preview.number}` : number != null ? `#${number}` : "";
  const r = preview?.refs;
  const keptPrice = preview
    ? preview.offLines.filter((o) => keep.includes(o.id)).reduce((s, o) => s + o.price, 0) -
      preview.offLines.filter((o) => preview.kept.includes(o.id)).reduce((s, o) => s + o.price, 0)
    : 0;
  const afterPrice = preview ? Math.round((preview.after.price + keptPrice) * 100) / 100 : 0;
  const nothingToDo =
    !!preview &&
    preview.added.count === 0 &&
    preview.offLines.every((o) => keep.includes(o.id)) &&
    !r!.addBills.length &&
    !r!.removeBills.length &&
    !r!.addTime.length &&
    !r!.removeTime.length;

  return (
    <>
      <Button variant="secondary" size={small ? "xs" : undefined} className={small ? "" : "min-h-11"} onClick={start}>
        Update draft invoice
      </Button>
      {open && (
        <Dialog
          busy={busy}
          onClose={close}
          size="lg"
          title={done ? `Draft invoice ${label} updated` : `Update draft invoice ${label}?`}
          description={
            <>
              {month}. Rebuilds the draft from this month&apos;s approved bills and time. It keeps its invoice number
              and date, and stays a draft: send it from JobTread when it is right.
            </>
          }
          footer={
            done ? (
              <div className="grid w-full grid-cols-2 gap-2">
                <Button variant="secondary" className="min-h-11 w-full" onClick={close}>
                  Close
                </Button>
                <JtLink href={done.url} className={btn("primary", "md", "min-h-11 w-full")}>
                  Open in JobTread ↗
                </JtLink>
              </div>
            ) : (
              <div className="grid w-full grid-cols-2 gap-2">
                <Button variant="secondary" className="min-h-11 w-full" onClick={close} disabled={busy}>
                  {previewOnly ? "Close" : "Cancel"}
                </Button>
                <Button className="min-h-11 w-full" onClick={update} disabled={busy || !preview || nothingToDo || previewOnly}>
                  {busy && preview ? "Updating…" : "Update draft"}
                </Button>
              </div>
            )
          }
        >
          {busy && !preview && (
            <p className="flex items-center gap-2 text-sm text-neutral-500">
              <Spinner /> Checking the draft against this month&apos;s bills and time…
            </p>
          )}

          {done && (
            <div className="space-y-2 text-sm">
              <p>
                Total before tax:{" "}
                <span className="tabular-nums">{money(done.before)}</span> →{" "}
                <span className="font-semibold tabular-nums">{money(done.after)}</span>
              </p>
              {done.notes.length === 0 ? (
                <p className="text-ok">Every bill and time entry on it is marked billed by this invoice, and nothing else is.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-warn">
                  {done.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {preview && !done && (
            <div className="space-y-4 text-sm">
              <p>
                Total before tax: <span className="tabular-nums">{money(preview.before.price)}</span> →{" "}
                <span className="font-semibold tabular-nums">{money(afterPrice)}</span>
              </p>

              {nothingToDo ? (
                <p className="text-ok">This draft already matches the month. There is nothing to update.</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  <li className="py-2">
                    {preview.unchanged} line{preview.unchanged === 1 ? "" : "s"} stay as they are.
                  </li>
                  {preview.added.count > 0 && (
                    <li className="py-2">
                      {preview.added.count} line{preview.added.count === 1 ? "" : "s"} added or brought up to date (
                      <span className="tabular-nums">{money(preview.added.price)}</span>).
                    </li>
                  )}
                  {preview.deposit.count > 0 && (
                    <li className="py-2">
                      The deposit line stays (<span className="tabular-nums">{money(preview.deposit.price)}</span>).
                    </li>
                  )}
                  {r!.addBills.length > 0 && (
                    <li className="py-2">
                      Now billed by this invoice: {some(r!.addBills.map((b) => `${b.label} (${money(b.cost)})`))}.
                    </li>
                  )}
                  {r!.addTime.length > 0 && (
                    <li className="py-2">
                      Labor now billed by this invoice: {r!.addTime.length} time entr{r!.addTime.length === 1 ? "y" : "ies"} (
                      {some(r!.addTime.map((t) => `${t.who}, ${day(t.day)}`))}).
                    </li>
                  )}
                  {r!.removeBills.length > 0 && (
                    <li className="py-2 text-warn">
                      No longer on this invoice: {some(r!.removeBills.map((b) => `${b.label} (${money(b.cost)}, ${b.why})`))}.
                    </li>
                  )}
                  {r!.removeTime.length > 0 && (
                    <li className="py-2 text-warn">
                      Labor no longer on this invoice: {some(r!.removeTime.map((t) => `${t.who}, ${day(t.startedAt)}`))}. It
                      is not {month}&apos;s labor any more.
                    </li>
                  )}
                </ul>
              )}

              {preview.offLines.length > 0 && (
                <div className="space-y-2">
                  <p className="font-medium">Lines on the draft that the new version does not have</p>
                  <p className="text-neutral-500">
                    A line typed by hand in JobTread is kept unless you untick it. The others came from a bill or
                    labor that has changed since, and the new version has the current amounts.
                  </p>
                  <ul className="divide-y divide-line-soft">
                    {preview.offLines.map((o) => (
                      <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                        <Checkbox
                          className="min-h-11"
                          label={
                            <span>
                              Keep {o.name || "Line"}
                              {o.code ? <span className="text-neutral-500"> · {o.code}</span> : null}
                            </span>
                          }
                          checked={keep.includes(o.id)}
                          disabled={busy}
                          onChange={(e) =>
                            setKeep((k) => (e.target.checked ? [...k, o.id] : k.filter((x) => x !== o.id)))
                          }
                        />
                        <span className="shrink-0 tabular-nums">{money(o.price)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {!nothingToDo && (
                <p className="text-neutral-500">
                  This changes a real draft in the live JobTread account. Anything changed by hand on the draft is
                  replaced: fix a bill or time entry, then update again.
                </p>
              )}
              {previewOnly && <p className="text-warn">Preview only: nothing was changed.</p>}
            </div>
          )}

          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          {writesOff && !done && (
            <p className="mt-2 text-[11px] text-warn">Writes are disabled on this deployment — this will preview only.</p>
          )}
        </Dialog>
      )}
    </>
  );
}
