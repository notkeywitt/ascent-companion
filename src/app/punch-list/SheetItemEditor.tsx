"use client";

import { useState } from "react";

import { Sheet } from "@/components/Sheet";
import { Banner, Button, Card, FilterChip, Input, Label, MetaLine, Select, Textarea } from "@/components/ui";
import { sheetDate, type PunchSheetState, type SheetColumn, type SheetItem, type SheetOp } from "@/lib/punchSheet";

/**
 * One item of an imported punch list, in a bottom sheet: every shown column as
 * a field (a dropdown, a date with Today, long text or text), the crew on it,
 * and the JobTread to-do. A dropdown or crew tap saves at once; a typed field
 * saves when you leave it. A new item (`draft`) saves on Add. `inline` shows
 * the same fields in a side panel (desktop) instead of the bottom sheet.
 */

export interface CrewMember {
  id: string;
  name: string;
}

const who = (email: string) => email.split("@")[0];
const shortDate = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

function Field({
  col,
  value,
  onSave,
}: {
  col: SheetColumn;
  value: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  // Someone else saved this cell: show theirs.
  if (value !== seen) {
    setSeen(value);
    setDraft(value);
  }
  const commit = (v: string) => {
    if (v !== value) onSave(v);
  };
  if (col.kind === "choice") {
    const options = col.options.includes(value) || !value ? col.options : [value, ...col.options];
    return (
      <Select value={value} onChange={(e) => onSave(e.target.value)} aria-label={col.header}>
        <option value="">—</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    );
  }
  if (col.kind === "long") {
    return (
      <Textarea
        rows={3}
        value={draft}
        aria-label={col.header}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
      />
    );
  }
  return (
    <div className="flex gap-2">
      <Input
        value={draft}
        aria-label={col.header}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {col.kind === "date" && (
        <Button
          variant="outline"
          onClick={() => {
            const t = sheetDate();
            setDraft(t);
            commit(t);
          }}
        >
          Today
        </Button>
      )}
    </div>
  );
}

export function SheetItemEditor({
  state,
  item,
  crew,
  canTask,
  canSheet,
  hasJob,
  onOp,
  onTask,
  onClose,
  inline = false,
}: {
  state: PunchSheetState;
  /** A saved item, or a new one not yet added (row 0, no updatedAt). */
  item: SheetItem;
  crew: CrewMember[];
  canTask: boolean;
  /** Admin and office: sees the sheet's own state (conflicts, removed rows). */
  canSheet: boolean;
  hasJob: boolean;
  onOp: (op: SheetOp) => Promise<boolean>;
  onTask: (itemId: string, dueDate: string) => Promise<void>;
  onClose: () => void;
  /** Desktop: a side panel card, not a bottom sheet. */
  inline?: boolean;
}) {
  const draft = !item.updatedAt;
  const [cells, setCells] = useState<string[]>(item.cells);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const { setup } = state;
  const title = setup.titleCol >= 0 ? item.cells[setup.titleCol] : "";
  const shown = state.columns.filter((c) => c.kind !== "hidden");

  const save = (col: number, value: string) => {
    if (draft) setCells((cs) => cs.map((v, i) => (i === col ? value : v)));
    else void onOp({ op: "set", id: item.id, col, value });
  };
  const toggleCrew = (id: string) => {
    const next = item.crew.includes(id) ? item.crew.filter((c) => c !== id) : [...item.crew, id];
    void onOp({ op: "crew", id: item.id, crew: next });
  };
  const add = async () => {
    setBusy(true);
    const ok = await onOp({ op: "add", id: item.id, cells });
    setBusy(false);
    if (ok) onClose();
  };
  const conflict = (c: number) => item.conflicts?.[String(c)];

  const heading = draft ? "New item" : title || "Item";
  const footer = draft ? (
    <div className="flex justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>
        Cancel
      </Button>
      <Button onClick={add} disabled={busy || !cells.some((v) => v.trim())}>
        Add
      </Button>
    </div>
  ) : undefined;

  const body = (
      <div className={inline ? "space-y-4" : "space-y-4 pb-4"}>
        {canSheet && item.gone && (
          <Banner tone="warning">
            <p>This row is no longer in the sheet.</p>
            <Button className="mt-2" size="sm" variant="outline" onClick={() => onOp({ op: "dismiss", id: item.id }).then(onClose)}>
              Remove from the app
            </Button>
          </Banner>
        )}
        {canSheet && !draft && item.row === 0 && <Banner tone="info">Not in the sheet yet. It will be added at the bottom.</Banner>}

        {shown.map((c) => {
          const theirs = canSheet ? conflict(c.index) : undefined;
          return (
            <div key={c.index}>
              <Label>{c.header}</Label>
              <Field
                col={c}
                value={(draft ? cells : item.cells)[c.index] ?? ""}
                onSave={(v) => save(c.index, v)}
              />
              {theirs !== undefined && (
                <Banner tone="warning" className="mt-2">
                  <p>
                    The sheet was changed too. It says: <strong>{theirs || "(blank)"}</strong>
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => onOp({ op: "resolve", id: item.id, col: c.index, use: "sheet" })}>
                      Use the sheet&apos;s
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onOp({ op: "resolve", id: item.id, col: c.index, use: "mine" })}>
                      Keep this one
                    </Button>
                  </div>
                </Banner>
              )}
            </div>
          );
        })}

        {!draft && (
          <div>
            <Label>Crew on this item</Label>
            {crew.length === 0 ? (
              <p className="text-sm text-neutral-500">Loading the crew…</p>
            ) : (
              <div className="mt-1 flex flex-wrap gap-2">
                {crew.map((m) => (
                  <FilterChip key={m.id} on={item.crew.includes(m.id)} onClick={() => toggleCrew(m.id)}>
                    {m.name}
                  </FilterChip>
                ))}
              </div>
            )}
          </div>
        )}

        {!draft && (
          <div>
            <Label>JobTread to-do</Label>
            {item.taskId?.startsWith("pending-") ? (
              <p className="text-sm text-neutral-500">Making the to-do…</p>
            ) : item.taskId ? (
              <p className="text-sm text-ok">To-do made in JobTread for this job.</p>
            ) : !canTask ? (
              <p className="text-sm text-neutral-500">The office makes JobTread to-dos.</p>
            ) : !hasJob ? (
              <p className="text-sm text-neutral-500">The office has not picked this list&apos;s job yet.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-neutral-500">
                  Made on the job, assigned to the crew picked above, with this item&apos;s details.
                </p>
                <div className="flex gap-2">
                  <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      await onTask(item.id, due);
                      setBusy(false);
                    }}
                  >
                    Make to-do
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {!draft && (
          <MetaLine
            items={[
              ...(canSheet ? [item.row ? `Sheet row ${item.row}` : "Not in the sheet yet"] : []),
              item.statusBy
                ? `Status set ${item.statusBy === "sheet" ? "in the sheet" : `by ${who(item.statusBy)}`}, ${shortDate(item.statusAt ?? "")}`
                : "",
              item.updatedBy ? `Last change by ${who(item.updatedBy)}, ${shortDate(item.updatedAt)}` : "",
            ].filter(Boolean)}
          />
        )}
      </div>
  );

  if (inline) {
    return (
      <Card className="space-y-4">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-base font-semibold">{heading}</h2>
          <Button variant="ghost" size="xs" onClick={onClose}>
            Close
          </Button>
        </div>
        {body}
        {footer}
      </Card>
    );
  }

  return (
    <Sheet open onClose={onClose} title={heading} footer={footer}>
      {body}
    </Sheet>
  );
}
