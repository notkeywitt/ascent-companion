"use client";

import { useEffect, useState } from "react";
import { Button, Dialog, Spinner, btn } from "@/components/ui";
import { JtLink } from "@/components/JtLink";
import { money } from "@/lib/money";
import type { ConnectPlan, ConnectResult } from "@/lib/jobtread";

/** At most `n` names, then "and N more". */
const some = (names: string[], n = 4) =>
  names.length <= n ? names.join("; ") : `${names.slice(0, n).join("; ")}; and ${names.length - n} more`;

const call = async (body: Record<string, unknown>) => {
  const res = await fetch("/api/invoice-draft/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await res.json();
  if (!res.ok || j?.error) throw new Error(j?.error || `Request failed (${res.status})`);
  return j;
};

/**
 * The month's invoices that can take its open bills and labor (a clone made in
 * JobTread carries the lines but none of the links). Office and admin only;
 * `on` false skips the read.
 */
export function useConnectable(jobId: string, ym: string, on: boolean, nonce = 0): ConnectPlan[] {
  const [plans, setPlans] = useState<ConnectPlan[]>([]);
  useEffect(() => {
    if (!on) return setPlans([]);
    let live = true;
    call({ jobId, ym })
      .then((j) => live && setPlans(j.plans ?? []))
      .catch(() => live && setPlans([]));
    return () => {
      live = false;
    };
  }, [jobId, ym, on, nonce]);
  return plans;
}

/**
 * "Connect bills and labor to #N" — mark the month's bills and time as billed by
 * an invoice that already carries their lines (POST /api/invoice-draft/connect).
 * Opens on a preview; nothing is written until Connect.
 */
export function InvoiceConnectButton({
  jobId,
  ym,
  invoiceId,
  number,
  small = false,
  onDone,
}: {
  jobId: string;
  ym: string;
  invoiceId: string;
  number: number | string | null;
  small?: boolean;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<ConnectPlan | null>(null);
  const [writes, setWrites] = useState(true);
  const [done, setDone] = useState<ConnectResult | null>(null);
  const [previewOnly, setPreviewOnly] = useState(false);
  // The read came back with nothing to connect (every approved bill and time
  // entry this month is already on an invoice), so say so, not a blank box.
  const [empty, setEmpty] = useState(false);
  const label = number != null && number !== "" ? `#${number}` : "this invoice";

  const start = async () => {
    setOpen(true);
    setBusy(true);
    setError("");
    setEmpty(false);
    try {
      const j = await call({ jobId, ym, invoiceId });
      setPlan(j.plans?.[0] ?? null);
      setEmpty(!j.plans?.[0]);
      setWrites(j.writes !== false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the invoice.");
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    if (!plan) return;
    setBusy(true);
    setError("");
    try {
      const j = await call({ jobId, ym, invoiceId, fingerprint: plan.fingerprint, confirm: true });
      if (j.wrote) setDone(j.result);
      else setPreviewOnly(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Connecting failed.");
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (done) onDone();
    setOpen(false);
    setPlan(null);
    setDone(null);
    setError("");
    setPreviewOnly(false);
    setEmpty(false);
  };

  const count = plan ? plan.bills.length + plan.time.length : 0;
  const hours = plan ? plan.time.reduce((s, t) => s + t.cost, 0) : 0;

  return (
    <>
      <Button variant="secondary" size={small ? "xs" : undefined} className={small ? "" : "min-h-11"} onClick={start}>
        Connect bills and labor to {label}
      </Button>
      {open && (
        <Dialog
          busy={busy}
          onClose={close}
          size="lg"
          title={done ? `Connected to ${label}` : `Connect bills and labor to ${label}?`}
          description={
            <>
              Marks this month&apos;s bills and labor as billed by {label}, where their lines already are. The
              invoice&apos;s lines, total and status stay as they are, and nothing goes to QuickBooks.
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
                  {previewOnly || empty ? "Close" : "Cancel"}
                </Button>
                <Button className="min-h-11 w-full" onClick={connect} disabled={busy || !plan || !count || previewOnly}>
                  {busy && plan ? "Connecting…" : "Connect"}
                </Button>
              </div>
            )
          }
        >
          {busy && !plan && (
            <p className="flex items-center gap-2 text-sm text-neutral-500">
              <Spinner /> Matching the invoice&apos;s lines to this month&apos;s bills and labor…
            </p>
          )}

          {done && (
            <div className="space-y-2 text-sm">
              {done.notes.length === 0 ? (
                <p className="text-ok">
                  {done.added} bills and time entries are now marked billed by {label}.
                </p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-warn">
                  {done.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {plan && !done && (
            <div className="space-y-3 text-sm">
              {!count ? (
                <p className="text-ok">Nothing open this month matches a line on {label}. There is nothing to connect.</p>
              ) : (
                <ul className="divide-y divide-line-soft">
                  {plan.bills.length > 0 && (
                    <li className="py-2">
                      {plan.bills.length} bill{plan.bills.length === 1 ? "" : "s"}:{" "}
                      {some(plan.bills.map((b) => `${b.label} (${money(b.cost)})`))}.
                    </li>
                  )}
                  {plan.time.length > 0 && (
                    <li className="py-2">
                      Labor: {plan.time.length} time entr{plan.time.length === 1 ? "y" : "ies"} (
                      <span className="tabular-nums">{money(hours)}</span>).
                    </li>
                  )}
                </ul>
              )}
              {plan.partly.length > 0 && (
                <p className="text-warn">
                  Only partly on {label}, so left alone: {some(plan.partly)}. Fix the invoice or the bill, then
                  connect again.
                </p>
              )}
              {plan.unexplained.length > 0 && (
                <p className="text-neutral-500">
                  Lines on {label} with no open bill or labor behind them:{" "}
                  {some(plan.unexplained.map((l) => `${l.name || "Line"}${l.code ? ` · ${l.code}` : ""} (${money(l.cost)})`))}.
                </p>
              )}
              {previewOnly && <p className="text-warn">Preview only: nothing was changed.</p>}
            </div>
          )}

          {empty && !error && (
            <p className="text-sm">
              Nothing to connect. This month has no approved bill or time entry left off an invoice, so there is
              nothing to mark as billed by {label}. If a bill is still missing, check that it is approved in
              JobTread, then run the job check again.
            </p>
          )}

          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          {!writes && !done && (
            <p className="mt-2 text-[11px] text-warn">Writes are disabled on this deployment — this will preview only.</p>
          )}
        </Dialog>
      )}
    </>
  );
}
