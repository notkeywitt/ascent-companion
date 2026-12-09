"use client";

import { Button, Card } from "@/components/ui";
import { money } from "@/lib/money";
import type { RateChange } from "@/lib/laborRateMatch";

/**
 * Check pay rates, explained: the summary card (what "Accept all" will do) and
 * the card over an opened entry (why the check flagged it, Accept, and the ways
 * to tell the check it is wrong). The page owns the data and every save.
 */

export interface CheckEntry {
  id: string;
  employee: string;
  userId: string;
  hours: number;
  cost: number;
  hourlyRate: number;
  type: string;
  code: string;
  codeName: string;
  jobId: string;
  jobName: string;
}

const where = (e: CheckEntry) => `${e.jobName} · ${e.code}${e.codeName ? ` ${e.codeName}` : ""}`;
const delta = (e: CheckEntry, c: RateChange) => (c.type ? (c.rate - e.hourlyRate) * e.hours : 0);
const signed = (n: number) => `${n < 0 ? "−" : "+"}${money(Math.abs(n))}`;

export function RateSummary({
  changes,
  entries,
  toAdd,
  onOpen,
}: {
  changes: Map<string, RateChange>;
  entries: CheckEntry[];
  /** Pay types the app adds first: name → rate and employee names. */
  toAdd: { name: string; rate: number; who: string[] }[];
  onOpen: (id: string) => void;
}) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const groups = new Map<string, { label: string; note: string; ids: string[]; cost: number; stuck: number }>();
  for (const [id, c] of changes) {
    const e = byId.get(id);
    if (!e) continue;
    const k = `${e.jobId}|${e.code}|${c.rule || c.moveTo ? e.userId : ""}|${c.moveTo ? "code" : ""}`;
    const g = groups.get(k) ?? {
      label: c.rule || c.moveTo ? `${where(e)} · ${e.employee}` : where(e),
      note: c.moveTo
        ? `Wrong cost code? Move to ${c.moveTo.number} ${c.moveTo.name}`
        : c.rule
          ? "Employee's own pay type"
          : `Map rate ${money(c.rate)}/h`,
      ids: [],
      cost: 0,
      stuck: 0,
    };
    g.ids.push(id);
    g.cost += delta(e, c);
    if (!c.type && !c.moveTo) g.stuck++;
    groups.set(k, g);
  }
  const moves = [...changes.values()].filter((c) => c.moveTo).length;
  const fixable = [...changes.values()].filter((c) => c.type || c.moveTo).length;
  const stuck = changes.size - fixable;
  const total = [...groups.values()].reduce((n, g) => n + g.cost, 0);

  return (
    <Card className="space-y-3 text-sm">
      <div>
        <p className="font-semibold">Pay rate check: {changes.size} {changes.size === 1 ? "entry" : "entries"} flagged</p>
        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
          Each job&apos;s cost codes have an hourly rate on the Labor Rates Map. Entries at a different rate move to the
          employee&apos;s pay type at the map rate, which changes what they cost in JobTread ({signed(total)} in all).
          {moves > 0 && (
            <>
              {" "}
              {moves} {moves === 1 ? "entry is" : "entries are"} on the wrong cost code for the pay type (Principal time on
              Project Management, say) and move to the right code instead.
            </>
          )}{" "}
          <b>Accept all {fixable}</b> does all of it.
        </p>
      </div>
      {toAdd.length > 0 && (
        <div>
          <p className="text-xs font-semibold">
            Add {toAdd.reduce((n, a) => n + a.who.length, 0)} pay types
          </p>
          <p className="text-xs text-neutral-600 dark:text-neutral-300">
            These employees have no pay type at the map rate, so the app adds one to their JobTread profile first:
          </p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {toAdd.map((a) => (
              <li key={a.name}>
                <b>{a.name}</b> at {money(a.rate)}/h: {a.who.join(", ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {stuck > 0 && (
        <p className="text-xs text-warn">
          {stuck} {stuck === 1 ? "entry" : "entries"} can&apos;t be changed. Open one to see why.
        </p>
      )}
      <div>
        <p className="text-xs font-semibold">By job and cost code</p>
        <p className="text-xs text-neutral-500">Tap one to open its first entry, then Accept it or tell the check it&apos;s wrong.</p>
        <ul className="mt-1 divide-y divide-line">
          {[...groups.values()].map((g) => (
            <li key={g.label}>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => onOpen(g.ids[0])}
                className="w-full justify-start whitespace-normal px-0 text-left font-normal text-neutral-800 dark:text-neutral-200"
              >
                <span className="min-w-0 flex-1">
                  {g.label}
                  <span className="block text-neutral-500">
                    {g.note} · {g.ids.length}{" "}
                    {g.ids.length === 1 ? "entry" : "entries"}
                    {g.stuck ? ` (${g.stuck} can't change)` : ""}
                  </span>
                </span>
                <span className="tabular-nums">{signed(g.cost)}</span>
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

export function RateEntryFix({
  entry: e,
  change: c,
  writes,
  busy,
  onAccept,
  onKeep,
  onDropRule,
  onMapRate,
  onSkip,
}: {
  entry: CheckEntry;
  change: RateChange;
  writes: boolean;
  busy: boolean;
  onAccept: () => void;
  /** Save a rule: this employee stays on this entry's pay type on this job + code. */
  onKeep: () => void;
  /** Delete the employee's rule for this job + code. */
  onDropRule: () => void;
  /** Set (a number) or remove (null) the map's rate for this job + code. */
  onMapRate: (rate: number | null) => void;
  onSkip: () => void;
}) {
  const now = `${e.type || "no pay type"} at ${money(e.hourlyRate)}/h`;
  return (
    <Card className="space-y-3 border-warn/50 text-sm">
      <p className="font-semibold">Pay rate check</p>
      <div className="space-y-1 text-xs text-neutral-700 dark:text-neutral-300">
        {c.moveTo ? (
          <p>
            This entry is on <b>{e.type}</b> but filed under {e.code} {e.codeName}. That pay type belongs on{" "}
            <b>
              {c.moveTo.number} {c.moveTo.name}
            </b>
            , so it looks like the wrong cost code was picked. Moving it keeps the pay type and the cost.
          </p>
        ) : c.rule ? (
          <p>
            {e.employee} has a pay-type rule on Labor Rates: {where(e)} uses <b>{c.type ?? "a pay type"}</b>. This entry
            is on {now}.
          </p>
        ) : (
          <p>
            The Labor Rates Map says {where(e)} pays <b>{money(c.rate)}/h</b>. This entry is on {now}.
          </p>
        )}
        {!c.rule && c.type && !c.add && (
          <p>
            {e.employee}&apos;s pay type at {money(c.rate)}/h is <b>{c.type}</b>, so the check picked it. The check
            matches on the dollar rate only, not the pay type&apos;s name.
          </p>
        )}
        {c.add && (
          <p>
            {e.employee} has no pay type at {money(c.rate)}/h, so the app would add <b>{c.type}</b> to their JobTread
            profile and use it.
          </p>
        )}
        {!c.type && !c.moveTo && <p className="text-warn">Can&apos;t change: {c.why}.</p>}
        {c.type && (
          <p>
            Cost goes from {money(e.cost)} to {money(e.cost + delta(e, c))}.
          </p>
        )}
      </div>
      {(c.type || c.moveTo) && (
        <Button size="sm" onClick={onAccept} disabled={!writes || busy}>
          {busy
            ? "Working…"
            : c.moveTo
              ? `Accept: move to ${c.moveTo.number} ${c.moveTo.name}`
              : `Accept: move to ${c.type}`}
        </Button>
      )}
      <div className="space-y-2 border-t border-line pt-2">
        <p className="text-xs font-semibold">Is this wrong? Fix the check</p>
        {c.moveTo ? (
          <Fix
            label={`${e.code} ${e.codeName} is right for ${e.type}`}
            hint={`Saves a pay-type rule for ${e.employee} on this job and code, so the check stops asking. The time clock picks ${e.type} here too.`}
            onClick={onKeep}
            busy={busy}
          />
        ) : c.rule ? (
          <Fix
            label={`Remove ${e.employee}'s rule for this job and code`}
            hint="The check and the time clock go back to the Labor Rates Map here."
            onClick={onDropRule}
            busy={busy}
          />
        ) : (
          <>
            {e.type && (
              <Fix
                label={`Keep ${e.type} for ${e.employee} on this job and code`}
                hint={`Saves a pay-type rule. The check stops flagging ${e.employee}'s time here, and the time clock picks ${e.type} too. Others on this code still follow the map.`}
                onClick={onKeep}
                busy={busy}
              />
            )}
            {e.hourlyRate > 0 && (
              <Fix
                label={`Change the map rate to ${money(e.hourlyRate)}/h`}
                hint="For everyone on this job and code."
                onClick={() => onMapRate(e.hourlyRate)}
                busy={busy}
              />
            )}
            <Fix
              label="Remove the map rate for this job and code"
              hint="The check stops looking at this job and code."
              onClick={() => onMapRate(null)}
              busy={busy}
            />
          </>
        )}
        <Fix label="Skip this entry" hint="Only for this check. Nothing is saved." onClick={onSkip} busy={busy} />
      </div>
    </Card>
  );
}

function Fix({ label, hint, onClick, busy }: { label: string; hint: string; onClick: () => void; busy: boolean }) {
  return (
    <div>
      <Button size="xs" variant="secondary" onClick={onClick} disabled={busy}>
        {label}
      </Button>
      <p className="mt-0.5 text-[11px] text-neutral-500">{hint}</p>
    </div>
  );
}
