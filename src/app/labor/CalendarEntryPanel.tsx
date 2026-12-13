"use client";

import { useEffect, useMemo } from "react";

import { Card } from "@/components/ui";
import type { Entry as WeekEntry } from "@/app/employee-time/WeekCompare";
import { laborOptions, type TimeEntryRow } from "@/app/trackingsheet/TimeCodingCard";
import { EntryPanel, type EntryPatch } from "./EntryPanel";

type BudgetLeaf = Parameters<typeof laborOptions>[0][number];

/**
 * The calendar's edit panel: a tapped block as the Tracking Sheet's time card.
 * The calendar's entry carries no cost code name, so the card shows the number.
 */
export function CalendarEntryPanel({
  e,
  who,
  name,
  writes,
  leaves,
  loadLeaves,
  patch,
  onStage,
  onSaved,
  onClose,
}: {
  e: WeekEntry;
  who: string;
  name: string;
  writes: boolean;
  leaves: BudgetLeaf[] | undefined;
  loadLeaves: (jobId: string) => void;
  patch: EntryPatch;
  onStage: (patch: EntryPatch) => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  useEffect(() => loadLeaves(e.jobId), [loadLeaves, e.jobId]);
  const options = useMemo(
    () => (leaves ? laborOptions(leaves, [e.costItemId]) : []),
    [leaves, e.costItemId],
  );
  if (!e.startedAt) {
    return (
      <Card>
        <p className="text-xs text-neutral-500">
          Saving this entry in JobTread — tap it again in a moment to edit.
        </p>
      </Card>
    );
  }
  const row: TimeEntryRow = {
    id: e.id,
    employee: name,
    startedAt: e.startedAt,
    endedAt: e.endedAt ?? null,
    hours: e.minutes / 60,
    minutes: e.minutes,
    cost: e.cost ?? 0,
    code: e.costCode,
    codeName: "",
    notes: e.notes,
    isApproved: e.approved,
    costItemId: e.costItemId || null,
    type: e.payType,
    userId: who,
  };
  return (
    <EntryPanel
      key={e.id}
      entry={row}
      jobId={e.jobId}
      codeOptions={options}
      writes={writes}
      patch={patch}
      onStage={onStage}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
}
