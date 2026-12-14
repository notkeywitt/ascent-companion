"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Input,
  ListCard,
  ListRow,
  MetaLine,
  SectionHeading,
  Select,
  StatementBlock,
} from "@/components/ui";
import type { Recon } from "@/components/InvoiceReconcile";
import { parseDollars, type Draw } from "@/lib/deposits";
import type { DepositsPayload } from "@/lib/depositRead";
import { money } from "@/lib/money";

/**
 * The job's DEPOSIT, beside the month's invoice panel: one deposit amount and a
 * list of draws (owner, 2026-12-13). Rules: `src/lib/deposits.ts`.
 *
 * Two cards. The display card shows what is left, applies the deposit to the
 * month's draft invoice (the ONE JobTread write, `/api/deposits/apply`, after a
 * confirm and only when the app's JobTread writes are on) and lists the draws.
 * The edit card sets the deposit, the payments that paid it, and the draws.
 */

const dateLabel = (iso: string | null | undefined) =>
  iso
    ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";

const drawLabel = (d: Draw) => (d.invoiceNumber != null ? `Invoice #${d.invoiceNumber}` : d.note || "Draw");

export function DepositCard({
  jobId,
  recon,
  writes = false,
}: {
  jobId: string;
  recon: Recon | null;
  /** The app's JobTread writes are on: the apply button works. */
  writes?: boolean;
}) {
  const [data, setData] = useState<DepositsPayload | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  /** The typed amount to apply; null = the draft's current draw. */
  const [applyInput, setApplyInput] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    setEditing(false);
    setApplyInput(null);
    (async () => {
      try {
        const res = await fetch(`/api/deposits?jobId=${encodeURIComponent(jobId)}`);
        const j = await res.json();
        if (!live) return;
        if (res.ok) setData(j);
        else setError(j.error ?? "Failed");
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Network error");
      }
    })();
    return () => {
      live = false;
    };
  }, [jobId]);

  const send = useCallback(async (url: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Failed");
      setData(j);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  const post = (body: Record<string, unknown>) => send("/api/deposits", { jobId, ...body });

  if (error && !data) {
    return (
      <Banner tone="warning" className="mt-3 text-xs">
        Couldn&apos;t read the deposit: {error}
      </Banner>
    );
  }
  if (!data) return null;

  const dep = data.deposit;
  const draft = (recon?.invoices ?? []).find((i) => i.status === "draft");
  const current = draft ? dep.draws.find((d) => d.invoiceId === draft.id && d.state === "ok") : undefined;
  const applyValue = applyInput ?? (current ? String(current.amount) : "");
  const applyAmount = parseDollars(applyValue);

  const apply = async () => {
    if (!draft) return;
    const what =
      applyAmount === 0
        ? `Remove the deposit from draft #${draft.number} in JobTread?`
        : `Apply ${money(applyAmount)} of the deposit to draft #${draft.number} in JobTread?`;
    if (!window.confirm(what)) return;
    if (await send("/api/deposits/apply", { invoiceId: draft.id, amount: applyAmount })) setApplyInput(null);
  };

  const draws = [...dep.draws].reverse();

  return (
    <>
      <Card className="mt-3">
        <SectionHeading
          trailing={
            <Button size="xs" variant="ghost" onClick={() => setEditing((v) => !v)}>
              {editing ? "Close" : dep.amount == null ? "New deposit" : "Edit"}
            </Button>
          }
        >
          Deposit
        </SectionHeading>
        <StatementBlock
          rule={false}
          className="mt-2"
          label="Deposit remaining"
          value={dep.left == null ? "—" : money(dep.left)}
        />

        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <Input
            inputMode="decimal"
            className="w-36"
            placeholder="$0.00"
            aria-label="Apply deposit to current invoice"
            value={applyValue}
            disabled={!draft}
            onChange={(e) => setApplyInput(e.target.value)}
          />
          <Button
            size="sm"
            type="submit"
            disabled={
              busy ||
              !draft ||
              !writes ||
              dep.amount == null ||
              applyValue.trim() === "" ||
              !Number.isFinite(applyAmount) ||
              applyAmount < 0 ||
              applyAmount === (current?.amount ?? 0)
            }
          >
            {draft ? `${current ? "Update" : "Apply to"} #${draft.number}` : "Apply to current invoice"}
          </Button>
          {(!draft || !writes) && (
            <MetaLine items={[!draft ? "No draft invoice this month" : "JobTread changes are off here"]} />
          )}
        </form>

        {draws.length > 0 && (
          <ListCard className="mt-3">
            {draws.map((d) => {
              const counted = d.state === "ok";
              return (
                <ListRow
                  key={d.id}
                  label={<span className={counted ? "" : "text-neutral-400"}>{drawLabel(d)}</span>}
                  desc={
                    <MetaLine
                      items={[
                        dateLabel(d.date),
                        d.invoiceNumber != null ? d.note || null : null,
                        d.state === "voided" ? "Invoice voided" : null,
                        d.state === "removed" ? "Line removed in JobTread" : null,
                      ]}
                    />
                  }
                  trailing={
                    <span className={`tabular-nums text-sm ${counted ? "" : "text-neutral-400 line-through"}`}>
                      −{money(d.amount)}
                    </span>
                  }
                />
              );
            })}
          </ListCard>
        )}

        {error && !editing && (
          <Banner tone="error" className="mt-3 text-xs">
            {error}
          </Banner>
        )}
      </Card>

      {editing && <DepositEditor data={data} busy={busy} error={error} post={post} />}
    </>
  );
}

function DepositEditor({
  data,
  busy,
  error,
  post,
}: {
  data: DepositsPayload;
  busy: boolean;
  error: string;
  post: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const dep = data.deposit;
  const [amount, setAmount] = useState(dep.amount == null ? "" : String(dep.amount));
  const [paid, setPaid] = useState<string[]>(dep.paymentIds);
  const [draw, setDraw] = useState({ amount: "", date: "", note: "" });

  const savedAmount = dep.amount == null ? "" : String(dep.amount);
  const dirty =
    amount.trim() !== savedAmount || paid.length !== dep.paymentIds.length || paid.some((id) => !dep.paymentIds.includes(id));
  const lineLabel = (l: (typeof dep.unlisted)[number]) =>
    `#${l.invoice.number ?? "?"} · ${money(-l.price)}${l.invoice.status === "draft" ? " · draft" : ""}`;

  return (
    <Card className="mt-3">
      <SectionHeading>{dep.amount == null ? "New deposit" : "Edit deposit"}</SectionHeading>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Input
          inputMode="decimal"
          className="w-44"
          placeholder="Deposit amount"
          aria-label="Deposit amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <Button
          size="sm"
          disabled={busy || !dirty || (amount.trim() !== "" && !(parseDollars(amount) > 0))}
          onClick={() => post({ action: "save-deposit", amount: amount.trim() === "" ? null : parseDollars(amount), paymentIds: paid })}
        >
          Save
        </Button>
      </div>

      {data.payments.length > 0 && (
        <div className="mt-4">
          <SectionHeading>Which payment was the deposit?</SectionHeading>
          <div className="mt-2 space-y-1">
            {data.payments.map((p) => (
              <Checkbox
                key={p.id}
                checked={paid.includes(p.id)}
                onChange={(e) => setPaid((ids) => (e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id)))}
                label={
                  <MetaLine
                    className="!text-sm"
                    items={[
                      money(p.amount),
                      dateLabel(p.paidAt),
                      p.source,
                      p.invoiceNumbers.length ? p.invoiceNumbers.map((n) => `#${n}`).join(", ") : null,
                    ]}
                  />
                }
              />
            ))}
          </div>
        </div>
      )}

      <div className="mt-4">
        <SectionHeading>Draws</SectionHeading>
        {dep.draws.length > 0 && (
          <ListCard className="mt-2">
            {dep.draws.map((d) => (
              <ListRow
                key={d.id}
                wrap
                label={`${drawLabel(d)} · −${money(d.amount)}`}
                desc={
                  d.lineId ? (
                    <MetaLine items={[dateLabel(d.date), "Attached to the invoice line"]} />
                  ) : dep.unlisted.length ? (
                    <Select
                      className="mt-1 w-56"
                      aria-label="Attach to an invoice line"
                      value=""
                      disabled={busy}
                      onChange={(e) => e.target.value && post({ action: "attach-draw", id: d.id, lineId: e.target.value })}
                    >
                      <option value="">Attach to an invoice line…</option>
                      {dep.unlisted.map((l) => (
                        <option key={l.id} value={l.id}>
                          {lineLabel(l)}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <MetaLine items={[dateLabel(d.date)]} />
                  )
                }
                trailing={
                  <span className="flex gap-1">
                    {d.lineId && (
                      <Button size="xs" variant="ghost" disabled={busy} onClick={() => post({ action: "attach-draw", id: d.id, lineId: null })}>
                        Detach
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        window.confirm(`Remove the ${money(d.amount)} draw from the list? JobTread is not changed.`) &&
                        post({ action: "remove-draw", id: d.id })
                      }
                    >
                      Remove
                    </Button>
                  </span>
                }
              />
            ))}
          </ListCard>
        )}

        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await post({ action: "add-draw", ...draw, amount: parseDollars(draw.amount) })) {
              setDraw({ amount: "", date: "", note: "" });
            }
          }}
        >
          <Input
            inputMode="decimal"
            className="w-32"
            placeholder="Amount"
            aria-label="Draw amount"
            value={draw.amount}
            onChange={(e) => setDraw({ ...draw, amount: e.target.value })}
          />
          <Input
            type="date"
            className="w-40"
            aria-label="Draw date"
            value={draw.date}
            onChange={(e) => setDraw({ ...draw, date: e.target.value })}
          />
          <Input
            className="min-w-0 flex-1"
            placeholder="Note"
            aria-label="Draw note"
            value={draw.note}
            onChange={(e) => setDraw({ ...draw, note: e.target.value })}
          />
          <Button size="sm" type="submit" disabled={busy || !(parseDollars(draw.amount) > 0)}>
            Add draw
          </Button>
        </form>
      </div>

      {dep.unlisted.length > 0 && (
        <div className="mt-4">
          <SectionHeading>Deposit lines in JobTread, not on the list</SectionHeading>
          <ListCard className="mt-2">
            {dep.unlisted.map((l) => (
              <ListRow
                key={l.id}
                label={lineLabel(l)}
                desc={<MetaLine items={[dateLabel(l.invoice.issueDate)]} />}
                trailing={
                  <Button
                    size="xs"
                    disabled={busy}
                    onClick={() =>
                      post({ action: "add-draw", amount: -l.price, date: l.invoice.issueDate ?? "", note: "", lineId: l.id })
                    }
                  >
                    Add
                  </Button>
                }
              />
            ))}
          </ListCard>
        </div>
      )}

      {error && (
        <Banner tone="error" className="mt-3 text-xs">
          {error}
        </Banner>
      )}
    </Card>
  );
}
