"use client";

import { useLayoutEffect, useRef } from "react";
import { money } from "@/lib/money";

/**
 * The panel's field style: a soft fill instead of a stroke, with the border
 * arriving on focus. This card puts four fields on every line of a bill, and
 * a box around each one turned a five-line bill into twenty rectangles — the
 * same reason `quietInputCls` exists in the design system, at this panel's
 * smaller size. (Kept local rather than parameterising the shared one: this is
 * the only surface that wants an 11px field.)
 */
export const quietSm =
  "rounded-inner border border-transparent bg-transparent px-1.5 py-1 text-xs transition hover:bg-neutral-100 focus:border-line-strong focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent/15 dark:hover:bg-white/[0.06] dark:focus:bg-ink-raised";

/** quietSm without its size, for the line rows, which read 25% larger. */
export const quietLine = quietSm.replace(" text-xs", "");

/**
 * A draft line's own fields: description, quantity × pre-tax unit price, and
 * the amount. One definition for a bill line and for the second half of a
 * split, so the two halves read as one line in two parts. No `onUnit` = the
 * price is shown but cannot be typed (a split pair shares one price).
 */
export function DraftLineFields(f: {
  name: string;
  onName: (v: string) => void;
  onNameBlur?: () => void;
  qty: string;
  onQty: (v: string) => void;
  onQtyBlur?: () => void;
  unit: string;
  onUnit?: (v: string) => void;
  amount: number;
  disabled?: boolean;
  lockTitle?: string;
  unitTitle?: string;
  label?: string;
  /** The line's number, sequential from 1: sits left of the description. */
  index?: number;
  /** Beside the description at the top right (the trash button). */
  trailing?: React.ReactNode;
  /** Beside the line total (the Split button). */
  extra?: React.ReactNode;
}) {
  const of = f.label ? ` (${f.label})` : "";
  return (
    <>
      {/* Row 1: number, description, trash. The description wraps, so a long
          vendor description reads in full instead of being cut off mid-word
          ("LEVELOR FLOOR SELF LE"). */}
      <div className="flex min-w-0 basis-full items-start gap-2">
        {f.index !== undefined && (
          <span className="flex min-h-11 w-5 shrink-0 items-center font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
            {f.index}
          </span>
        )}
        <div className="min-w-0 flex-1 pt-1">
          <WrapField
            value={f.name}
            onChange={f.onName}
            onBlur={f.onNameBlur}
            placeholder="Description"
            aria-label={`Description${of}`}
            disabled={f.disabled}
            title={f.lockTitle}
            className={`${quietLine} -ml-1.5 min-h-9 w-[calc(100%+0.375rem)] text-base font-medium leading-snug disabled:opacity-60 pad:text-sm`}
          />
        </div>
        {f.trailing}
      </div>
      {/* Row 2: qty × pre-tax unit cost, then Split and the line total at the
          right. The office types what JobTread SHOWS (de-taxed); the save
          grosses every line back up together. */}
      <div className="flex min-w-0 basis-full items-center gap-1.5 text-neutral-500 dark:text-neutral-400">
        <input
          inputMode="decimal"
          value={f.qty}
          onChange={(e) => f.onQty(e.target.value)}
          onBlur={f.onQtyBlur}
          aria-label={`Quantity${of}`}
          disabled={f.disabled}
          className={`${quietLine} min-h-11 w-16 border-line text-right font-mono text-base tabular-nums disabled:opacity-60 pad:min-h-9 pad:text-sm`}
        />
        <span className="text-xs text-neutral-400">×</span>
        <div className="relative min-w-0">
          <span aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-base text-neutral-400 pad:text-sm">
            $
          </span>
          <input
            inputMode="decimal"
            value={f.unit}
            onChange={(e) => f.onUnit?.(e.target.value)}
            aria-label={`Unit cost (pre-tax)${of}`}
            disabled={f.disabled || !f.onUnit}
            title={f.unitTitle}
            className={`${quietLine} min-h-11 w-28 min-w-0 border-line !pl-5 font-mono text-base tabular-nums disabled:opacity-60 pad:min-h-9 pad:text-sm`}
          />
        </div>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {f.extra}
          <span className="min-w-[5.5rem] text-right font-mono text-[17px] font-medium leading-none tracking-tight tabular-nums text-neutral-900 dark:text-neutral-100">
            {money(f.amount)}
          </span>
        </span>
      </div>
    </>
  );
}

/**
 * A one-line text field that grows to show everything typed in it. A line
 * description is one line of text to JobTread, so Enter and pasted line breaks
 * become spaces; the field only WRAPS, it never holds a second paragraph.
 */
function WrapField({
  value,
  onChange,
  className = "",
  ...props
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
      }}
      className={`block resize-none overflow-hidden break-words ${className}`}
      {...props}
    />
  );
}
