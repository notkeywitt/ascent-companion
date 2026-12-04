"use client";

import { FilterChip, Input, Label, QuietInput, Select } from "@/components/ui";
import type { ColumnKind, SheetColumn, SheetSetup } from "@/lib/punchSheet";

/**
 * How an imported punch list reads its sheet: each column's kind (text,
 * long text, dropdown, date, hidden) and which column is the item's name,
 * number, group, status and date closed. Used by the import dialog and the
 * list's Settings.
 */

const KIND_LABEL: Record<ColumnKind, string> = {
  text: "Text",
  long: "Long text",
  choice: "Dropdown",
  date: "Date",
  hidden: "Hide",
};

const PARTS: { key: keyof SheetSetup; label: string; help: string }[] = [
  { key: "titleCol", label: "Item name", help: "The heading on each item" },
  { key: "keyCol", label: "Item number", help: "Keeps items matched if rows move in the sheet" },
  { key: "groupCol", label: "Group by", help: "Sections on the list" },
  { key: "statusCol", label: "Status", help: "Open, done, and so on" },
  { key: "closedDateCol", label: "Date closed", help: "Filled in with today when an item is finished" },
];

export function SheetLayoutEditor({
  columns,
  setup,
  onChange,
}: {
  columns: SheetColumn[];
  setup: SheetSetup;
  onChange: (columns: SheetColumn[], setup: SheetSetup) => void;
}) {
  const setCol = (i: number, patch: Partial<SheetColumn>) =>
    onChange(
      columns.map((c) => (c.index === i ? { ...c, ...patch } : c)),
      setup,
    );
  const setPart = (key: keyof SheetSetup, value: number) => {
    const next = { ...setup, [key]: value };
    // A status column needs a dropdown.
    if (key === "statusCol" && value >= 0 && columns[value]?.kind !== "choice") {
      onChange(
        columns.map((c) => (c.index === value ? { ...c, kind: "choice" } : c)),
        next,
      );
      return;
    }
    onChange(columns, next);
  };
  const statusOptions = setup.statusCol >= 0 ? (columns[setup.statusCol]?.options ?? []) : [];
  const toggleDone = (v: string) =>
    onChange(columns, {
      ...setup,
      doneValues: setup.doneValues.includes(v) ? setup.doneValues.filter((d) => d !== v) : [...setup.doneValues, v],
    });

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        {PARTS.map((p) => (
          <div key={p.key}>
            <Label>{p.label}</Label>
            <Select
              value={String(setup[p.key])}
              onChange={(e) => setPart(p.key, Number(e.target.value))}
              aria-label={p.label}
            >
              <option value="-1">None</option>
              {columns.map((c) => (
                <option key={c.index} value={c.index}>
                  {c.header}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-neutral-500">{p.help}</p>
          </div>
        ))}
        <div>
          <Label>Header row</Label>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            value={setup.headerRow}
            onChange={(e) => onChange(columns, { ...setup, headerRow: Math.max(1, Number(e.target.value) || 1) })}
          />
          <p className="mt-1 text-xs text-neutral-500">The sheet row with the column names</p>
        </div>
      </div>

      {statusOptions.length > 0 && (
        <div>
          <Label>Which statuses mean finished?</Label>
          <div className="mt-1 flex flex-wrap gap-2">
            {statusOptions.map((o) => (
              <FilterChip key={o} on={setup.doneValues.includes(o)} onClick={() => toggleDone(o)}>
                {o}
              </FilterChip>
            ))}
          </div>
        </div>
      )}

      <div>
        <Label>Columns</Label>
        <div className="mt-1 divide-y divide-line-soft rounded-card border border-line">
          {columns.map((c) => (
            <div key={c.index} className="space-y-2 p-3">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{c.header}</span>
                <Select
                  value={c.kind}
                  onChange={(e) => setCol(c.index, { kind: e.target.value as ColumnKind })}
                  aria-label={`${c.header} kind`}
                  className="!w-36"
                >
                  {(Object.keys(KIND_LABEL) as ColumnKind[]).map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </div>
              {c.kind === "choice" && (
                <QuietInput
                  defaultValue={c.options.join(", ")}
                  placeholder="Choices, separated by commas"
                  aria-label={`${c.header} choices`}
                  onBlur={(e) =>
                    setCol(c.index, {
                      options: [...new Set(e.target.value.split(",").map((o) => o.trim()).filter(Boolean))],
                    })
                  }
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
