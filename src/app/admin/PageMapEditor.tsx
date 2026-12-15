"use client";

import { useState } from "react";

import { Sheet } from "@/components/Sheet";
import { Button, Chip, FilterChip, Input, Label, MetaLine, SectionHeading, Select, Textarea } from "@/components/ui";
import {
  ROLE_NAME,
  placementName,
  tidyPage,
  type Device,
  type NewPlacement,
  type PageDraft,
  type Placement,
  type PlannedPage,
} from "@/lib/pageMapDraft";
import { ROLES, type Role } from "@/lib/views";
import type { Row } from "./pageMapModel";

/**
 * Admin → Page Map's two editors, both drafts only: the page sheet (stage a
 * move, a role change, retirement or a layout note for one page) and the
 * planned-page sheet (a new page stub). Neither changes the app.
 */

const sameRoles = (a: Role[], b: Role[]) => a.length === b.length && a.every((r) => b.includes(r));

function RolePicker({ value, onChange }: { value: Role[]; onChange: (next: Role[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {ROLES.map((r) => (
        <FilterChip
          key={r}
          on={value.includes(r)}
          onClick={() => onChange(value.includes(r) ? value.filter((x) => x !== r) : ROLES.filter((x) => x === r || value.includes(x)))}
        >
          {ROLE_NAME[r]}
        </FilterChip>
      ))}
    </div>
  );
}

function ParentPicker({ value, parents, onChange, id }: { value: string; parents: Row[]; onChange: (route: string) => void; id: string }) {
  return (
    <>
      <Label htmlFor={id} className="mt-3">
        Tab under which page?
      </Label>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-full">
        <option value="">Pick a page…</option>
        {parents.map((p) => (
          <option key={p.route} value={p.route}>
            {p.label} ({p.route})
          </option>
        ))}
      </Select>
    </>
  );
}

export function PageSheet({
  row,
  where,
  linkedFrom,
  draft,
  role,
  device,
  parents,
  onChange,
  onClose,
}: {
  row: Row | null;
  where: string;
  linkedFrom: string[];
  draft: PageDraft | undefined;
  role: Role;
  device: Device;
  parents: Row[];
  onChange: (route: string, next: PageDraft | null) => void;
  onClose: () => void;
}) {
  if (!row) return <Sheet open={false} onClose={onClose} />;
  const d = draft ?? {};
  const set = (patch: Partial<PageDraft>) => onChange(row.route, tidyPage({ ...d, ...patch }));
  const roles = d.roles ?? row.roles;
  const move = d.move;
  const options: Placement[] = ["primary", "tab", "menu", "search", "retire"];

  return (
    <Sheet
      open
      onClose={onClose}
      title={row.label}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={!draft} onClick={() => onChange(row.route, null)}>
            Reset this page
          </Button>
          <Button size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="font-mono text-xs text-neutral-500 dark:text-neutral-400">{row.route}</div>
      <MetaLine
        className="mt-1"
        items={[
          row.views30 === null ? "Views not counted" : `${row.views30} views in 30 days`,
          `Today: ${where}`,
          `Can open: ${row.roles.map((r) => ROLE_NAME[r]).join(", ")}`,
        ]}
      />
      {linkedFrom.length > 0 && (
        <p className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">Linked from: {linkedFrom.join(", ")}</p>
      )}

      <SectionHeading className="mt-5">Where it should open from</SectionHeading>
      <Select
        aria-label="Where it should open from"
        value={move?.to ?? ""}
        onChange={(e) => {
          const to = e.target.value as Placement | "";
          set({ move: to ? { to, role, device, ...(to === "tab" && move?.parent ? { parent: move.parent } : {}) } : undefined });
        }}
        className="mt-1 w-full"
      >
        <option value="">Keep where it is</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {placementName(o, device)}
          </option>
        ))}
      </Select>
      {move?.to === "tab" && (
        <ParentPicker
          id="pm-move-parent"
          value={move.parent ?? ""}
          parents={parents.filter((p) => p.route !== row.route)}
          onChange={(parent) => set({ move: { ...move, parent: parent || undefined } })}
        />
      )}
      {move && (
        <p className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">
          Staged as {ROLE_NAME[move.role]} on a {move.device}.
        </p>
      )}

      <SectionHeading className="mt-5" trailing={d.roles ? <Chip tone="accent">Changed</Chip> : undefined}>
        Who should see it
      </SectionHeading>
      <RolePicker value={roles} onChange={(next) => set({ roles: sameRoles(next, row.roles) ? undefined : next })} />

      <SectionHeading className="mt-5">Layout & flow note</SectionHeading>
      <Textarea
        aria-label="Layout or flow note"
        rows={4}
        value={d.note ?? ""}
        onChange={(e) => set({ note: e.target.value })}
        placeholder="Layout or flow note for this page… e.g., drop the map on mobile, move month picker to top right"
        className="mt-1 w-full"
      />
      <p className="mt-2 text-[12px] text-neutral-500 dark:text-neutral-400">
        Saved on this device as a draft. Nothing changes in the app until Claude builds the plan.
      </p>
    </Sheet>
  );
}

export function PlanSheet({
  start,
  parents,
  onSave,
  onRemove,
  onClose,
}: {
  /** The page being edited, or a new stub with its slot preset. */
  start: PlannedPage | null;
  parents: Row[];
  onSave: (p: PlannedPage) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  if (!start) return <Sheet open={false} onClose={onClose} />;
  return <PlanForm key={start.id} start={start} parents={parents} onSave={onSave} onRemove={onRemove} onClose={onClose} />;
}

function PlanForm({
  start,
  parents,
  onSave,
  onRemove,
  onClose,
}: {
  start: PlannedPage;
  parents: Row[];
  onSave: (p: PlannedPage) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [p, setP] = useState(start);
  const isNew = !start.title;
  const ready = p.title.trim() !== "" && p.roles.length > 0 && (p.to !== "tab" || !!p.parent);
  const slots: NewPlacement[] = ["primary", "tab", "menu"];
  return (
    <Sheet
      open
      onClose={onClose}
      title={isNew ? "Plan a new page" : "Planned page"}
      footer={
        <>
          {!isNew && (
            <Button variant="danger" size="sm" onClick={() => onRemove(p.id)}>
              Remove from plan
            </Button>
          )}
          <Button size="sm" disabled={!ready} onClick={() => onSave({ ...p, title: p.title.trim() })}>
            {isNew ? "Add to plan" : "Save"}
          </Button>
        </>
      }
    >
      <Label htmlFor="pm-plan-title">Page name</Label>
      <Input id="pm-plan-title" autoFocus value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} placeholder="e.g. Crew schedule" className="w-full" />

      <Label htmlFor="pm-plan-slot" className="mt-3">
        Where it opens from
      </Label>
      <Select id="pm-plan-slot" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value as NewPlacement })} className="w-full">
        {slots.map((s) => (
          <option key={s} value={s}>
            {placementName(s, p.device)}
          </option>
        ))}
      </Select>
      {p.to === "tab" && (
        <ParentPicker id="pm-plan-parent" value={p.parent ?? ""} parents={parents} onChange={(parent) => setP({ ...p, parent: parent || undefined })} />
      )}

      <Label className="mt-3">Who should see it</Label>
      <RolePicker value={p.roles} onChange={(roles) => setP({ ...p, roles })} />

      <Label htmlFor="pm-plan-note" className="mt-3">
        Purpose and layout
      </Label>
      <Textarea
        id="pm-plan-note"
        rows={4}
        value={p.note}
        onChange={(e) => setP({ ...p, note: e.target.value })}
        placeholder="What it is for and what it shows… e.g., this week's crew by job, one card per day"
        className="w-full"
      />
      <p className="mt-2 text-[12px] text-neutral-500 dark:text-neutral-400">
        Planned as {ROLE_NAME[p.role]} on a {p.device}. A draft only: the page is built when Claude works the plan.
      </p>
    </Sheet>
  );
}
