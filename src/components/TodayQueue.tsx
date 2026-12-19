"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Chip, CountBadge, ListCard, ListRow, MetaLine, SectionHeading } from "@/components/ui";
import { cached } from "@/lib/homeFacts";
import type { AttentionRow } from "@/lib/homeAttention";
import { countNewRequisitions } from "@/lib/requisitionsSeen";
import { ageNote, splitNote, tierCount, triage, type Tier } from "@/lib/attentionTriage";
import { ATTENTION_CHANGED, openStuck } from "@/lib/stuckBills";

/**
 * NEEDS ATTENTION — what needs this person, one row per kind of work, each
 * with its count, money first (lib/homeAttention). Every row opens the page
 * where that work is done; the items are there, not here. One exception: the
 * stuck-bills row opens the stuck-bill pop-up over the page you are on
 * (components/StuckBillDialog), so a bill is fixed without leaving.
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
    const read = () =>
      loadAttention()
        .then((rows) => alive && setState({ rows, done: true }))
        .catch(() => alive && setState({ rows: [], done: true }));
    read();
    // A stuck bill fixed in its pop-up: re-read the counts (the cache is already dropped).
    window.addEventListener(ATTENTION_CHANGED, read);
    return () => {
      alive = false;
      window.removeEventListener(ATTENTION_CHANGED, read);
    };
  }, []);
  return state;
}

/** Where a row goes: its page, or for stuck bills the pop-up over this page. */
function rowOpens(r: AttentionRow, onPick?: () => void): { href?: string; onClick?: () => void } {
  if (r.key !== "stuck") return { href: r.href, onClick: onPick };
  return {
    onClick: () => {
      onPick?.();
      // From inside a sheet, wait for it to slide away first: it hands focus and
      // the page's scroll lock back as it closes, which would undo the pop-up's.
      // ponytail: fixed delay matched to Sheet's 300ms slide; use its close event if that changes.
      window.setTimeout(() => openStuck(), onPick ? 350 : 0);
    },
  };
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
            {...rowOpens(r, onPick)}
            label={r.label}
            desc={splitNote(r) || r.detail}
            badge={
              <>
                {!!fresh && <Chip tone="accent">{fresh} new</Chip>}
                {/* A kind that spans tiers counts only its most pressing items. */}
                <CountBadge n={tierCount(r)} />
              </>
            }
          />
        );
      })}
    </ListCard>
  );
}

/**
 * A tier's count mark. Same pill shape as `CountBadge`, but the colour says how
 * soon: red for "Needs action today", amber for "Watch & review", plain for
 * "Housekeeping". Home's bar draws its tier buttons with the same classes.
 */
export const TIER_MARK: Record<Tier, string> = {
  urgent: "bg-danger text-white",
  review: "bg-amber-500/15 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  housekeeping: "border border-line bg-neutral-100 text-neutral-600 dark:bg-ink-overlay dark:text-neutral-300",
};

/** The same marks as buttons: `Button` brings its own colour and corners, so each class is forced. */
export const TIER_PILL: Record<Tier, string> = {
  urgent: "!rounded-pill !bg-danger !text-white",
  review: "!rounded-pill !bg-amber-500/15 !text-amber-800 dark:!bg-amber-950/50 dark:!text-amber-300",
  housekeeping:
    "!rounded-pill border !border-line !bg-neutral-100 !text-neutral-600 dark:!bg-ink-overlay dark:!text-neutral-300",
};

export function TierBadge({ tier, n }: { tier: Tier; n: number }) {
  return (
    <span aria-label={`${n} waiting`} className={`shrink-0 rounded-pill px-2 py-0.5 text-xs font-bold tabular-nums ${TIER_MARK[tier]}`}>
      {n}
    </span>
  );
}

/**
 * Desktop and iPad: the same rows as `AttentionList`, grouped under the three
 * tiers of lib/attentionTriage, each row's second line adding how new or old
 * it is. `focus` scrolls to that tier when the list opens. A phone keeps
 * `AttentionList`.
 */
export function TieredAttentionList({
  rows,
  done,
  onPick,
  focus = null,
}: {
  rows: AttentionRow[];
  done: boolean;
  onPick?: () => void;
  focus?: Tier | null;
}) {
  const heads = useRef<Partial<Record<Tier, HTMLDivElement | null>>>({});
  useEffect(() => {
    const el = focus && heads.current[focus];
    if (!el) return;
    // The panel is still sliding in; wait a beat so the scroll lands.
    const t = setTimeout(() => {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
      el.focus({ preventScroll: true });
    }, 120);
    return () => clearTimeout(t);
  }, [focus]);

  if (rows.length === 0) return <MetaLine items={[done ? "Nothing waiting." : "Checking…"]} />;
  return (
    <div className="space-y-5">
      {triage(rows).map((g) => (
        <section key={g.tier} className="space-y-2">
          <div ref={(el) => void (heads.current[g.tier] = el)} tabIndex={-1} className="outline-none">
            <SectionHeading>{g.label}</SectionHeading>
          </div>
          <ListCard>
            {g.rows.map((r) => {
              const fresh = r.ids ? countNewRequisitions(r.ids.map((ReqID) => ({ ReqID, Status: "Requested" }))) : 0;
              // A kind that spans tiers says so ("3 need action · 56 to review");
              // its badge counts only the items in this tier.
              const note = [splitNote(r) || r.detail, ageNote(r)].filter(Boolean).join(" · ");
              return (
                <ListRow
                  key={r.key}
                  {...rowOpens(r, onPick)}
                  label={r.label}
                  desc={note}
                  badge={
                    <>
                      {!!fresh && <Chip tone="accent">{fresh} new</Chip>}
                      <TierBadge tier={g.tier} n={tierCount(r)} />
                    </>
                  }
                />
              );
            })}
          </ListCard>
        </section>
      ))}
    </div>
  );
}
