"use client";

import { Checkbox } from "@/components/ui";

import { keyOf, type Entry, type JobRef } from "./laborImportHelpers";

// ---- Small presentational helpers ------------------------------------------

export const fmtHours = (h: number) => String(Math.round(h * 100) / 100);

export function tally(entries: Entry[] | null, key: (e: Entry) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const e of entries ?? []) m.set(key(e), (m.get(key(e)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// A JobTread job selector: a dropdown of JT jobs when the list is available,
// with an "Enter ID manually…" escape hatch (and the sole control when the jobs
// list couldn't be fetched or the job is closed/unlisted).
export function JobIdControl({
  job,
  customer,
  jtJobs,
  value,
  manual,
  onSet,
  onManual,
}: {
  job: string;
  customer: string;
  jtJobs: JobRef[] | null;
  value: string;
  manual: boolean;
  onSet: (v: string) => void;
  onManual: (on: boolean) => void;
}) {
  const cls =
    "flex-1 rounded-inner border border-neutral-300 bg-white px-2 py-1 text-sm transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 dark:border-neutral-600 dark:bg-ink";

  if (jtJobs && jtJobs.length > 0 && !manual) {
    const known = jtJobs.some((j) => j.id === value);
    // Float this customer's JobTread jobs to the top — for a multi-job customer
    // that's the short list you actually need to choose between.
    const ck = keyOf(customer);
    const sorted = ck
      ? [...jtJobs].sort(
          (a, b) =>
            (keyOf(a.customer ?? "") === ck ? 0 : 1) - (keyOf(b.customer ?? "") === ck ? 0 : 1),
        )
      : jtJobs;
    return (
      /* Raw select: compact inline row (px-2 py-1), Select would grow it. */
      <select
        value={value || ""}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "__manual__") onManual(true);
          else onSet(v);
        }}
        className={cls}
        title={job}
      >
        <option value="">— pick JobTread job —</option>
        {value && !known && <option value={value}>Saved: {value}</option>}
        {sorted.map((j) => (
          <option key={j.id} value={j.id}>
            {(keyOf(j.customer ?? "") === ck ? "★ " : "") +
              (j.customer ? j.customer + " — " : "") +
              j.name +
              (j.number ? " (#" + j.number + ")" : "")}
          </option>
        ))}
        <option value="__manual__">Enter ID manually…</option>
      </select>
    );
  }

  return (
    <span className="flex flex-1 items-center gap-2">
      <input
        value={value}
        onChange={(e) => onSet(e.target.value.trim())}
        placeholder="JT Job ID"
        className={cls + " font-mono"}
      />
      {jtJobs && jtJobs.length > 0 && (
        <button
          type="button"
          onClick={() => onManual(false)}
          className="whitespace-nowrap text-xs text-accent dark:text-accent-soft"
        >
          use list
        </button>
      )}
    </span>
  );
}

export function FilterCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-white p-3 dark:bg-ink-raised">
      <div className="mb-2 text-sm font-semibold">{title}</div>
      <div className="max-h-56 space-y-1 overflow-y-auto">{children}</div>
    </div>
  );
}

export function CheckRow({
  checked,
  onChange,
  label,
  count,
  muted,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  count: number;
  muted?: boolean;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <Checkbox checked={checked} onChange={onChange} />
      <span className={"flex-1 truncate " + (muted ? "text-neutral-400" : "")} title={label}>
        {label}
      </span>
      <span className="text-xs text-neutral-400">{count}</span>
    </label>
  );
}

/** A page of its own, or a section of Payroll (/payroll). */
export function Wrap({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? <div>{children}</div> : <main className="w-full max-w-4xl px-4 pad:px-7 pb-24 pt-6">{children}</main>;
}
