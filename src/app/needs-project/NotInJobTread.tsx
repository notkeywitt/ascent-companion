"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { InvoiceAttachment } from "@/components/InvoiceViewer";
import { JobPicker } from "@/components/JobPicker";
import { Banner, Button, CardSkeletonList, EmptyState, PageHeader, SectionHeading } from "@/components/ui";
import { useAccess } from "@/components/AccessProvider";
import { StuckVendorBanner } from "@/components/StuckVendors";
import { UncapturedBills } from "@/components/UncapturedBills";
import { money } from "@/lib/money";
import { CoiDot } from "@/components/CoiDot";

interface NeedsItem {
  expId: string;
  vendor: string;
  amount: number;
  date: string;
  driveUrl: string;
}

// The queue only lists rows with no JT Doc ID, but the page fetches once on mount
// — a sync can link a bill to JobTread while you're looking at the stale list.
// Both backend guards say "already in JobTread"; that means the bill is now
// handled, so the row is simply out of date and should drop off rather than
// showing the user an error they can't act on.
const isStale = (err?: string) => /already in JobTread/i.test(err ?? "");

// Bills ingestion held because it couldn't determine the job (e.g. a Sunset
// "Sold-To" that names a customer with more than one job, and no PO# to
// disambiguate). Pick the job from the PDF and assign — it pushes to JobTread
// and re-files in Drive.
export function NotInJobTread({ embedded = false, switcher }: { embedded?: boolean; switcher?: React.ReactNode } = {}) {
  const canUncaptured = useAccess().can("bill-manage");
  const [items, setItems] = useState<NeedsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, string>>({});
  // Which action is running on a row: "assign", "dismiss", or "" for none.
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  // What the last assign taught ingestion (Sunset only): the Sold-To name it
  // learned and the Gmail label it added. The row itself leaves the queue.
  const [learnedNote, setLearnedNote] = useState("");
  // Cross-tab "bills waiting" flag — fetched independently in the background so
  // a slow/failed JobTread count never blocks or errors the queue above.
  const [draftBillCount, setDraftBillCount] = useState<number | null>(null);

  // `quiet` re-reads the queue without the skeleton flash — used after an assign
  // whose answer never came back, because the push may still have landed.
  async function load(quiet = false) {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/needs-project");
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        if (!quiet) setError(json.error ?? "Request failed");
      } else setItems(json.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    let alive = true;
    fetch("/api/vendor-bill-count")
      .then((r) => r.json())
      .then((j) => {
        if (alive) setDraftBillCount(typeof j.count === "number" ? j.count : null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const drop = (expId: string) => setItems((prev) => prev.filter((it) => it.expId !== expId));

  async function assign(expId: string) {
    const jobId = picked[expId];
    if (!jobId) return;
    setBusy((b) => ({ ...b, [expId]: "assign" }));
    setMsg((m) => ({ ...m, [expId]: "" }));
    try {
      const res = await fetch("/api/needs-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expId, jobId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (isStale(json.error)) {
          drop(expId);
          return;
        }
        setMsg((m) => ({ ...m, [expId]: json.error ?? "Assign failed" }));
        // The job is written to the sheet before the push, so a bill that was
        // assigned leaves the queue even when the push reply was lost.
        load(true);
      } else {
        // Pushed to JobTread on the chosen job — drop it from the queue.
        drop(expId);
        setLearnedNote(
          [
            json.learned &&
              `Future Sunset invoices sold to "${json.learned}" now file to this job on their own.`,
            json.tagged && `Email tagged "${json.tagged}".`,
          ]
            .filter(Boolean)
            .join(" "),
        );
      }
    } catch (e) {
      setMsg((m) => ({ ...m, [expId]: e instanceof Error ? e.message : "Network error" }));
    } finally {
      setBusy((b) => ({ ...b, [expId]: "" }));
    }
  }

  // Clear a row that's already been handled another way (re-imported / entered in
  // JobTread by hand), is a duplicate, or isn't a bill. Non-destructive: the sheet
  // row + Drive PDF stay; it just stops showing here.
  async function dismiss(expId: string) {
    if (
      !window.confirm(
        "Remove this from the queue?\n\nUse this when the bill was already imported/entered another way, is a duplicate, or isn't a bill. The sheet row and its PDF are kept — it just stops showing here.",
      )
    )
      return;
    setBusy((b) => ({ ...b, [expId]: "dismiss" }));
    setMsg((m) => ({ ...m, [expId]: "" }));
    try {
      const res = await fetch("/api/needs-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expId, dismiss: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        if (isStale(json.error)) {
          drop(expId);
          return;
        }
        setMsg((m) => ({ ...m, [expId]: json.error ?? "Dismiss failed" }));
      } else {
        drop(expId);
      }
    } catch (e) {
      setMsg((m) => ({ ...m, [expId]: e instanceof Error ? e.message : "Network error" }));
    } finally {
      setBusy((b) => ({ ...b, [expId]: "" }));
    }
  }

  return (
    <Wrap embedded={embedded}>
      <PageHeader
        title="Not in JobTread"
        titleSlot={embedded ? (switcher ?? <span className="sr-only">Stuck</span>) : undefined}
        description={embedded ? undefined : "Every bill that has not reached JobTread: no job yet, a vendor JobTread does not have, or a capture that was never pushed."}
        actions={
          <Button variant="secondary" size="sm" onClick={() => load()} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      {!!draftBillCount && (
        <Link
          href="/trackingsheet"
          className="mb-4 flex items-center justify-between gap-3 rounded-control bg-accent/10 px-4 py-2.5 text-sm text-accent transition hover:bg-accent/15 dark:text-accent-soft"
        >
          <span>
            <b className="font-semibold">{draftBillCount}</b> vendor bill
            {draftBillCount === 1 ? "" : "s"} waiting to be coded across all jobs
          </span>
          <span className="shrink-0 font-semibold">Tracking Sheets →</span>
        </Link>
      )}

      {/* 1. NO JOB YET — ingested bills whose job could not be worked out.
          Check the PDF, pick the job, and Assign: it pushes to JobTread and
          re-files in Drive. */}
      <SectionHeading className="mb-2">No job yet</SectionHeading>

      {learnedNote && (
        <Banner tone="success" className="mb-4">
          {learnedNote}
        </Banner>
      )}
      {loading && <CardSkeletonList rows={3} />}
      {error && <Banner tone="error">{error}</Banner>}
      {!loading && !error && items.length === 0 && (
        <EmptyState>Nothing waiting — every ingested bill has a job.</EmptyState>
      )}

      <ul className="space-y-3">
        {items.map((it) => (
          <li
            key={it.expId}
            className={`rounded-card border border-line bg-white p-4 transition-opacity dark:bg-ink-raised ${
              busy[it.expId] ? "opacity-60" : ""
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold">{it.vendor || "Vendor bill"}<CoiDot vendor={it.vendor} /></div>
                <div className="mt-0.5 font-mono text-xs text-neutral-500">
                  {it.date ? it.date + " · " : ""}Inv# {it.expId}
                </div>
              </div>
              <div className="font-mono text-sm font-semibold">{money(it.amount)}</div>
            </div>

            {it.driveUrl && (
              <div className="mt-3">
                <InvoiceAttachment
                  file={{
                    id: it.expId,
                    name: "PDF in Drive",
                    url: it.driveUrl,
                    imageUrl: `/api/needs-project/thumb?expId=${encodeURIComponent(it.expId)}`,
                    singlePage: true,
                  }}
                />
              </div>
            )}

            <div className="mt-3 flex items-center gap-2">
              <JobPicker
                value={picked[it.expId] ?? ""}
                onChange={(id) => setPicked((p) => ({ ...p, [it.expId]: id }))}
              />
              <Button
                className="shrink-0"
                onClick={() => assign(it.expId)}
                disabled={!picked[it.expId] || !!busy[it.expId]}
              >
                {busy[it.expId] === "assign" ? "Assigning…" : "Assign"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 !py-2"
                onClick={() => dismiss(it.expId)}
                disabled={!!busy[it.expId]}
                title="Already imported / duplicate / not a bill — remove from this queue"
              >
                Dismiss
              </Button>
            </div>
            {busy[it.expId] === "assign" && !msg[it.expId] && (
              <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
                Pushing to JobTread and re-filing the PDF in Drive. This can take up to a minute.
              </p>
            )}
            {msg[it.expId] && (
              <Banner tone="neutral" className="mt-2 !px-3 !py-2 !text-xs">
                {msg[it.expId]}
              </Banner>
            )}
          </li>
        ))}
      </ul>

      {/* 2. VENDOR NOT IN JOBTREAD — the stuck-vendor list, with its own
          actions. Self-gating on the "email" view, which its API rides. */}
      <div className="mt-8">
        <StuckVendorBanner />
      </div>

      {/* 3. NEVER PUSHED — captured on the sheet, never reached JobTread. Its
          API (/api/uncaptured) rides the "bill-manage" gate, so the section does. */}
      {canUncaptured && (
        <div className="mt-8">
          <UncapturedBills />
        </div>
      )}
    </Wrap>
  );
}

/** A page of its own, or a section of the Incoming Bills inbox (/email). */
function Wrap({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? <div>{children}</div> : <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">{children}</main>;
}
