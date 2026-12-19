"use client";

/** /employee-time's small shared pieces: rows, chips, bottom sheets, pickers. */
import { useEffect, useState } from "react";

import { jobAddress, jobLabel as jobRefLabel, type JobRef } from "@/components/JobPicker";
import { JtLink } from "@/components/JtLink";
import { itemName } from "@/lib/payTypeMatch";
import { fmtMiles, useNearestJobs } from "@/lib/nearestJob";
import { Banner, Button, Card, Chip, IconButton, Input, Label, Select, Textarea } from "@/components/ui";
import {
  MAX_PHOTOS,
  dayHeading,
  fmt12h,
  fmtMinutes,
  type CostItem,
  type DayGroup,
  type HistoryEntry,
  type Photo,
} from "./employeeTimeModel";

/**
 * Header title plus the one fact a crew member cannot work out for themselves:
 * is this sign-in attached to a JobTread user?
 *
 * Unattached, the page still works — you can pick a name and log time — but the
 * app had to be TOLD who you are every time, and the timesheet reads back from
 * whatever was picked. The old "Beta" tag sat here saying nothing that changed
 * from one person to the next; this says something different per person, which
 * is what the space is worth.
 *
 * Three states, because "we don't know yet" is not "no": the cold path resolves
 * the link in the background (see the identityResolved effect), so the chip
 * says Checking until that answers.
 */
export function employeeTimeTitle(state: "checking" | "linked" | "unlinked", who: string) {
  return (
    <span className="flex items-center gap-3">
      Time
      {state === "checking" ? (
        <Chip tone="neutral" title="Looking up your JobTread account…">
          Checking
        </Chip>
      ) : state === "linked" ? (
        <Chip
          tone="success"
          title={who ? `Signed in as ${who} in JobTread` : "This sign-in is attached to JobTread"}
        >
          ✓ JobTread
        </Chip>
      ) : (
        <Chip
          tone="warning"
          title="Your sign-in is not attached to a JobTread user — pick your name below, and ask the office to link the account."
        >
          Not linked
        </Chip>
      )}
    </span>
  );
}
/* ------------------------------------------------------------------ pieces */

/** A pay-period / filter pill (the timesheet's own filter chips). */
export function PillTab({
  active,
  onClick,
  children,
  className = "",
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-11 rounded-pill border px-4 text-[13px] font-semibold transition ${
        active
          ? "border-accent bg-accent text-accent-fg"
          : "border-line bg-white text-neutral-500 hover:border-accent dark:bg-ink-raised dark:text-neutral-400"
      } ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * One tap-through row of the clock form: its label above the value, a clear
 * button when there's something to clear, and a chevron when it opens a sheet.
 * `static` renders the same row as read-only (the clocked-in context).
 */
export function FieldRow({
  label,
  value,
  sub,
  placeholder = false,
  onClick,
  onClear,
  static: isStatic = false,
}: {
  label: string;
  value: string;
  sub?: string;
  placeholder?: boolean;
  onClick?: () => void;
  onClear?: () => void;
  static?: boolean;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-neutral-500">{label}</span>
        <span
          className={`block truncate text-[15px] ${
            placeholder ? "text-neutral-400" : "font-semibold"
          }`}
        >
          {value}
        </span>
        {sub && <span className="block truncate text-xs text-neutral-400">{sub}</span>}
      </span>
      {!isStatic && (
        <span aria-hidden className="shrink-0 text-neutral-400">
          ›
        </span>
      )}
    </>
  );

  if (isStatic || !onClick) {
    return (
      <div className="flex min-h-[56px] items-center gap-2 border-b border-line-soft px-3 py-2.5 last:border-b-0">
        {body}
      </div>
    );
  }

  return (
    <div className="flex min-h-[56px] items-center border-b border-line-soft last:border-b-0">
      <button
        type="button"
        onClick={onClick}
        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left transition active:bg-accent/10"
      >
        {body}
      </button>
      {onClear && (
        <IconButton label={`Clear ${label.toLowerCase()}`} onClick={onClear} className="mr-1">
          <span aria-hidden className="text-lg">
            ⊗
          </span>
        </IconButton>
      )}
    </div>
  );
}

/**
 * A date/time value shown as a tappable chip. The native picker is the input
 * itself, laid transparently over the chip — that's what keeps the phone's own
 * date/time wheel while the face reads "Today · 1:23 pm" instead of a browser's
 * default field.
 */
export function ChipInput({
  type,
  value,
  display,
  ariaLabel,
  onChange,
}: {
  type: "date" | "time";
  value: string;
  display: string;
  ariaLabel: string;
  onChange: (v: string) => void;
}) {
  // Time is a list, not a keyboard: a native select gives the phone its own
  // wheel and the desktop a dropdown, so nobody types "7:0" into a shift.
  const options = type === "time" ? quarterHours(value) : null;
  return (
    <span className="relative inline-flex min-h-11 items-center rounded-card bg-neutral-200/80 px-3.5 text-sm font-semibold dark:bg-white/10">
      {display}
      {options ? (
        /* Raw select: invisible overlay on a styled label. */
        <select
          value={value}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {options.map((t) => (
            <option key={t} value={t}>
              {fmt12h(t)}
            </option>
          ))}
        </select>
      ) : (
        <input
          type={type}
          value={value}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      )}
    </span>
  );
}

/** Every quarter hour of the day, plus `value` itself when it sits off the grid
 *  (an old entry at 7:07 stays selectable instead of snapping to 7:00). */
function quarterHours(value: string): string[] {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += 15) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  }
  const v = (value || "").slice(0, 5);
  if (/^\d{2}:\d{2}$/.test(v) && !out.includes(v)) {
    out.push(v);
    out.sort();
  }
  return out;
}

/**
 * The app's picker/confirm surface, dismissed by tap or Esc. A bottom sheet on
 * a phone; a centred dialog from pad up, so it never stretches across a screen.
 */
export function Sheet({
  open,
  title,
  onClose,
  children,
  footer,
  tall = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  tall?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end pad:items-center pad:justify-center pad:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/40" />
      <div
        className={`relative flex flex-col rounded-t-3xl border-t border-line bg-page shadow-2xl dark:bg-ink-overlay pad:w-full pad:max-w-lg pad:rounded-sheet pad:border pad:max-h-[85vh] ${
          tall ? "max-h-[92vh]" : "max-h-[85vh]"
        }`}
      >
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <span className="text-base font-bold">{title}</span>
          <IconButton label="Close" onClick={onClose}>
            <span aria-hidden className="text-lg">
              ✕
            </span>
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
        {footer && (
          <div
            className="border-t border-line px-4 pt-3"
            style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/** One selectable row inside a sheet. */
export function OptionRow({
  selected,
  label,
  sub,
  right,
  onClick,
}: {
  selected: boolean;
  label: string;
  sub?: string;
  /** A quiet figure on the right — the job sheet's distance from here. */
  right?: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-[52px] w-full items-center gap-3 border-b border-line-soft px-1 py-2.5 text-left last:border-b-0"
      >
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] ${selected ? "font-bold text-accent dark:text-accent-soft" : ""}`}>
            {label}
          </span>
          {sub && <span className="block truncate text-xs text-neutral-500">{sub}</span>}
        </span>
        {right && (
          <span className="shrink-0 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
            {right}
          </span>
        )}
        {selected && (
          <span aria-hidden className="shrink-0 text-accent dark:text-accent-soft">
            ✓
          </span>
        )}
      </button>
    </li>
  );
}

/**
 * The job picker sheet — searchable, because the org has a lot of jobs, and
 * location-aware, because the job a crew member wants is nearly always the one
 * they are standing on. The sheet asks for the device's location when it OPENS
 * (never on page load) and lifts the nearest job above the list; the field's
 * default is still the last job logged, which the screen sets on its own.
 */
export function JobSheet({
  open,
  jobs,
  selectedId,
  onPick,
  onClose,
}: {
  open: boolean;
  jobs: JobRef[];
  selectedId: string;
  onPick: (j: JobRef) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const { status: geoStatus, milesById, nearest, nearestMiles } = useNearestJobs(jobs, open);
  const query = q.trim().toLowerCase();
  const shown = query
    ? jobs.filter((j) =>
        `${j.customer ?? ""} ${j.number ?? ""} ${j.name} ${j.address ?? ""}`.toLowerCase().includes(query),
      )
    : jobs;
  // A search is a deliberate answer to "which job", so it outranks the GPS.
  const showNearest = !query && (geoStatus === "locating" || !!nearest);
  return (
    <Sheet open={open} title="Job" onClose={onClose} tall>
      <Input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search jobs…"
        className="mb-2"
      />
      <ul className="pb-2">
        {showNearest && (
          <>
            <li className="flex items-center justify-between gap-2 px-1 pb-1 pt-2 text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              <span>Nearest</span>
              <span className="normal-case tracking-normal">
                {nearest ? fmtMiles(nearestMiles ?? NaN) : "locating…"}
              </span>
            </li>
            {nearest && (
              <OptionRow
                selected={nearest.id === selectedId}
                label={jobRefLabel(nearest)}
                sub={jobAddress(nearest) || undefined}
                right={fmtMiles(milesById[nearest.id])}
                onClick={() => onPick(nearest)}
              />
            )}
            <li className="px-1 pb-1 pt-3 text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
              All jobs
            </li>
          </>
        )}
        {shown.map((j) => (
          <OptionRow
            key={j.id}
            selected={j.id === selectedId}
            label={jobRefLabel(j)}
            sub={jobAddress(j) || undefined}
            right={typeof milesById[j.id] === "number" ? fmtMiles(milesById[j.id]) : undefined}
            onClick={() => onPick(j)}
          />
        ))}
        {shown.length === 0 && (
          <li className="px-1 py-4 text-sm text-neutral-500">
            {jobs.length ? "No matching job." : "Loading jobs…"}
          </li>
        )}
      </ul>
    </Sheet>
  );
}

/** The cost-code sheet — the picked job's budget cost items, searchable. */
export function CostSheet({
  open,
  items,
  selectedId,
  onPick,
  onClose,
}: {
  open: boolean;
  items: CostItem[];
  selectedId: string;
  onPick: (c: CostItem) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const query = q.trim().toLowerCase();
  const shown = query
    ? items.filter((c) => `${c.number} ${c.name} ${c.detail ?? ""}`.toLowerCase().includes(query))
    : items;
  return (
    <Sheet open={open} title="Item" onClose={onClose} tall>
      <Input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search items…"
        className="mb-2"
      />
      <ul className="pb-2">
        {shown.map((c) => (
          <OptionRow
            key={c.id}
            selected={c.id === selectedId}
            // The NAME on top, big; the code below, small. One code can carry
            // several budget lines, so the LINE's own name makes the choice.
            label={itemName(c) || c.number}
            sub={itemName(c) ? c.number : undefined}
            onClick={() => onPick(c)}
          />
        ))}
        {shown.length === 0 && <li className="px-1 py-4 text-sm text-neutral-500">No match.</li>}
      </ul>
    </Sheet>
  );
}

/**
 * The blue Switch button's sheet — JobTread's own Switch. The note is for the
 * entry closing now; the Job and Item are the picks for the new entry. Start
 * new entry closes one and opens the other at the same moment.
 */
export function SwitchSheet({
  open,
  jobs,
  current,
  note,
  onNote,
  onNoteBlur,
  defaultCode,
  busy,
  err,
  onSwitch,
  onClose,
}: {
  open: boolean;
  jobs: JobRef[];
  current: { jobId: string; jobLabel: string; costItemId: string };
  note: string;
  onNote: (v: string) => void;
  onNoteBlur: () => void;
  /** The office's default cost code NUMBER for this person on a job, or "". */
  defaultCode: (jobId: string) => string;
  busy: boolean;
  err: string;
  onSwitch: (item: CostItem, to: { jobId: string; jobLabel: string }) => void;
  onClose: () => void;
}) {
  const [pickJob, setPickJob] = useState("");
  const [pickItem, setPickItem] = useState("");
  const [items, setItems] = useState<CostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  // Each open starts on the running job, with no item picked.
  useEffect(() => {
    if (!open) return;
    setPickJob(current.jobId);
    setPickItem("");
    setMsg("");
    // Only on open: the running clock does not change while the sheet is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The picked job's items. A new job starts on the office's default code.
  useEffect(() => {
    if (!open || !pickJob) return;
    let alive = true;
    setItems([]);
    setLoading(true);
    fetch(`/api/employee-time?jobId=${encodeURIComponent(pickJob)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const list: CostItem[] = j.ok === false ? [] : (j.costItems ?? []);
        setItems(list);
        if (pickJob !== current.jobId) {
          const code = defaultCode(pickJob);
          const hit = code ? list.find((c) => c.number === code) : undefined;
          setPickItem(hit?.id ?? "");
        }
      })
      .catch(() => {
        if (alive) setItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // defaultCode is rebuilt every render; the load keys on the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pickJob, current.jobId]);

  const jobOptions = jobs.some((j) => j.id === current.jobId)
    ? jobs.map((j) => ({ id: j.id, label: jobRefLabel(j) }))
    : [
        { id: current.jobId, label: current.jobLabel || "Current job" },
        ...jobs.map((j) => ({ id: j.id, label: jobRefLabel(j) })),
      ];

  function start() {
    if (!note.trim()) return setMsg("Record your notes first. They go on the entry closing now.");
    if (!pickJob) return setMsg("Pick a job.");
    const item = items.find((c) => c.id === pickItem);
    if (!item) return setMsg("Pick the item.");
    if (pickJob === current.jobId && item.id === current.costItemId) {
      return setMsg("Pick a different job or item, or tap Cancel.");
    }
    setMsg("");
    const label = jobOptions.find((o) => o.id === pickJob)?.label ?? "";
    onSwitch(item, { jobId: pickJob, jobLabel: label });
  }

  const shown = msg || err;
  return (
    <Sheet
      open={open}
      title="Switch"
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={busy || loading} onClick={start}>
            {busy ? "Switching…" : "Start new entry"}
          </Button>
        </div>
      }
    >
      {shown && (
        <Banner tone="error" className="mb-3">
          {shown}
        </Banner>
      )}
      <div className="space-y-3 pb-2">
        <div>
          <Label htmlFor="et-switch-note">Record your notes</Label>
          <Textarea
            id="et-switch-note"
            autoFocus
            rows={3}
            value={note}
            onChange={(e) => onNote(e.target.value)}
            onBlur={onNoteBlur}
            placeholder="What did you work on? Required."
          />
        </div>
        <div>
          <Label htmlFor="et-switch-job">Job</Label>
          <Select
            id="et-switch-job"
            value={pickJob}
            onChange={(e) => {
              setPickJob(e.target.value);
              setPickItem("");
            }}
          >
            {jobOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="et-switch-item">Item</Label>
          <Select
            id="et-switch-item"
            value={pickItem}
            disabled={loading || items.length === 0}
            onChange={(e) => setPickItem(e.target.value)}
          >
            {loading ? (
              <option value="">Loading…</option>
            ) : items.length === 0 ? (
              <option value="">No labor line on this job — ask the office</option>
            ) : (
              <>
                {!pickItem && <option value="">Pick the item</option>}
                {items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {itemName(c) ? `${itemName(c)} · ${c.number}` : c.number}
                  </option>
                ))}
              </>
            )}
          </Select>
        </div>
      </div>
    </Sheet>
  );
}

/**
 * The docked action strip: one big pill centred above the tab bar, with the
 * "log a range" button parked at the right. Offset by --tabbar-h (globals.css)
 * so the two bars can never overlap. Docked only below lg: on a desktop it
 * sits inline where it is placed, so it never covers the page.
 */
export function Dock({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-x-0 z-20 px-4 pad:px-7 print:hidden lg:static lg:inset-auto lg:px-0 lg:pt-4"
      style={{ bottom: "calc(var(--tabbar-h, 0px) + 0.75rem)", left: "var(--rail-w, 0px)" }}
    >
      <div className="relative flex max-w-2xl items-center justify-center gap-2 lg:max-w-none">{children}</div>
    </div>
  );
}

export function PhotoPicker({
  photos,
  onAdd,
  onRemove,
}: {
  photos: Photo[];
  onAdd: (list: FileList | null) => void;
  onRemove: (i: number) => void;
}) {
  return (
    <div>
      <Label>Photos (optional)</Label>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <div
            key={i}
            className="relative h-20 w-20 overflow-hidden rounded-control border border-line"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.base64} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onRemove(i)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs font-bold text-white"
            >
              ×
            </button>
          </div>
        ))}
        {photos.length < MAX_PHOTOS && (
          <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-control border-2 border-dashed border-neutral-300 text-2xl text-neutral-400 transition hover:border-accent hover:text-accent dark:border-neutral-600">
            +
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                onAdd(e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
    </div>
  );
}

export function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <span className="w-16 shrink-0 text-xs font-semibold uppercase tracking-wide text-neutral-500">
        {label}
      </span>
      <span className="min-w-0 flex-1">{value}</span>
    </div>
  );
}

/** One day of the timesheet: the heading (date · state · total) and its rows. */
export function DaySection({ group, onEdit }: { group: DayGroup; onEdit: (e: HistoryEntry) => void }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3 px-1 pb-1.5 pt-3">
        <h3 className="text-sm font-bold">
          {dayHeading(group.date)}
          {group.anyOpen ? (
            <span className="ml-2 text-sm font-semibold text-warn">
              · Clocked in
            </span>
          ) : group.approved ? (
            <span className="ml-2 text-sm font-semibold text-ok">
              · Approved
            </span>
          ) : (
            <span className="ml-2 text-sm font-semibold text-neutral-400">· Pending</span>
          )}
        </h3>
        <span className="shrink-0 text-sm font-bold tabular-nums">{fmtMinutes(group.minutes) || "0m"}</span>
      </div>
      <Card pad={false} className="overflow-hidden">
        {group.entries.map((e) => (
          <EntryRow key={e.id} e={e} onEdit={onEdit} />
        ))}
      </Card>
    </section>
  );
}

/** The inner content of a timesheet row — job, customer/code, note, hours. */
function EntryBody({ e }: { e: HistoryEntry }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{e.jobName || "—"}</span>
        {(e.customer || e.costCode) && (
          <span className="block truncate text-xs text-neutral-500">
            {[e.customer, [e.costCode, e.costItemName].filter(Boolean).join(" — ")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        {e.notes && <span className="block truncate text-xs text-neutral-400 lg:whitespace-normal lg:line-clamp-2">{e.notes}</span>}
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-[15px] font-bold tabular-nums">
          {e.open ? "running" : fmtMinutes(e.minutes) || "0m"}
        </span>
        <span className="block text-xs text-neutral-500 tabular-nums">
          {fmt12h(e.startTime)} – {e.endTime ? fmt12h(e.endTime) : "…"}
        </span>
      </span>
    </>
  );
}

/**
 * A timesheet row. A CLOSED entry taps into the companion editor (openEdit) so
 * the crew member can fix its time/job/cost/note on the phone instead of being
 * bounced to JobTread. A still-RUNNING entry has no span to edit yet — it's
 * closed out from the Time clock tab — so it keeps the JobTread deep-link.
 */
function EntryRow({ e, onEdit }: { e: HistoryEntry; onEdit: (e: HistoryEntry) => void }) {
  const rowClass =
    "flex w-full items-start justify-between gap-3 border-b border-line-soft px-3 py-3 text-left last:border-b-0 lg:items-center lg:gap-6 lg:px-4";
  if (e.open) {
    return (
      <JtLink href={e.jtUrl} className={rowClass}>
        <EntryBody e={e} />
      </JtLink>
    );
  }
  return (
    <button type="button" onClick={() => onEdit(e)} className={`${rowClass} transition active:bg-accent/10`}>
      <EntryBody e={e} />
    </button>
  );
}
