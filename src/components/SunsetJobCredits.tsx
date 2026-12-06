"use client";

import { useState } from "react";

import { JtLink } from "./JtLink";
import { Banner, Button, Chip, MetaLine, QuietInput, Spinner } from "./ui";
import { money as moneyN } from "@/lib/money";
import { reconcileState, type ReconcileResult } from "@/lib/sunsetReconcile";
import {
  creditsBalance,
  splitStatementCredit,
  statementCreditTotal,
  type JobCredit,
} from "@/lib/sunsetJobCredits";

// Statement credits, one per job (owner, 2026-12-04), shown inside Create Bills.
// For each statement of the month: its credit split across the jobs its invoices
// sit on, by each job's share. The office checks and adjusts each amount, then
// creates them. Made credits are approved and applied (the credit adjustment
// JobTread needs before it pushes a vendor credit) from the same list.

interface StatementRow {
  expId: string;
  accountName: string;
  project: string;
  statementNumber: string;
  total: string;
  discount: string;
}
interface Rc extends ReconcileResult {
  month: string;
  year: string;
  match?: ReconcileResult["match"] & { matched?: { docId: string; docIds?: string[] }[] };
}
interface Invoice {
  docId: string;
  jobId: string;
  jobName: string;
  cost: number;
}
interface Made {
  docId: string;
  jobId: string;
  jobName: string;
  cost: number;
  balance: number;
  status: string;
  qboId: string;
  hasFile: boolean;
}
interface Review {
  expId: string;
  label: string;
  green: boolean;
  discount: number;
  carried: number;
  total: number;
  rows: (JobCredit & { edit: string })[];
  made: Made[];
}

/**
 * A credit's three steps, each green when done: approved, credit applied (the
 * credit adjustment QuickBooks needs), and in QuickBooks. QuickBooks refuses a
 * vendor credit until it is applied ("Document payment required", 2026-12-03).
 */
function CreditMarks({ c }: { c: Made }) {
  const steps = [
    { label: "Approved", done: c.status !== "draft" },
    { label: "Applied", done: c.status !== "draft" && c.balance >= 0 },
    { label: "In QuickBooks", done: !!c.qboId },
    { label: "PDF", done: c.hasFile },
  ];
  return (
    <span
      className="flex gap-1"
      aria-label={steps.map((s) => `${s.label}: ${s.done ? "done" : "not yet"}`).join(", ")}
    >
      {steps.map((s) => (
        <Chip key={s.label} tone={s.done ? "success" : "neutral"}>
          {s.done ? "✓ " : ""}
          {s.label}
        </Chip>
      ))}
    </span>
  );
}

const jobDocUrl = (jobId: string, docId: string) =>
  `https://app.jobtread.com/jobs/${encodeURIComponent(jobId)}/documents/${encodeURIComponent(docId)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function SunsetJobCredits({
  month,
  recon,
  statements,
}: {
  month: string;
  recon: Record<string, unknown>;
  statements: readonly StatementRow[];
}) {
  const [state, setState] = useState<"idle" | "loading" | "ready">("idle");
  const [reviews, setReviews] = useState<Review[]>([]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function load() {
    setState("loading");
    setMsg(null);
    try {
      const rcBy = recon as Record<string, Rc>;
      const inMonth = statements.filter((s) => {
        const rc = rcBy[s.expId];
        return rc && `${rc.year}-${String(rc.month).padStart(2, "0")}` === month;
      });
      const docsBy = new Map(
        inMonth.map((s) => [
          s.expId,
          [
            ...new Set(
              (rcBy[s.expId].match?.matched ?? [])
                .flatMap((m) => m.docIds ?? [m.docId])
                .filter(Boolean),
            ),
          ],
        ]),
      );
      const [inv, made] = await Promise.all([
        fetch("/api/sunset-statements/month-invoices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docIds: [...docsBy.values()].flat() }),
        }).then((r) => r.json()),
        fetch(
          `/api/sunset-statement-bills/credits?expIds=${inMonth.map((s) => encodeURIComponent(s.expId)).join(",")}`,
        ).then((r) => r.json()),
      ]);
      if (inv.ok === false) throw new Error(inv.error ?? "Could not read the invoices");
      if (made.ok === false)
        throw new Error(made.error ?? "Could not read the credits already made");
      const byDoc = new Map((inv.invoices as Invoice[]).map((i) => [i.docId, i]));
      setReviews(
        inMonth.map((s) => {
          const rc = rcBy[s.expId];
          const jobs = new Map<string, { jobId: string; jobName: string; invoiceTotal: number }>();
          for (const d of docsBy.get(s.expId) ?? []) {
            const i = byDoc.get(d);
            if (!i) continue;
            const j = jobs.get(i.jobId) ?? { jobId: i.jobId, jobName: i.jobName, invoiceTotal: 0 };
            j.invoiceTotal = r2(j.invoiceTotal + i.cost);
            jobs.set(i.jobId, j);
          }
          const discount = Number(s.discount) || 0;
          const carried = r2((Number(s.total) || 0) - (rc.statementTotal ?? 0));
          const rows = splitStatementCredit([...jobs.values()], discount, carried).map((x) => ({
            ...x,
            edit: x.amount.toFixed(2),
          }));
          return {
            expId: s.expId,
            label: `${s.accountName || s.project} #${s.statementNumber || s.expId}`,
            green:
              !!rc.hasLineItems &&
              reconcileState({ extractedAt: "", net: "", total: "" }, rc).reconciled,
            discount,
            carried,
            total: statementCreditTotal(discount, carried),
            rows,
            made: (made.credits?.[s.expId] ?? []) as Made[],
          };
        }),
      );
      setState("ready");
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "Request failed" });
      setState("idle");
    }
  }

  const setEdit = (expId: string, jobId: string, v: string) =>
    setReviews((rs) =>
      rs.map((r) =>
        r.expId !== expId
          ? r
          : { ...r, rows: r.rows.map((x) => (x.jobId === jobId ? { ...x, edit: v } : x)) },
      ),
    );
  const amounts = (r: Review) => r.rows.map((x) => Number(x.edit) || 0);
  const ready = (r: Review) =>
    r.green && !r.made.length && r.total !== 0 && creditsBalance(amounts(r), r.total);

  async function create(list: Review[]) {
    setMsg(null);
    const bad: string[] = [];
    for (const r of list) {
      setBusy(`Creating credits for ${r.label}…`);
      const res = await fetch("/api/sunset-statement-bills/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expId: r.expId,
          carried: r.carried,
          credits: r.rows.map((x) => ({ jobId: x.jobId, amount: Number(x.edit) || 0 })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.error) bad.push(`${r.label}: ${j.error ?? "failed"}`);
      else if (j.previewed) bad.push("JobTread writes are off, so nothing was created.");
      else if (j.warning) bad.push(`${r.label}: ${j.warning}`);
    }
    setBusy("");
    setMsg(
      bad.length
        ? { tone: "error", text: bad.join(" ") }
        : { tone: "success", text: "✓ Credits created." },
    );
    await load();
  }

  /** Attach the statement PDF to a statement's credits that have none. */
  async function attachPdf(r: Review) {
    setMsg(null);
    setBusy(`Attaching the statement PDF for ${r.label}…`);
    const res = await fetch("/api/sunset-statement-bills/credits", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expId: r.expId }),
    });
    const j = await res.json().catch(() => ({}));
    setBusy("");
    setMsg(
      !res.ok || j.error || j.previewed
        ? {
            tone: "error",
            text: `${r.label}: ${j.error ?? (j.previewed ? "JobTread writes are off" : "attach failed")}`,
          }
        : {
            tone: "success",
            text: `✓ Statement PDF attached to ${j.attached} credit${j.attached === 1 ? "" : "s"}.`,
          },
    );
    await load();
  }

  /** Approve each draft credit, then apply each open one (the credit adjustment). */
  async function finish(credits: Made[]) {
    setMsg(null);
    const bad: string[] = [];
    for (let i = 0; i < credits.length; i++) {
      const c = credits[i];
      setBusy(`Credit ${i + 1} of ${credits.length}…`);
      if (!c.qboId) {
        // Not billable before it goes to QuickBooks (it refuses a billable discount line).
        const nb = await fetch("/api/sunset-statement-bills/credits", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: c.docId }),
        });
        const nj = await nb.json().catch(() => ({}));
        if (!nb.ok || nj.error || nj.previewed) {
          bad.push(
            `${c.jobName}: ${nj.error ?? (nj.previewed ? "JobTread writes are off" : "could not mark it not billable")}`,
          );
          continue;
        }
      }
      if (c.status === "draft") {
        const a = await fetch("/api/bill-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: c.docId, status: "pending" }),
        });
        const aj = await a.json().catch(() => ({}));
        if (!a.ok || aj.error || aj.previewed) {
          bad.push(
            `${c.jobName}: ${aj.error ?? (aj.previewed ? "JobTread writes are off" : "approve failed")}`,
          );
          continue;
        }
      }
      if (c.balance < 0) {
        const p = await fetch("/api/sunset-statement-bills/credit-adjustment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docId: c.docId }),
        });
        const pj = await p.json().catch(() => ({}));
        if (!p.ok || pj.error || pj.previewed) {
          bad.push(
            `${c.jobName}: ${pj.error ?? (pj.previewed ? "JobTread writes are off" : "credit adjustment failed")}`,
          );
        } else if (pj.balanceAfter !== 0)
          bad.push(
            `${c.jobName}: applied, but the credit still shows ${moneyN(pj.balanceAfter ?? 0)} open`,
          );
      }
    }
    setBusy("");
    setMsg(
      bad.length
        ? { tone: "error", text: bad.join(" ") }
        : {
            tone: "success",
            text: `✓ ${credits.length} credit${credits.length === 1 ? "" : "s"} approved and applied.`,
          },
    );
    await load();
  }

  const todo = reviews.filter(ready);
  const open = reviews.flatMap((r) => r.made).filter((c) => c.status === "draft" || c.balance < 0);

  return (
    <div className="mt-4 border-t border-line-soft pt-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">Statement credits</div>
          <div className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            Each statement&apos;s discount, split across its jobs by their share of the invoices, as
            one vendor credit per job coded 88 60 00. Check each split before creating.
          </div>
        </div>
        {state !== "ready" && (
          <Button
            size="sm"
            variant="secondary"
            disabled={state === "loading" || !month}
            onClick={load}
          >
            {state === "loading" ? "Reading…" : "Review credits"}
          </Button>
        )}
      </div>

      {msg && (
        <Banner tone={msg.tone} className="mt-3 !py-2 text-xs">
          {msg.text}
        </Banner>
      )}
      {busy && (
        <div className="mt-2 flex items-center gap-1.5 text-xs text-neutral-500">
          <Spinner /> {busy}
        </div>
      )}

      {state === "ready" && (
        <div className="mt-3 space-y-3 text-xs">
          {reviews.map((r) => {
            const sum = r2(amounts(r).reduce((t, a) => t + a, 0));
            const balanced = creditsBalance(amounts(r), r.total);
            return (
              <div key={r.expId} className="rounded-control border border-line px-2.5 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold">{r.label}</span>
                  <MetaLine
                    items={[
                      `Discount ${moneyN(-r.discount)}`,
                      ...(r.carried ? [`Carried from prior statement ${moneyN(r.carried)}`] : []),
                      `Credit ${moneyN(r.total)}`,
                      ...(r.made.length
                        ? [
                            `${r.made.filter((c) => c.qboId).length} of ${r.made.length} in QuickBooks`,
                          ]
                        : []),
                    ]}
                  />
                </div>
                {!r.green ? (
                  <div className="mt-1 text-warn">
                    This statement does not reconcile yet. Get it green first.
                  </div>
                ) : r.made.length ? (
                  <>
                    {r.made.some((c) => !c.hasFile) && (
                      <div className="mt-1 flex justify-end">
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={!!busy}
                          onClick={() => attachPdf(r)}
                        >
                          Attach statement PDF
                        </Button>
                      </div>
                    )}
                    <ul className="mt-1 space-y-0.5 tabular-nums">
                      {r.made.map((c) => (
                        <li key={c.docId} className="flex justify-between gap-3">
                          <JtLink
                            href={jobDocUrl(c.jobId, c.docId)}
                            className="underline decoration-neutral-300 underline-offset-2 hover:text-accent"
                          >
                            {c.jobName} ↗
                          </JtLink>
                          <span className="flex items-center gap-2">
                            <span>{moneyN(c.cost)}</span>
                            <CreditMarks c={c} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : r.total === 0 ? (
                  <div className="mt-1 text-neutral-500">No credit on this statement.</div>
                ) : (
                  <>
                    <ul className="mt-1 divide-y divide-line-soft">
                      {r.rows.map((x) => (
                        <li
                          key={x.jobId}
                          className="flex items-center justify-between gap-3 py-1 tabular-nums"
                        >
                          <span className="min-w-0">
                            <span className="font-medium">{x.jobName}</span>
                            <span className="text-neutral-500">
                              {" "}
                              · invoices {moneyN(x.invoiceTotal)}
                              {x.carried ? ` · includes carried ${moneyN(x.carried)}` : ""}
                            </span>
                          </span>
                          <QuietInput
                            aria-label={`Credit for ${x.jobName}`}
                            inputMode="decimal"
                            className="w-24 text-right"
                            value={x.edit}
                            onChange={(e) => setEdit(r.expId, x.jobId, e.target.value)}
                          />
                        </li>
                      ))}
                    </ul>
                    <div
                      className={`mt-1 text-right ${balanced ? "text-neutral-500" : "text-danger"}`}
                    >
                      {balanced
                        ? `Adds up to ${moneyN(r.total)}`
                        : `Adds up to ${moneyN(sum)}, needs ${moneyN(r.total)}`}
                    </div>
                  </>
                )}
              </div>
            );
          })}

          <div className="flex flex-wrap justify-end gap-2">
            {todo.length > 0 && (
              <Button size="sm" disabled={!!busy} onClick={() => create(todo)}>
                Create credits for {todo.length} statement{todo.length === 1 ? "" : "s"}
              </Button>
            )}
            {open.length > 0 && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!busy}
                  onClick={() => finish(open.slice(0, 1))}
                >
                  Approve and apply one (to check)
                </Button>
                <Button size="sm" disabled={!!busy} onClick={() => finish(open)}>
                  Approve and apply all {open.length}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
