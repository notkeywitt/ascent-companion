"use client";

import { Chip } from "@/components/ui";
import type { RowMark } from "@/lib/invoiceDrift";

/** What a mark says in a word or three on a bill or time entry row. */
const SHORT: Record<RowMark["reason"], string> = {
  new: "Not on draft invoice",
  changed: "Draft invoice out of date",
  gone: "Still on draft invoice",
};

/**
 * The tag on a bill or time entry that no longer matches its draft client
 * invoice (src/lib/invoiceDrift.ts). Hover or long-press for the whole reason.
 */
export function InvoiceDriftTag({ mark, className = "" }: { mark: RowMark | undefined; className?: string }) {
  if (!mark) return null;
  return (
    <Chip tone="warning" title={`${mark.text} Update draft invoice brings it up to date.`} className={className}>
      ⚠ {SHORT[mark.reason] ?? "Draft invoice out of date"}
    </Chip>
  );
}
