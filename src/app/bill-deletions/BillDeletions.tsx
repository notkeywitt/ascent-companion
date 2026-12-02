"use client";

import { useCallback, useEffect, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { Dialog } from "@/components/Dialog";
import { toast } from "@/components/Toast";
import {
  Banner,
  Button,
  EmptyState,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  SectionHeading,
  tableCls,
} from "@/components/ui";
import { dateLabel, deletionLabel, personLabel, type BillDeletion } from "@/lib/billDeletionRules";
import { billsHref } from "@/lib/hubUrl";
import { money } from "@/lib/money";

/**
 * BILL DELETIONS — the Bills page's Deletions tab (owner, 2026-12-01).
 *
 * Top: the bills office and lead marked for deletion, oldest first. An admin
 * deletes each one here; anyone who can mark can take a mark off. Below: the
 * history — every bill deleted, with the full copy the app kept of it, and the
 * marks taken off. Rules: src/lib/billDeletionRules.ts.
 */
export function BillDeletions() {
  const admin = useAccess().role === "admin";
  const [marked, setMarked] = useState<BillDeletion[]>([]);
  const [history, setHistory] = useState<BillDeletion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowError, setRowError] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<BillDeletion | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch("/api/bill-deletions");
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(j.error ?? `Could not read the list (${r.status}).`);
      setMarked(j.marked ?? []);
      setHistory(j.history ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the list.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (d: BillDeletion, kind: "delete" | "unmark") => {
    if (kind === "delete") {
      const ok = window.confirm(
        `Delete ${deletionLabel(d)} (${money(d.amount)})?\n\nIt is removed from JobTread and nothing goes to QuickBooks. The app keeps a full copy here.`,
      );
      if (!ok) return;
    }
    setBusyId(d.id);
    setRowError((m) => ({ ...m, [d.id]: "" }));
    try {
      const r =
        kind === "delete"
          ? await fetch("/api/delete-bill", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ docId: d.docId, reason: d.reason }),
            })
          : await fetch("/api/bill-deletions", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: d.id, action: "cancel" }),
            });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
      if (j.previewed) throw new Error("Writes are off on this deploy. Nothing changed.");
      toast(kind === "delete" ? "Bill deleted" : "Mark taken off");
      await load();
    } catch (e) {
      setRowError((m) => ({ ...m, [d.id]: e instanceof Error ? e.message : "That did not work." }));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <Loading />;

  return (
    <div className="space-y-6">
      <h2 className="sr-only">Bill deletions</h2>
      {error && <Banner tone="error">{error}</Banner>}

      <section>
        <SectionHeading className="mb-2">Marked for deletion ({marked.length})</SectionHeading>
        {marked.length === 0 ? (
          <EmptyState>No bills are waiting to be deleted.</EmptyState>
        ) : (
          <ListCard className="divide-y divide-line-soft">
            {marked.map((d) => (
              <div key={d.id} className="px-3 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <a href={billsHref(d.docId, d.jobId)} className="block truncate text-sm font-semibold tracking-tight hover:underline">
                      {deletionLabel(d)}
                    </a>
                    <MetaLine
                      className="mt-0.5"
                      items={[
                        money(d.amount),
                        d.externalId ? `Invoice ${d.externalId}` : "",
                        dateLabel(d.issueDate),
                      ].filter(Boolean)}
                    />
                    <p className="mt-1 text-xs">
                      <span className="font-semibold">{personLabel(d.markedBy)}</span>
                      <span className="text-neutral-500"> · {dateLabel(d.markedAt)}</span>
                      {d.reason ? <span>: {d.reason}</span> : null}
                    </p>
                    {(rowError[d.id] || d.lastError) && (
                      <p className="mt-1 text-xs text-danger">{rowError[d.id] || `Last try failed: ${d.lastError}`}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col gap-1.5">
                    {admin && (
                      <Button size="xs" variant="danger" disabled={busyId !== null} onClick={() => void act(d, "delete")}>
                        {busyId === d.id ? "Working…" : "Delete"}
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" disabled={busyId !== null} onClick={() => void act(d, "unmark")}>
                      Keep it
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </ListCard>
        )}
        {!admin && marked.length > 0 && (
          <p className="mt-2 text-xs text-neutral-500">Only an admin can delete a bill. Keep it takes the mark off.</p>
        )}
      </section>

      <section>
        <SectionHeading className="mb-2">History</SectionHeading>
        {history.length === 0 ? (
          <EmptyState>No bill has been deleted in the app yet.</EmptyState>
        ) : (
          <ListCard className="divide-y divide-line-soft">
            {history.map((d) => (
              <ListRow
                key={d.id}
                onClick={() => setOpen(d)}
                label={deletionLabel(d)}
                desc={[
                  d.status === "deleted"
                    ? `Deleted by ${personLabel(d.deletedBy)}, ${dateLabel(d.deletedAt)}`
                    : `Kept: mark taken off by ${personLabel(d.cancelledBy)}, ${dateLabel(d.cancelledAt)}`,
                  money(d.amount),
                  d.reason,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
          </ListCard>
        )}
      </section>

      {open && <DeletedBill d={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One history row: the bill as it stood when it was deleted. */
function DeletedBill({ d, onClose }: { d: BillDeletion; onClose: () => void }) {
  const s = d.snapshot;
  return (
    <Dialog onClose={onClose} title={deletionLabel(d)} size="lg">
      <div className="space-y-3 text-sm">
        <MetaLine
          items={[
            money(d.amount),
            d.externalId ? `Invoice ${d.externalId}` : "",
            dateLabel(d.issueDate),
            s?.customerName ?? "",
          ].filter(Boolean)}
        />
        <p className="text-xs">
          Marked by <span className="font-semibold">{personLabel(d.markedBy)}</span> on {dateLabel(d.markedAt)}
          {d.reason ? `: ${d.reason}` : ""}.{" "}
          {d.status === "deleted" ? (
            <>
              Deleted by <span className="font-semibold">{personLabel(d.deletedBy)}</span> on {dateLabel(d.deletedAt)}.
            </>
          ) : (
            <>
              Mark taken off by <span className="font-semibold">{personLabel(d.cancelledBy)}</span> on{" "}
              {dateLabel(d.cancelledAt)}. The bill was kept.
            </>
          )}
        </p>
        {d.pdfUrl && (
          <a href={d.pdfUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-accent hover:underline">
            Open the PDF (quarantine folder) ↗
          </a>
        )}
        {s ? (
          <div className="overflow-x-auto">
            <table className={tableCls.root}>
              <thead>
                <tr>
                  <th className={tableCls.th}>Line</th>
                  <th className={tableCls.th}>Cost code</th>
                  <th className={tableCls.thNum}>Qty</th>
                  <th className={tableCls.thNum}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {s.lines.map((l, i) => (
                  <tr key={i} className={tableCls.tr}>
                    <td className={tableCls.td}>
                      {l.name}
                      {l.description ? <div className="text-xs text-neutral-500">{l.description}</div> : null}
                    </td>
                    <td className={tableCls.td}>{l.costCode}</td>
                    <td className={tableCls.tdNum}>{l.quantity}</td>
                    <td className={tableCls.tdNum}>{money(l.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {s.files.length > 0 && <p className="mt-2 text-xs text-neutral-500">Attached in JobTread: {s.files.join(", ")}</p>}
          </div>
        ) : (
          d.status === "deleted" && <p className="text-xs text-neutral-500">No copy of the lines was kept for this bill.</p>
        )}
      </div>
    </Dialog>
  );
}
