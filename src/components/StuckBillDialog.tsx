"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useAccess } from "@/components/AccessProvider";
import { CoiDot } from "@/components/CoiDot";
import { InvoiceAttachment } from "@/components/InvoiceViewer";
import { JobPicker } from "@/components/JobPicker";
import { LinkVendor } from "@/components/LinkVendor";
import { toast } from "@/components/Toast";
import { Banner, Button, CardSkeletonList, Chip, Dialog, EmptyState, IconButton, Input, Select, Spinner } from "@/components/ui";
import { BillPopup } from "@/app/trackingsheet/BillPopup";
import type { Selection } from "@/app/trackingsheet/DraftWorkbench";
import { money } from "@/lib/money";
import {
  closeStuck,
  dropStuck,
  getStuck,
  isStale,
  loadStuck,
  mergeStuck,
  nextAfter,
  patchNever,
  showStuck,
  subscribeStuck,
  type HeldBill,
  type NeverBill,
  type StuckLine,
} from "@/lib/stuckBills";

/**
 * THE STUCK-BILL POP-UP — fix a bill that can't reach JobTread over whatever
 * page you are on, one bill at a time, "1 of N" with Previous / Next. Opened by
 * `openStuck()` (lib/stuckBills) from Needs attention's stuck row, the Inbox →
 * Stuck list and the job board's "Not in JobTread" notice; mounted once in the
 * app layout (`StuckBillsHost`).
 *
 * A held bill (no job yet) shows its PDF, a job picker and Assign. Assign
 * pushes it to JobTread, so the pop-up hands straight on to the bill coding
 * pop-up (BillPopup) for that new bill. A never-pushed bill shows its lines to
 * check and push. After every fix the next bill shows; the last one closes it.
 * The routes behind every action keep their own preview-writes check.
 */

export function useStuckBills() {
  return useSyncExternalStore(subscribeStuck, getStuck, getStuck);
}

/** Re-read the stuck lists this person's views allow. */
export function useStuckLoader() {
  const { can } = useAccess();
  const held = can("needs-project");
  const never = can("bill-manage");
  return useCallback((fresh = false) => loadStuck({ held, never }, fresh), [held, never]);
}

type Done = (assigned?: { docId: string; jobId: string }) => void;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const stuckPeriod = (b: NeverBill) =>
  b.billingMonth && b.billingYear ? `${MONTHS[b.billingMonth - 1]} ${b.billingYear}` : "no period";
export const stuckJob = (b: NeverBill) =>
  [b.customerName, b.projectName].filter(Boolean).join(" / ") || b.projectId || "no job";

export function StuckBillsHost() {
  const s = useStuckBills();
  const reload = useStuckLoader();
  const [busy, setBusy] = useState(false);
  // A held bill just assigned: code it in the bill pop-up, then go on to `next`.
  const [coding, setCoding] = useState<{ sel: Selection; next: string | null } | null>(null);
  const open = s.open;
  const opened = !!open;

  // Each time it opens, re-read a copy more than a minute old (a page that
  // lists stuck bills has usually just read them).
  useEffect(() => {
    const now = getStuck();
    if (opened && !now.loading && Date.now() - now.loadedAt > 60_000) void reload();
  }, [opened, reload]);

  if (coding) {
    return (
      <BillPopup
        key={coding.sel.docId}
        sel={coding.sel}
        fullPageHref={`/bill/${encodeURIComponent(coding.sel.docId)}?jobId=${encodeURIComponent(coding.sel.jobId)}`}
        onClose={() => {
          const next = coding.next;
          setCoding(null);
          if (next) showStuck(next);
          else closeStuck();
        }}
      />
    );
  }
  if (!open) return null;

  const all = mergeStuck(s.held, s.never);
  const list = open.only ? all.filter((b) => open.only!.includes(b.expId)) : all;
  const ids = list.map((b) => b.expId);
  const at = Math.max(0, ids.indexOf(open.expId));
  const bill = list[at];
  const errors = [s.heldError, s.neverError].filter(Boolean);

  const done = (expId: string): Done => (assigned) => {
    const next = nextAfter(ids, expId);
    const vendor = bill?.vendor || "Vendor bill";
    setBusy(false);
    dropStuck(expId);
    if (assigned?.docId && assigned.jobId) {
      setCoding({ sel: { docId: assigned.docId, jobId: assigned.jobId, label: vendor, jobName: "" }, next });
      return;
    }
    if (next) showStuck(next);
    else closeStuck();
  };

  return (
    <Dialog label="Bill not in JobTread" size="lg" busy={busy} onClose={closeStuck}>
      <div className="mb-3 flex items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-wide text-neutral-500">
          {bill?.kind === "held" ? "No job yet" : bill ? "Never reached JobTread" : "Bills not in JobTread"}
        </p>
        {list.length > 1 && (
          <>
            <IconButton label="Previous bill" disabled={busy || at === 0} onClick={() => showStuck(ids[at - 1])}>
              ‹
            </IconButton>
            <span className="text-xs tabular-nums text-neutral-500">
              {at + 1} of {list.length}
            </span>
            <IconButton label="Next bill" disabled={busy || at >= list.length - 1} onClick={() => showStuck(ids[at + 1])}>
              ›
            </IconButton>
          </>
        )}
        <Button variant="ghost" size="xs" onClick={closeStuck} disabled={busy} className="shrink-0 !text-accent">
          Close
        </Button>
      </div>

      {errors.map((e) => (
        <Banner key={e} tone="error" className="mb-3">
          {e}
        </Banner>
      ))}
      {!bill && s.loading && <CardSkeletonList rows={1} />}
      {!bill && !s.loading && <EmptyState>Nothing stuck. Every bill reached JobTread.</EmptyState>}
      {bill?.kind === "held" && <HeldEditor key={bill.expId} bill={bill} onBusy={setBusy} onDone={done(bill.expId)} />}
      {bill?.kind === "never" && <NeverEditor key={bill.expId} bill={bill} onBusy={setBusy} onDone={done(bill.expId)} />}
    </Dialog>
  );
}

async function post(url: string, body: Record<string, unknown>): Promise<{ ok: boolean; json: Record<string, unknown>; error?: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok || json.ok === false) return { ok: false, json, error: String(json.error ?? "Request failed") };
    return { ok: true, json };
  } catch (e) {
    return { ok: false, json: {}, error: e instanceof Error ? e.message : "Network error" };
  }
}

/** Held for a job decision (often a Sunset "Sold-To" with more than one job): read the PDF, pick the job, Assign. */
function HeldEditor({ bill, onBusy, onDone }: { bill: HeldBill; onBusy: (b: boolean) => void; onDone: Done }) {
  const reload = useStuckLoader();
  const [jobId, setJobId] = useState("");
  const [busy, setBusyState] = useState<"" | "assign" | "dismiss">("");
  const [msg, setMsg] = useState("");
  const setBusy = (b: "" | "assign" | "dismiss") => {
    setBusyState(b);
    onBusy(!!b);
  };

  async function assign() {
    if (!jobId) return;
    setBusy("assign");
    setMsg("");
    const r = await post("/api/needs-project", { expId: bill.expId, jobId });
    if (!r.ok) {
      setBusy("");
      if (isStale(r.error)) return onDone();
      setMsg(r.error ?? "Assign failed");
      // The job is written to the sheet before the push, so a bill that was
      // assigned leaves the queue even when the push reply was lost.
      void reload();
      return;
    }
    const note = [
      r.json.learned && `Future Sunset invoices sold to "${r.json.learned}" now file to this job on their own.`,
      r.json.tagged && `Email tagged "${r.json.tagged}".`,
    ]
      .filter(Boolean)
      .join(" ");
    toast("Assigned and sent to JobTread", note ? { description: note } : {});
    onDone({ docId: String(r.json.docId ?? ""), jobId });
  }

  // Already imported another way, a duplicate, or not a bill. The sheet row and
  // Drive PDF stay; it just stops showing.
  async function dismiss() {
    if (
      !window.confirm(
        "Remove this from the queue?\n\nUse this when the bill was already imported/entered another way, is a duplicate, or isn't a bill. The sheet row and its PDF are kept — it just stops showing here.",
      )
    )
      return;
    setBusy("dismiss");
    setMsg("");
    const r = await post("/api/needs-project", { expId: bill.expId, dismiss: true });
    setBusy("");
    if (r.ok || isStale(r.error)) return onDone();
    setMsg(r.error ?? "Dismiss failed");
  }

  return (
    <div className={busy ? "opacity-80" : ""}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">
            {bill.vendor || "Vendor bill"}
            <CoiDot vendor={bill.vendor} />
          </div>
          <div className="mt-0.5 font-mono text-xs text-neutral-500">
            {bill.date ? bill.date + " · " : ""}Inv# {bill.expId}
          </div>
        </div>
        <div className="font-mono text-sm font-semibold">{money(bill.amount)}</div>
      </div>

      {bill.driveUrl && (
        <div className="mt-3">
          <InvoiceAttachment
            file={{
              id: bill.expId,
              name: "PDF in Drive",
              url: bill.driveUrl,
              imageUrl: `/api/needs-project/thumb?expId=${encodeURIComponent(bill.expId)}`,
              singlePage: true,
            }}
          />
        </div>
      )}

      <div className="mt-3 flex items-center gap-2">
        <JobPicker value={jobId} onChange={setJobId} includeAll={false} />
        <Button className="shrink-0" onClick={assign} disabled={!jobId || !!busy}>
          {busy === "assign" ? "Assigning…" : "Assign"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          onClick={dismiss}
          disabled={!!busy}
          title="Already imported / duplicate / not a bill — remove from this queue"
        >
          Dismiss
        </Button>
      </div>
      {busy === "assign" && (
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
          Sending to JobTread and re-filing the PDF in Drive. This can take up to a minute. The bill opens for coding next.
        </p>
      )}
      {msg && (
        <Banner tone="neutral" className="mt-2 !px-3 !py-2 !text-xs">
          {msg}
        </Banner>
      )}
    </div>
  );
}

/**
 * Captured with a job but never pushed. The lines are editable, not just the
 * total, because the push builds JobTread's lines from them — and amounts here
 * are often wrong outright (a $4.00 charge read as $5,850.00). An untouched
 * bill pushes exactly as it is.
 */
function NeverEditor({ bill, onBusy, onDone }: { bill: NeverBill; onBusy: (b: boolean) => void; onDone: Done }) {
  const [lines, setLines] = useState<StuckLine[]>(() => bill.lines.map((l) => ({ ...l })));
  const [jobId, setJobId] = useState("");
  const [date, setDate] = useState(bill.date);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusyState] = useState(false);
  const [msg, setMsg] = useState("");
  // The push turns any code outside the job's budget into the placeholder, so
  // the picker offers the budget: what you choose here is what lands.
  const [codes, setCodes] = useState<Record<string, string>>({});
  const codeList = Object.keys(codes).sort();
  const lineTotal = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);

  useEffect(() => {
    if (!bill.jtJobId) return;
    let alive = true;
    fetch(`/api/job-budget?jobIds=${encodeURIComponent(bill.jtJobId)}`)
      .then((r) => r.json())
      .then((j) => alive && j.budgets?.[bill.jtJobId] && setCodes(j.budgets[bill.jtJobId]))
      .catch(() => {
        /* the code field falls back to free text */
      });
    return () => {
      alive = false;
    };
  }, [bill.jtJobId]);

  const edit = (next: StuckLine[]) => {
    setLines(next);
    setDirty(true);
  };
  const setLine = (i: number, patch: Partial<StuckLine>) => edit(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function send(body: Record<string, unknown>, failLabel: string) {
    setBusyState(true);
    onBusy(true);
    setMsg("");
    const r = await post("/api/uncaptured", { expId: bill.expId, ...body });
    setBusyState(false);
    onBusy(false);
    if (r.ok || isStale(r.error)) return onDone();
    setMsg(r.error ?? failLabel);
  }

  function push() {
    const body: Record<string, unknown> = {};
    if (dirty) {
      body.lines = lines.map((l) => ({ csi: l.csi, description: l.description, amount: Number(l.amount) || 0 }));
      if (jobId) body.jobId = jobId;
      if (date && date !== bill.date) body.dateReceived = date;
    }
    void send(body, "Push failed");
  }

  function dismiss() {
    if (
      !window.confirm(
        `Dismiss ${bill.vendor}?\n\nUse this when the charge already reached JobTread another way (hand-entered, re-imported). The sheet row and its PDF are kept — it just stops showing here.`,
      )
    )
      return;
    void send({ dismiss: true }, "Dismiss failed");
  }

  function remove() {
    if (
      !window.confirm(
        `Delete ${bill.vendor} ${money(bill.amount)}?\n\nThis removes the sheet row, its line items, moves the PDF to the Drive bin, and takes the "_JT Invoice" tag off the email so it isn't captured again. Use it for a payment receipt, a duplicate, or a junk extraction — not for a real unbilled cost.`,
      )
    )
      return;
    void send({ delete: true, confirm: true }, "Delete failed");
  }

  const label = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-neutral-500";

  return (
    <div>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">
              {bill.vendor}
              <CoiDot vendor={bill.vendor} />
            </span>
            {bill.paymentReceipt && (
              <Chip tone="danger" title="Line items read “Payment of $…” — this looks like a receipt, not a bill">
                receipt?
              </Chip>
            )}
            {bill.status !== "Needs Review" && <Chip tone="warning">{bill.status}</Chip>}
          </div>
          <div className="mt-0.5 truncate text-xs text-neutral-500">
            {stuckJob(bill)} · {bill.date || "no date"} · bills {stuckPeriod(bill)}
          </div>
        </div>
        <div className="shrink-0 font-mono text-sm font-semibold tabular-nums">{money(bill.amount)}</div>
      </div>

      {bill.driveUrl && (
        <a
          href={bill.driveUrl}
          target="_blank"
          rel="noreferrer"
          className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline dark:text-accent-soft"
        >
          View PDF ↗
        </a>
      )}

      {bill.vendorUnmatched && (
        <div className="mb-3">
          <span className={label}>Vendor — not in JobTread under this name</span>
          <LinkVendor
            expId={bill.expId}
            endpoint="/api/uncaptured"
            suggestedName={bill.vendor}
            onLinked={(l) => patchNever(l.moved, { vendor: l.vendor, vendorId: l.vendorId, vendorUnmatched: false })}
          />
        </div>
      )}

      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <div>
          <span className={label}>Job</span>
          <JobPicker
            value={jobId}
            onChange={(id) => {
              setJobId(id);
              setDirty(true);
            }}
            includeAll={false}
            placeholder={stuckJob(bill)}
          />
        </div>
        <div>
          <span className={label}>Received</span>
          <Input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setDirty(true);
            }}
          />
        </div>
      </div>

      <span className={label}>Lines</span>
      <div className="space-y-1.5">
        {lines.map((ln, i) => (
          <div key={i} className="flex items-center gap-1.5">
            {codeList.length > 0 ? (
              <Select value={ln.csi} onChange={(e) => setLine(i, { csi: e.target.value })} className="!py-1.5 text-xs">
                {!codes[ln.csi] && <option value={ln.csi}>{ln.csi || "— code —"}</option>}
                {codeList.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            ) : (
              <Input value={ln.csi} placeholder="cost code" onChange={(e) => setLine(i, { csi: e.target.value })} className="!py-1.5 text-xs" />
            )}
            <Input
              type="number"
              step="0.01"
              value={String(ln.amount)}
              onChange={(e) => setLine(i, { amount: Number(e.target.value) })}
              className="!w-28 shrink-0 !py-1.5 text-right font-mono text-xs"
            />
            <IconButton tone="danger" label="Remove line" onClick={() => edit(lines.filter((_, j) => j !== i))}>
              ✕
            </IconButton>
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between">
        <Button variant="ghost" size="xs" onClick={() => edit([...lines, { csi: codeList[0] ?? "", description: "", amount: 0 }])}>
          + Add line
        </Button>
        <span className="font-mono text-sm font-semibold tabular-nums">{money(lineTotal)}</span>
      </div>

      {dirty && (
        <p className="mt-2 text-xs text-neutral-500">
          The billing period is recalculated from the received date on push (bills arriving on or before the 10th bill
          to the previous month), and the PDF re-files itself to match.
        </p>
      )}

      {msg && (
        <Banner tone="error" className="mt-2 !px-3 !py-2 !text-xs">
          {msg}
        </Banner>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={push} disabled={busy || lines.length === 0}>
          {busy ? (
            <>
              <Spinner className="mr-1.5" />
              Working…
            </>
          ) : dirty ? (
            "Fix & Push"
          ) : (
            "Push as-is"
          )}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={dismiss}
          disabled={busy}
          title="Already in JobTread another way — keep the row and PDF, just stop showing it"
        >
          Dismiss
        </Button>
        <Button variant="danger" size="sm" className="ml-auto" onClick={remove} disabled={busy}>
          Delete
        </Button>
      </div>
    </div>
  );
}
