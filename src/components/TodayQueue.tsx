"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Chip, CountBadge, ListCard, ListRow, MetaLine, SectionHeading } from "@/components/ui";
import { cached } from "@/lib/homeFacts";
import type { AttentionRow } from "@/lib/homeAttention";
import { countNewRequisitions } from "@/lib/requisitionsSeen";

/**
 * NEEDS ATTENTION — what needs this person, one row per kind of work, each
 * with its count, money first (lib/homeAttention). Every row opens the page
 * where that work is done; the items are there, not here.
 *
 * THE SOURCE is `loadAttention` below: one request to /api/attention, which
 * counts every queue and every kind of warning on the server and gates each by
 * its own view. Cached per tab for a few minutes, because Home is opened many
 * times a day and some counts are slow.
 *
 * Readers: the lead and field Home (`TodayQueue`, "Needs you"), the office
 * Home's "Needs attention" sheet, the Office dashboard's card and the Bills hub
 * (`AttentionList`).
 */

const MIN = 60_000;

/** The ONE source of "needs attention" rows. */
export function loadAttention(): Promise<AttentionRow[]> {
  return cached("attention", 3 * MIN, async () => {
    const r = await fetch("/api/attention", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    return ((await r.json()).rows ?? []) as AttentionRow[];
  });
}

/** The rows, and whether the read has settled. A failed read is no rows. */
export function useAttention(): { rows: AttentionRow[]; done: boolean } {
  const [state, setState] = useState<{ rows: AttentionRow[]; done: boolean }>({ rows: [], done: false });
  useEffect(() => {
    let alive = true;
    loadAttention()
      .then((rows) => alive && setState({ rows, done: true }))
      .catch(() => alive && setState({ rows: [], done: true }));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}

/** The Office dashboard's card: the same list as Home, and every warning under it. */
export function NeedsAttentionCard() {
  const { rows, done } = useAttention();
  return (
    <>
      <AttentionList rows={rows} done={done} />
      <AllWarningsLink />
    </>
  );
}

export function TodayQueue() {
  const { rows, done } = useAttention();
  if (done && rows.length === 0) return null;
  return (
    <section className="mb-6 space-y-2">
      <SectionHeading>Needs you</SectionHeading>
      <AttentionList rows={rows} done={done} />
    </section>
  );
}

/** The warnings page, every kind at once — under the list for whoever may open it. */
export function AllWarningsLink({ onPick }: { onPick?: () => void }) {
  return (
    <Link href="/attention" onClick={onPick} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-2">
      See every warning
    </Link>
  );
}

export function AttentionList({ rows, done, onPick }: { rows: AttentionRow[]; done: boolean; onPick?: () => void }) {
  if (rows.length === 0) return <MetaLine items={[done ? "Nothing waiting." : "Checking…"]} />;
  return (
    <ListCard>
      {rows.map((r) => {
        // Counted per device against the last visit to /requisitions.
        const fresh = r.ids ? countNewRequisitions(r.ids.map((ReqID) => ({ ReqID, Status: "Requested" }))) : 0;
        return (
          <ListRow
            key={r.key}
            href={r.href}
            onClick={onPick}
            label={r.label}
            desc={r.detail}
            badge={
              <>
                {!!fresh && <Chip tone="accent">{fresh} new</Chip>}
                <CountBadge n={r.count} />
              </>
            }
          />
        );
      })}
    </ListCard>
  );
}
