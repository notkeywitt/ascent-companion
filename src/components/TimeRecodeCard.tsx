"use client";

import { useEffect, useMemo, useState } from "react";
import { Banner, Button, Card, Select } from "@/components/ui";
import { CostCodeSelect, type Option } from "@/components/CostCodeSelect";
import { JtLink } from "@/components/JtLink";
import { jtTimeUrl } from "@/lib/jtLinks";
import { dayLabel } from "@/lib/timeEntryDates";
import { money } from "@/lib/money";
import { dayOfEntry, hrs, type TimeEntryRow } from "./TimeFilters";

// ---------------------------------------------------------------------------
// THE RECODE DRAWER — what the selection is FOR
// ---------------------------------------------------------------------------

/**
 * Recode the selected time entries onto one budget leaf.
 *
 * Shared for the same reason the list is: this is the other half of "select
 * several entries and move them", and a copy on each page is a copy that
 * drifts. A RECODE stages: `onPick` hands the leaf back to the page, which owns
 * the staging and the Sync that writes it.
 *
 * APPROVING IS THE EXCEPTION, and writes from here. It follows the rule the
 * single-entry panel already follows (TimeCodingCard): a recode stages because
 * the whole point is trying a month of moves against the budget first, and an
 * approval has nothing to try — the hours are either good for payroll or they
 * are not. The write is one POST for the whole selection; the page is handed
 * the ids that landed so it can mark them without re-pulling, which matters
 * because Labor Review's reload would discard its staged recodes.
 *
 * A time entry, like a bill line, derives its cost code from the budget leaf it
 * points at, so `costItemId` is the whole edit. Confirmed live: the entry's
 * cost, minutes, pay type and approval all survive untouched, because a time
 * entry's cost is hours × the PAY TYPE's rate and owes nothing to the cost item.
 */
export function TimeRecodeCard({
  entries,
  jobId,
  codeOptions,
  leafOf,
  onPick,
  typeOf,
  onPickRate,
  isStaged,
  onUndo,
  onApproved,
  writes = true,
}: {
  entries: TimeEntryRow[];
  /** The job these entries belong to — see TimeEntryListProps.jobId. */
  jobId?: string;
  /** The legal targets — LABOR leaves, plus any leaf an entry already sits on. */
  codeOptions: Option[];
  /** The leaf an entry points at, staged moves winning. */
  leafOf: (t: TimeEntryRow) => string;
  onPick: (leafId: string) => void;
  /** The pay type an entry is on, staged changes winning. Defaults to JobTread's. */
  typeOf?: (t: TimeEntryRow) => string;
  /**
   * Given → the drawer can re-rate the whole selection. The host stages it the
   * same way it stages a recode; omit it on a surface that cannot.
   */
  onPickRate?: (type: string) => void;
  isStaged: (t: TimeEntryRow) => boolean;
  onUndo: (id: string) => void;
  /**
   * Given → the drawer can approve the selection. Called with the ids JobTread
   * actually approved, so the page marks those rows itself rather than
   * re-pulling the month (a reload would drop its staged recodes).
   */
  onApproved?: (ids: string[]) => void;
  /** The page's write gate. False → the button says so instead of trying. */
  writes?: boolean;
}) {
  const staged = entries.filter(isStaged);
  /* THE ↗ GOES WHERE THE SELECTION IS. JobTread's time page narrows by person
     and date (see lib/jtLinks), so a link built from the selection lands on
     exactly the entries in this drawer: one employee's one day when that is
     what's ticked, their span when several days are, and the whole crew's when
     the selection crosses people — on this job's own time page. */
  const jtHref = useMemo(() => {
    const days = entries.map(dayOfEntry).filter(Boolean).sort();
    const ids = entries.map((t) => (t.userId ?? "").trim());
    const one = new Set(ids);
    return jtTimeUrl({
      jobId,
      // One person only when EVERY entry names the same one — a selection with
      // an id missing from any row would filter the others out of view.
      userId: one.size === 1 && !one.has("") ? ids[0] : "",
      from: days[0],
      to: days[days.length - 1],
    });
  }, [entries, jobId]);
  /* ---- the rates this SELECTION can legally take ----
     JobTread keeps rates on the MEMBERSHIP, so a name one person carries is an
     HTTP 400 on anyone who doesn't ("Unknown time entry type"). The drawer
     therefore offers only the types EVERY selected person has — the safe
     intersection — and says so when that leaves nothing. The fetch is allowed
     to fail silently: /api/labor-rates/members is office/admin and this list is
     read further down the roles, in which case the control simply isn't there.

     Members are read once; which types are legal is recomputed from the
     selection, so re-ticking rows costs no request. */
  const [members, setMembers] = useState<Map<string, { name: string; hourlyRate: number }[]> | null>(
    null,
  );
  useEffect(() => {
    if (!onPickRate) return;
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/labor-rates/members", { cache: "no-store" });
        if (!r.ok) return;
        const b = await r.json();
        const rows = (b.members ?? []) as {
          userId?: string;
          types?: { name: string; hourlyRate: number }[];
        }[];
        if (alive) setMembers(new Map(rows.map((m) => [m.userId ?? "", m.types ?? []])));
      } catch {
        /* read-only nicety — the drawer works without it */
      }
    })();
    return () => {
      alive = false;
    };
  }, [onPickRate]);

  const rateOptions = useMemo(() => {
    if (!members) return null;
    const userIds = [...new Set(entries.map((t) => (t.userId ?? "").trim()))];
    // An entry with no user id behind it can't be checked, so nothing is safe.
    if (userIds.length === 0 || userIds.some((id) => !id)) return [];
    let common: { name: string; hourlyRate: number }[] | null = null;
    for (const id of userIds) {
      const mine = members.get(id) ?? [];
      common =
        common === null ? mine : common.filter((c) => mine.some((t) => t.name === c.name));
    }
    // One price only when every member charges the same for that name.
    return (common ?? []).map((c) => ({
      name: c.name,
      hourlyRate: userIds.every((id) =>
        (members.get(id) ?? []).some((t) => t.name === c.name && t.hourlyRate === c.hourlyRate),
      )
        ? c.hourlyRate
        : null,
    }));
  }, [members, entries]);

  /** The type every selected entry is on, or "" when they disagree. */
  const sharedType = (() => {
    const read = typeOf ?? ((t: TimeEntryRow) => t.type);
    const first = entries.length > 0 ? read(entries[0]) : "";
    return entries.length > 0 && entries.every((t) => read(t) === first) ? first : "";
  })();

  const [approving, setApproving] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  /* Only the entries an approval would actually change: already-approved ones
     have nothing to write, and a RUNNING entry has no hours yet to approve —
     the same two exclusions the single-entry panel makes. */
  const toApprove = entries.filter((t) => !t.isApproved && t.endedAt !== null);
  const running = entries.filter((t) => !t.isApproved && t.endedAt === null).length;

  async function approveSelected() {
    if (toApprove.length === 0) return;
    const ids = toApprove.map((t) => t.id);
    setApproving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/labor-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvals: ids }),
      });
      const j = await r.json();
      if (j.error) {
        setMsg({ tone: "error", text: j.error });
      } else if (j.previewed) {
        setMsg({ tone: "error", text: j.message });
      } else {
        const done = (j.approved ?? []) as { id: string; ok: boolean; error?: string }[];
        const ok = done.filter((x) => x.ok);
        const failed = done.filter((x) => !x.ok);
        // The ones that landed are marked either way — a partial failure must
        // not leave nine approved entries showing as unapproved.
        if (ok.length > 0) onApproved?.(ok.map((x) => x.id));
        setMsg(
          failed.length > 0
            ? {
                tone: "error",
                text: `${ok.length} of ${done.length} approved. ${failed.length} failed: ${
                  failed[0].error ?? "unknown error"
                }`,
              }
            : {
                tone: "success",
                text: `Approved ${ok.length} ${ok.length === 1 ? "entry" : "entries"} in JobTread.`,
              },
        );
      }
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "Failed to approve" });
    } finally {
      setApproving(false);
    }
  }

  return (
    <Card className="max-h-below-header overflow-y-auto">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-semibold">
          {entries.length} {entries.length === 1 ? "entry" : "entries"}
        </p>
        <JtLink
          href={jtHref}
          title="Open these entries on JobTread's time page"
          className="shrink-0 text-xs font-semibold text-neutral-400 transition hover:text-accent"
        >
          JT ↗
        </JtLink>
      </div>
      <p className="mb-3 text-xs text-neutral-500">
        {hrs(entries.reduce((s, t) => s + t.hours, 0))} ·{" "}
        {money(entries.reduce((s, t) => s + t.cost, 0))}
      </p>

      <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
        Code {entries.length === 1 ? "this entry" : "all selected"} to
      </span>
      <CostCodeSelect
        options={codeOptions}
        value={
          // One shared value only when every selected entry agrees — otherwise
          // the box would claim a code most of them aren't on.
          entries.length > 0 && entries.every((t) => leafOf(t) === leafOf(entries[0]))
            ? leafOf(entries[0])
            : ""
        }
        onChange={onPick}
      />
      <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
        Only cost codes with a budget line are targets. Recoding moves the hours and their cost to
        another code — it never changes the amount, the pay type, or approval. Nothing is written
        until you Sync.
      </p>

      {/* ---- the labor rate, for the whole selection ----
          The recode's twin: the code says which budget line the hours land on,
          the rate says what they cost. Staged the same way, so one Save writes
          both. Only shown where the host can stage it AND the selection has a
          rate they can all legally take. */}
      {onPickRate && rateOptions !== null && (
        <div className="mt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Rate for {entries.length === 1 ? "this entry" : "all selected"}
          </span>
          {rateOptions.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
              These people share no pay type, so there is no rate that can be set on all of them.
              Select one person&apos;s entries to re-rate them.
            </p>
          ) : (
            <>
              <Select
                value={sharedType}
                disabled={!writes}
                onChange={(e) => onPickRate(e.target.value)}
              >
                <option value="">
                  {sharedType ? "Leave as it is" : "Mixed rates — pick one to set them all"}
                </option>
                {rateOptions.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                    {t.hourlyRate != null ? ` — ${money(t.hourlyRate)}/h` : ""}
                  </option>
                ))}
              </Select>
              <p className="mt-2 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                Re-rates every selected entry: JobTread recalculates its cost as that entry&apos;s
                own hours × this rate. Nothing is written until you Sync.
              </p>
            </>
          )}
        </div>
      )}

      {/* ---- approving the selection ----
          Under the recode and behind its own rule: this one writes when pressed,
          so it is separated by a line rather than sitting in the same block as
          a control that stages. */}
      {onApproved && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Approve
          </span>
          {toApprove.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
              {running > 0
                ? `Nothing to approve — ${running} of these ${
                    running === 1 ? "is" : "are"
                  } still running.`
                : "Every selected entry is already approved."}
            </p>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={approveSelected}
                disabled={!writes || approving}
                className="w-full"
              >
                {approving
                  ? "Approving…"
                  : `Approve ${toApprove.length} selected ${
                      toApprove.length === 1 ? "entry" : "entries"
                    }`}
              </Button>
              <p className="mt-1 text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                {writes
                  ? "Writes to JobTread now — unlike a recode, it isn't staged. It marks the hours approved and changes nothing else."
                  : "Writes are off, so nothing would reach JobTread."}
                {running > 0 &&
                  ` ${running} still-running ${running === 1 ? "entry is" : "entries are"} skipped.`}
              </p>
            </>
          )}
          {msg && (
            <Banner tone={msg.tone} className="mt-2 !py-1.5 !text-[11px]">
              {msg.text}
            </Banner>
          )}
        </div>
      )}

      {staged.length > 0 && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <span className="mb-1 block text-[10px] uppercase tracking-wide text-neutral-400">
            Staged
          </span>
          <ul className="space-y-1">
            {staged.map((t) => (
              <li key={t.id} className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="min-w-0 truncate">
                  {t.employee} · {dayLabel(dayOfEntry(t))}
                </span>
                <button
                  type="button"
                  onClick={() => onUndo(t.id)}
                  className="shrink-0 font-semibold text-accent"
                >
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
