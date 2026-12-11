"use client";

import { useState } from "react";

import { CostCodeSelect, type Option } from "@/components/CostCodeSelect";
import { Button, Card, Input, Label, MetaLine, SectionLabel, Select } from "@/components/ui";
import { money } from "@/lib/money";
import type { RateChange } from "@/lib/laborRateMatch";

/**
 * Check pay rates: the summary card (every flagged job + code) and the card over
 * an opened entry (change its rate, its cost code, or the map; keep it; skip
 * it). The page owns the data and every save.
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
  costItemId?: string | null;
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
        ? `Move to ${c.moveTo.number} ${c.moveTo.name}`
        : c.rule
          ? `${e.employee}'s pay type`
          : `Map ${money(c.rate)}/h`,
      ids: [],
      cost: 0,
      stuck: 0,
    };
    g.ids.push(id);
    g.cost += delta(e, c);
    if (!c.type && !c.moveTo) g.stuck++;
    groups.set(k, g);
  }
  const total = [...groups.values()].reduce((n, g) => n + g.cost, 0);

  return (
    <Card pad={false} className="text-sm">
      <div className="flex items-baseline justify-between gap-2 p-3 pb-2">
        <p className="font-semibold">
          {changes.size} {changes.size === 1 ? "entry" : "entries"} to fix
        </p>
        <span className="tabular-nums text-neutral-600 dark:text-neutral-300">{signed(total)}</span>
      </div>
      <ul className="divide-y divide-line-soft border-t border-line-soft">
        {[...groups.values()].map((g) => (
          <li key={g.label}>
            <button
              type="button"
              onClick={() => onOpen(g.ids[0])}
              className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-neutral-50 dark:hover:bg-white/5"
            >
              <span className="min-w-0 flex-1">
                <span className="block">{g.label}</span>
                <MetaLine
                  items={[
                    g.note,
                    `${g.ids.length} ${g.ids.length === 1 ? "entry" : "entries"}`,
                    g.stuck > 0 && <span className="text-warn">{g.stuck} can&apos;t change</span>,
                  ]}
                />
              </span>
              <span className="tabular-nums">{signed(g.cost)}</span>
            </button>
          </li>
        ))}
      </ul>
      {toAdd.length > 0 && (
        <div className="border-t border-line-soft p-3">
          <SectionLabel>New pay types</SectionLabel>
          <ul className="mt-1 space-y-0.5 text-xs">
            {toAdd.map((a) => (
              <li key={a.name}>
                {a.name} · {money(a.rate)}/h
                <span className="text-neutral-500"> · {a.who.join(", ")}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

export function RateEntryFix({
  entry: e,
  change: c,
  types,
  codeOptions,
  writes,
  busy,
  onSwitchRate,
  onSwitchCode,
  onKeep,
  onDropRule,
  onMapRate,
  onSkip,
}: {
  entry: CheckEntry;
  change: RateChange;
  /** The employee's pay types, to switch the entry to any of them. */
  types: { name: string; hourlyRate: number }[];
  /** The job's labor cost codes, to move the entry to any of them. */
  codeOptions: Option[];
  writes: boolean;
  busy: boolean;
  /** Put the entry on this pay type. `addAt` = add it to the employee at this rate first. */
  onSwitchRate: (type: string, addAt?: number) => void;
  /** Move the entry to this budget line on the same job. */
  onSwitchCode: (leafId: string) => void;
  /** Save a rule: this employee stays on this entry's pay type on this job + code. */
  onKeep: () => void;
  /** Delete the employee's rule for this job + code. */
  onDropRule: () => void;
  /** Set (a number) or remove (null) the map's rate for this job + code. */
  onMapRate: (rate: number | null) => void;
  onSkip: () => void;
}) {
  // Both pickers open on the check's suggestion; any pay type or code can be picked instead.
  const newType = c.add && c.type && !types.some((t) => t.name === c.type) ? c.type : "";
  const [type, setType] = useState(c.type ?? e.type);
  const moveLines = c.moveTo ? codeOptions.filter((o) => o.number === c.moveTo?.number) : [];
  const suggestedLeaf = (moveLines.find((o) => /labor/i.test(o.costType ?? "")) ?? moveLines[0])?.id;
  const [leaf, setLeaf] = useState(suggestedLeaf ?? e.costItemId ?? "");
  const [mapRate, setMapRate] = useState(String(e.hourlyRate > 0 ? e.hourlyRate : c.rate));
  // Which button was pressed, so only it reads "Saving…".
  const [pressed, setPressed] = useState("");
  const rateOf = (name: string) => (name === newType ? c.rate : types.find((t) => t.name === name)?.hourlyRate);
  const newRate = rateOf(type);
  const mapNum = Number(mapRate);
  const mapOk = mapRate.trim() !== "" && Number.isFinite(mapNum) && mapNum > 0 && mapNum !== c.rate;
  const press = (key: string, run: () => void) => {
    setPressed(key);
    run();
  };
  const label = (key: string, text: string) => (busy && pressed === key ? "Saving…" : text);
  const firstName = e.employee.split(" ")[0] || e.employee;

  return (
    <Card className="space-y-4 border-warn/50 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="text-neutral-500">This entry</dt>
        <dd>
          {c.moveTo
            ? `${e.type} · ${e.code} ${e.codeName}`
            : `${e.type || "No pay type"} · ${money(e.hourlyRate)}/h`}
        </dd>
        <dt className="text-neutral-500">{c.moveTo ? "Should be" : c.rule ? `${firstName}'s rule` : "Map"}</dt>
        <dd className="font-semibold">
          {c.moveTo ? `${c.moveTo.number} ${c.moveTo.name}` : c.rule ? (c.type ?? "—") : `${money(c.rate)}/h`}
        </dd>
      </dl>
      {!c.type && !c.moveTo && c.why && <p className="text-xs text-warn">{c.why[0].toUpperCase() + c.why.slice(1)}.</p>}

      <div>
        <Label htmlFor="rc-rate">Change rate</Label>
        <div className="flex gap-2">
          <Select id="rc-rate" className="min-w-0 flex-1" value={type} onChange={(x) => setType(x.target.value)}>
            {e.type && !types.some((t) => t.name === e.type) && <option value={e.type}>{e.type}</option>}
            {newType && (
              <option value={newType}>
                {newType} — {money(c.rate)}/h (new)
              </option>
            )}
            {types.map((t) => (
              <option key={t.name} value={t.name}>
                {t.name} — {money(t.hourlyRate)}/h
              </option>
            ))}
          </Select>
          <Button
            onClick={() => press("rate", () => onSwitchRate(type, type === newType ? c.rate : undefined))}
            disabled={!writes || busy || !type || type === e.type}
          >
            {label("rate", "Save")}
          </Button>
        </div>
        {type !== e.type && newRate !== undefined && (
          <p className="mt-1 text-xs tabular-nums text-neutral-500">
            {money(e.cost)} → {money(newRate * e.hours)}
          </p>
        )}
      </div>

      <div>
        <Label>Change code</Label>
        {codeOptions.length ? (
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <CostCodeSelect options={codeOptions} value={leaf} onChange={setLeaf} />
            </div>
            <Button
              onClick={() => press("code", () => onSwitchCode(leaf))}
              disabled={!writes || busy || !leaf || leaf === e.costItemId}
            >
              {label("code", "Save")}
            </Button>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">Loading…</p>
        )}
      </div>

      {!c.rule && !c.moveTo && (
        <div>
          <Label htmlFor="rc-map">Change map</Label>
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500">$</span>
              <Input
                id="rc-map"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                className="pl-6 pr-8 tabular-nums"
                value={mapRate}
                onChange={(x) => setMapRate(x.target.value)}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-neutral-500">/h</span>
            </div>
            <Button onClick={() => press("map", () => onMapRate(mapNum))} disabled={busy || !mapOk}>
              {label("map", "Save")}
            </Button>
          </div>
          <Button
            variant="ghost"
            size="xs"
            className="mt-1 px-0"
            onClick={() => press("unmap", () => onMapRate(null))}
            disabled={busy}
          >
            {label("unmap", "Remove from map")}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t border-line-soft pt-3">
        {c.rule ? (
          <Button variant="secondary" size="sm" onClick={() => press("drop", onDropRule)} disabled={busy}>
            {label("drop", `Remove ${firstName}'s rule`)}
          </Button>
        ) : (
          e.type && (
            <Button variant="secondary" size="sm" onClick={() => press("keep", onKeep)} disabled={busy}>
              {label("keep", `Always keep for ${firstName}`)}
            </Button>
          )
        )}
        <Button variant="ghost" size="sm" onClick={onSkip} disabled={busy}>
          Skip
        </Button>
      </div>
    </Card>
  );
}
