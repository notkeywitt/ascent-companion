"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Banner, Button, CardSkeletonList, Chip, EmptyState, ListCard, ListRow, MetaLine, PageHeader, SectionHeading } from "@/components/ui";
import { StuckVendorBanner } from "@/components/StuckVendors";
import { stuckJob, stuckPeriod, useStuckBills, useStuckLoader } from "@/components/StuckBillDialog";
import { money } from "@/lib/money";
import { mergeStuck, openStuck } from "@/lib/stuckBills";
import { CoiDot } from "@/components/CoiDot";

// Every bill that has not reached JobTread, one row each: the ones held for a
// job decision (e.g. a Sunset "Sold-To" naming a customer with more than one
// job) and the ones captured but never pushed. A row opens the stuck-bill
// pop-up (components/StuckBillDialog), where it is assigned, checked and
// pushed, dismissed or deleted, then the next one shows.
export function NotInJobTread({ embedded = false, switcher }: { embedded?: boolean; switcher?: React.ReactNode } = {}) {
  const stuck = useStuckBills();
  const reload = useStuckLoader();
  // Cross-tab "bills waiting" flag — fetched independently in the background so
  // a slow/failed JobTread count never blocks or errors the queue above.
  const [draftBillCount, setDraftBillCount] = useState<number | null>(null);

  useEffect(() => {
    void reload();
  }, [reload]);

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

  const bills = mergeStuck(stuck.held, stuck.never);
  const loading = stuck.loading;
  const firstLoad = loading && !stuck.held && !stuck.never;
  const errors = [stuck.heldError, stuck.neverError].filter(Boolean);

  return (
    <Wrap embedded={embedded}>
      <PageHeader
        title="Not in JobTread"
        titleSlot={embedded ? (switcher ?? <span className="sr-only">Stuck</span>) : undefined}
        description={embedded ? undefined : "Every bill that has not reached JobTread: no job yet, a vendor JobTread does not have, or a capture that was never pushed."}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void reload(true)} disabled={loading}>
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

      <SectionHeading className="mb-2">Bills not in JobTread</SectionHeading>

      {firstLoad && <CardSkeletonList rows={3} />}
      {errors.map((e) => (
        <Banner key={e} tone="error" className="mb-3">
          <span className="block font-semibold">Couldn’t check every stuck bill</span>
          <span className="mt-0.5 block text-xs">{e}</span>
          <span className="mt-1 block text-xs opacity-80">Until this works, an empty list here is unknown, not clear.</span>
        </Banner>
      ))}
      {!firstLoad && errors.length === 0 && bills.length === 0 && (
        <EmptyState>Nothing waiting. Every captured bill reached JobTread.</EmptyState>
      )}

      {bills.length > 0 && (
        <ListCard>
          {bills.map((b) => (
            <ListRow
              key={b.expId}
              onClick={() => openStuck(b.expId)}
              label={
                <>
                  {b.vendor || "Vendor bill"}
                  <CoiDot vendor={b.vendor} />
                </>
              }
              desc={
                b.kind === "held"
                  ? ["No job yet", b.date, `Inv# ${b.expId}`].filter(Boolean).join(" · ")
                  : `${stuckJob(b)} · ${b.date || "no date"} · bills ${stuckPeriod(b)}`
              }
              badge={
                <>
                  {b.kind === "never" && b.paymentReceipt && <Chip tone="danger">receipt?</Chip>}
                  {b.kind === "never" && b.vendorUnmatched && <Chip tone="warning">vendor not linked</Chip>}
                  <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">{money(b.amount)}</span>
                </>
              }
            />
          ))}
        </ListCard>
      )}
      {/* Proof the never-pushed sweep ran, so "nothing found" differs from "nothing ran". */}
      {stuck.scan && (
        <MetaLine
          className="mt-2"
          items={[
            `${stuck.scan.scanned.toLocaleString("en-US")} checked${stuck.scan.since ? ` since ${stuck.scan.since}` : ""}`,
            stuck.scan.at,
          ]}
        />
      )}

      {/* 2. VENDOR NOT IN JOBTREAD — the stuck-vendor list, with its own
          actions. Self-gating on the "email" view, which its API rides. */}
      <div className="mt-8">
        <StuckVendorBanner />
      </div>

    </Wrap>
  );
}

/** A page of its own, or a section of the Incoming Bills inbox (/email). */
function Wrap({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? <div>{children}</div> : <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6">{children}</main>;
}
