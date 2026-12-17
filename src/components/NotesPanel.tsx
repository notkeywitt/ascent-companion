"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { AllBills, type PickedBill } from "@/app/trackingsheet/AllBills";
import { useAccess } from "@/components/AccessProvider";
import { Banner, Button, Dialog, Input, Loading, MetaLine, Segmented, Select, Textarea } from "@/components/ui";
import { billingMonths, monthLabel } from "@/lib/billingMonths";
import {
  billingYmForDate,
  changedFields,
  fieldLabel,
  BILLS_MAX,
  groupByBillingMonth,
  type Note,
  type NoteBill,
  type NoteEdit,
  type NoteFields,
} from "@/lib/notes";
import { money } from "@/lib/money";
import { ORG_TZ } from "@/lib/orgTime";

/**
 * NOTES — the panel every "notes area" draws (src/lib/notes.ts).
 *
 * One component, many areas. An area says WHAT to show and the panel does the
 * rest: list, add, edit in place, history. Today's area is the Jobs page.
 *
 *   jobId set    → only that job's notes, newest first: the billing month
 *                  `ym` picked on the page, or all of them (a switch)
 *   jobId null   → the notes of billing month `ym`, every job, with each
 *                  note's job named
 *
 * A new area (a bill, a person, the Today page) passes its own filter here;
 * add the filter to GET /api/notes first.
 *
 * Notes are kept forever: no button here deletes one. A save changes the note
 * in place and the server appends the old version to its history, which the
 * "Edited N×" link opens.
 */

export interface NoteJob {
  id: string;
  label: string;
}

const caption =
  "text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400";

/** "2026-10-19" → "Oct 19, 2026". */
function dayLabel(d: string): string {
  const t = Date.parse(`${d}T12:00:00Z`);
  return Number.isNaN(t)
    ? d
    : new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(new Date(t));
}

/** An ISO instant → "Oct 19, 2026, 3:42 PM" in the org's zone. */
function stampLabel(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t)
    ? iso
    : new Intl.DateTimeFormat("en-US", {
        timeZone: ORG_TZ,
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(t));
}

const todayYmd = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TZ }).format(new Date());

/** A request from outside the panel: a bill row's Add Note / Note link. */
export interface NoteRequest {
  /** A new nonce asks again for the same thing. */
  nonce: number;
  /** "add": open the add form with this bill linked. "show": go to this note. */
  kind: "add" | "show";
  bill?: NoteBill;
  noteId?: number;
}

export function NotesPanel({
  jobId,
  jobLabel,
  ym,
  jobs,
  hideHeading = false,
  hideAdd = false,
  phoneCompactEmpty = false,
  inlineEmpty = false,
  onOpenBill,
  onNotes,
  request,
  className = "",
}: {
  /** Told each time the list loads or changes, so the page can mark which bills have a note. */
  onNotes?: (notes: Note[]) => void;
  /** Scroll to the panel and open the add form, or go to one note. */
  request?: NoteRequest | null;
  /** Open a linked bill where the page can show it. Return false to fall back
   *  to the bill's own page in a new tab. */
  onOpenBill?: (note: Note, bill: NoteBill) => boolean;
  /** Drop the job or month name after "Notes" — the card around it already says it. */
  hideHeading?: boolean;
  /** No floating Add note button: the page has its own (the Jobs page's Tools card). */
  hideAdd?: boolean;
  /** Phone only (the Jobs page's job card): with no notes, the panel is one
   *  row — Notes, the month switch and Add note — not a tall empty box. */
  phoneCompactEmpty?: boolean;
  /** Empty, the whole panel is one line of text (the Jobs page's all-jobs view); it grows once there are notes. */
  inlineEmpty?: boolean;
  /** The picked job, or null for the all-jobs view. */
  jobId: string | null;
  jobLabel?: string;
  /** The billing month on the page: the all-jobs view shows it, and a job's
   *  notes start on it (owner, 2026-12-01). */
  ym: string;
  /** Jobs a new note can be tagged with while no job is picked. */
  jobs: NoteJob[];
  className?: string;
}) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  /** A job's notes: the page's billing month, or every month. */
  const [span, setSpan] = useState<"month" | "all">("month");
  const monthOnly = !!jobId && !!ym && span === "month";
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  /** The header row: the add form floats from its foot. */
  const headRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  /** Bills the add form starts with (set by a bill row's Add Note link). */
  const [addBills, setAddBills] = useState<NoteBill[]>([]);
  const [flashId, setFlashId] = useState<number | null>(null);
  const requestDone = useRef(0);

  useEffect(() => {
    if (notes) onNotes?.(notes);
    // onNotes is the page's setter; the list is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  // A bill row asked for the panel: scroll it into view, then open the form or
  // flash the note. A "show" waits for the list to load.
  useEffect(() => {
    if (!request || requestDone.current === request.nonce) return;
    if (request.kind === "add") {
      requestDone.current = request.nonce;
      setAddBills(request.bill ? [request.bill] : []);
      setEditingId(null);
      setAdding(true);
      headRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (notes === null) return;
    requestDone.current = request.nonce;
    const el = document.getElementById(`note-${request.noteId}`);
    (el ?? headRef.current)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlashId(request.noteId ?? null);
    const t = window.setTimeout(() => setFlashId(null), 2000);
    return () => window.clearTimeout(t);
  }, [request, notes]);

  const load = useCallback(async () => {
    const qs = jobId
      ? `jobId=${encodeURIComponent(jobId)}${monthOnly ? `&ym=${encodeURIComponent(ym)}` : ""}`
      : ym
        ? `ym=${encodeURIComponent(ym)}`
        : "";
    if (!jobId && !ym) return;
    try {
      const r = await fetch(`/api/notes?${qs}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not load notes.");
      setNotes(d.notes);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load notes.");
      setNotes((cur) => cur ?? []);
    }
  }, [jobId, ym, monthOnly]);

  // A new job or month is a new list: clear first so the last one never shows.
  useEffect(() => {
    setNotes(null);
    setAdding(false);
    setEditingId(null);
    void load();
  }, [load]);

  const replace = (n: Note) => {
    setNotes((cur) => (cur ?? []).map((x) => (x.id === n.id ? n : x)));
  };
  // A save can move a note out of this list (another job, another month).
  const saved = (n: Note) => {
    const stays = jobId ? n.jobId === jobId && (!monthOnly || n.billingYm === ym) : n.billingYm === ym;
    setNotes((cur) =>
      stays ? (cur ?? []).map((x) => (x.id === n.id ? n : x)) : (cur ?? []).filter((x) => x.id !== n.id),
    );
    setEditingId(null);
  };

  const heading = jobId ? (jobLabel ?? "This job") : monthLabel(ym);
  /** Empty, and the page asked for one row on a phone: the classes below are `max-pad:` only. */
  const oneRow = phoneCompactEmpty && notes !== null && notes.length === 0 && !adding && !error;
  const inline = inlineEmpty && notes !== null && notes.length === 0 && !adding && !error;
  const openAdd = () => {
    setAddBills([]);
    setAdding(true);
  };

  return (
    <div className={`relative flex min-h-0 min-w-0 flex-col gap-2 ${className} ${oneRow ? "max-pad:!min-h-0" : ""} ${inline ? "!min-h-0" : ""}`}>
      <div ref={headRef} className="flex shrink-0 items-center gap-3">
        <div className="min-w-0 truncate">
          <span className={caption}>Notes</span>
          {inline && (
            <span className="ml-2 text-[13px] text-neutral-500 dark:text-neutral-400">
              No notes in this billing month yet.
            </span>
          )}
          {!hideHeading && (
            <span className="ml-2 text-[12px] text-neutral-500 dark:text-neutral-400">{heading}</span>
          )}
        </div>
        {jobId && ym && (
          <Segmented
            label="Which notes to show"
            className="ml-auto"
            value={span}
            onChange={setSpan}
            options={[
              {
                value: "month",
                label: phoneCompactEmpty ? (
                  <>
                    <span className="pad:hidden">{monthLabel(ym).replace(/ \d{4}$/, "").slice(0, 3)}</span>
                    <span className="max-pad:hidden">{monthLabel(ym)}</span>
                  </>
                ) : (
                  monthLabel(ym)
                ),
              },
              {
                value: "all",
                label: phoneCompactEmpty ? (
                  <>
                    <span className="pad:hidden">All</span>
                    <span className="max-pad:hidden">All months</span>
                  </>
                ) : (
                  "All months"
                ),
              },
            ]}
          />
        )}
        {oneRow && !hideAdd && (
          <Button size="xs" variant="secondary" className="shrink-0 pad:hidden" onClick={openAdd}>
            + Add note
          </Button>
        )}
      </div>

      <div className={`no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto pb-10 ${oneRow ? "max-pad:hidden" : ""} ${inline ? "hidden" : ""}`}>
        {error && <Banner tone="error">{error}</Banner>}

        {adding && (
          <FloatingBelow anchor={headRef} onClose={() => setAdding(false)}>
          <NoteForm
            initial={{
              body: "",
              jobId: jobId ?? "",
              jobLabel: jobId ? (jobLabel ?? "") : "",
              noteDate: todayYmd(),
              billingYm: (!jobId || monthOnly) && ym ? ym : billingYmForDate(todayYmd()),
              involves: [],
              bills: addBills,
            }}
            jobs={jobId ? [] : jobs}
            submitLabel="Save note"
            onCancel={() => setAdding(false)}
            onSubmit={async (f) => {
              const r = await fetch("/api/notes", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(f),
              });
              const d = await r.json();
              if (!r.ok) return d.error ?? "Could not save the note.";
              setAdding(false);
              await load();
              return "";
            }}
          />
          </FloatingBelow>
        )}

        {notes === null ? (
          <Loading />
        ) : notes.length === 0 && !adding ? (
          <p className="py-4 text-center text-[13px] text-neutral-500">
            {monthOnly
              ? `No notes on this job in ${monthLabel(ym)}.`
              : jobId
                ? "No notes on this job yet."
                : "No notes in this billing month yet."}
          </p>
        ) : jobId ? (
          <ul className="divide-y divide-line-soft">
            {notes.map((n) => (
              <NoteRow
                key={n.id}
                note={n}
                showJob={false}
                editing={editingId === n.id}
                flash={flashId === n.id}
                jobs={jobs}
                onEdit={() => setEditingId(n.id)}
                onDone={() => setEditingId(null)}
                onChanged={replace}
                onOpenBill={onOpenBill}
                onSaved={saved}
              />
            ))}
          </ul>
        ) : (
          // All jobs: the month's notes, grouped by billing month. The fetch
          // is one month, so there is one group — and the grouping already
          // holds when a later area asks for several months at once.
          groupByBillingMonth(notes).map((g) => (
            <section key={g.ym}>
              <ul className="divide-y divide-line-soft">
                {g.notes.map((n) => (
                  <NoteRow
                    key={n.id}
                    note={n}
                    showJob
                    editing={editingId === n.id}
                    flash={flashId === n.id}
                    jobs={jobs}
                    onEdit={() => setEditingId(n.id)}
                    onDone={() => setEditingId(null)}
                    onChanged={replace}
                onOpenBill={onOpenBill}
                    onSaved={saved}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      {/* Floats over the foot of the notes, so it is always in reach. */}
      {!adding && !hideAdd && (
        <Button
          size="xs"
          variant="outline"
          className={`absolute bottom-1 right-1 z-10 bg-white shadow-md dark:bg-ink-raised ${oneRow ? "max-pad:hidden" : ""}`}
          onClick={openAdd}
        >
          Add note
        </Button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- one note */

function NoteRow({
  note,
  showJob,
  editing,
  flash,
  jobs,
  onEdit,
  onDone,
  onChanged,
  onSaved,
  onOpenBill,
}: {
  onOpenBill?: (note: Note, bill: NoteBill) => boolean;
  note: Note;
  showJob: boolean;
  editing: boolean;
  /** Lit for a moment after a bill row's Note link points here. */
  flash?: boolean;
  jobs: NoteJob[];
  onEdit: () => void;
  onDone: () => void;
  /** The note changed under the editor: show its new text, keep the form open. */
  onChanged: (n: Note) => void;
  onSaved: (n: Note) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);

  if (editing) {
    return (
      <li id={`note-${note.id}`} className="py-2">
        <NoteForm
          initial={note}
          jobs={jobs}
          submitLabel="Save changes"
          onCancel={onDone}
          onSubmit={async (f) => {
            const r = await fetch("/api/notes", {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...f, id: note.id, updatedAt: note.updatedAt }),
            });
            const d = await r.json();
            // Saved by someone else meanwhile: take their version as the base
            // (the form keeps the writer's text) and ask for a second save.
            if (r.status === 409 && d.note) onChanged(d.note);
            if (!r.ok) return d.error ?? "Could not save the change.";
            onSaved(d.note);
            return "";
          }}
        />
      </li>
    );
  }

  return (
    <li
      id={`note-${note.id}`}
      className={`group py-2 transition-colors duration-700 ${flash ? "bg-accent/10" : ""}`}
    >
      {note.bills.length > 0 && (
        <div className="flex flex-col items-start gap-1.5">
          {note.bills.map((b) => (
            <a
              key={b.docId}
              href={`/bill/${b.docId}`}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => {
                // A plain click opens it on this page; a modified click keeps
                // the browser's own new-tab behaviour.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                if (onOpenBill?.(note, b)) e.preventDefault();
              }}
              title="Open the bill"
              className="max-w-full truncate rounded-pill border border-line px-2.5 py-0.5 text-[12px] hover:border-accent hover:text-accent"
            >
              {b.label || "Bill"}
            </a>
          ))}
        </div>
      )}
      <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-snug">{note.body}</p>
      <div className="mt-1 flex items-start justify-between gap-2">
        <MetaLine
          items={[
            dayLabel(note.noteDate),
            showJob && (note.jobLabel || "No job"),
            `Bills in ${monthLabel(note.billingYm)}`,
            note.authorName || note.authorEmail || "Unknown",
            note.involves.length > 0 && `Involves ${note.involves.join(", ")}`,
          ]}
        />
        <span className="flex shrink-0 items-center gap-3 text-[12px]">
          {note.editCount > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              className="text-neutral-500 hover:text-accent dark:text-neutral-400"
            >
              Edited {note.editCount}×
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            className="font-semibold text-neutral-500 hover:text-accent dark:text-neutral-400"
          >
            Edit
          </button>
        </span>
      </div>
      {showHistory && <NoteHistory noteId={note.id} editCount={note.editCount} />}
    </li>
  );
}

/* ------------------------------------------------------------- edit history */

function NoteHistory({ noteId, editCount }: { noteId: number; editCount: number }) {
  const [edits, setEdits] = useState<NoteEdit[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/notes?history=${noteId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.error) setError(d.error);
        else setEdits(d.edits);
      })
      .catch(() => !cancelled && setError("Could not load the history."));
    return () => {
      cancelled = true;
    };
  }, [noteId, editCount]);

  if (error) return <p className="mt-1 text-[12px] text-danger">{error}</p>;
  if (!edits) return <Loading />;
  return (
    <ol className="mt-2 space-y-2 border-l-2 border-line pl-3">
      {[...edits].reverse().map((e) => {
        const changed = changedFields(e.before, e.after);
        return (
          <li key={e.id} className="text-[12px]">
            <div className="text-neutral-500 dark:text-neutral-400">
              {stampLabel(e.editedAt)} · {e.editedByName || e.editedByEmail || "Unknown"}
            </div>
            {changed.map((k) => (
              <div key={k} className="mt-0.5">
                <span className="font-semibold">{fieldLabel(k)}: </span>
                <span className="text-neutral-500 line-through dark:text-neutral-400">
                  {show(k, e.before)}
                </span>
                <span> → </span>
                <span>{show(k, e.after)}</span>
              </div>
            ))}
          </li>
        );
      })}
    </ol>
  );
}

function show(k: keyof NoteFields, f: NoteFields): string {
  switch (k) {
    case "jobId":
      return f.jobLabel || (f.jobId ? f.jobId : "No job");
    case "noteDate":
      return dayLabel(f.noteDate);
    case "billingYm":
      return monthLabel(f.billingYm);
    case "involves":
      return f.involves.length ? f.involves.join(", ") : "No one";
    case "bills":
      return f.bills?.length ? f.bills.map((b) => b.label || b.docId).join("; ") : "No bills";
    default:
      return String(f[k as "body"]);
  }
}

/* --------------------------------------------------------------------- form */

function NoteForm({
  initial,
  jobs,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: NoteFields;
  /** Empty = the job is fixed (a job is picked); else the writer may choose. */
  jobs: NoteJob[];
  submitLabel: string;
  onCancel: () => void;
  /** Returns an error message, or "" when saved. */
  onSubmit: (f: NoteFields) => Promise<string>;
}) {
  const [body, setBody] = useState(initial.body);
  const [jobId, setJobId] = useState(initial.jobId);
  const [noteDate, setNoteDate] = useState(initial.noteDate);
  const [billingYm, setBillingYm] = useState(initial.billingYm);
  // The billing month follows the date until the writer sets it themselves.
  const [ymTouched, setYmTouched] = useState(false);
  const [bills, setBills] = useState<NoteBill[]>(initial.bills ?? []);
  const canLinkBills = useAccess().can("recode");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const months = useMemo(() => {
    const list = billingMonths(24);
    return list.some((m) => m.value === billingYm)
      ? list
      : [...list, { value: billingYm, label: monthLabel(billingYm) }].sort((a, b) =>
          b.value.localeCompare(a.value),
        );
  }, [billingYm]);

  const submit = async () => {
    setBusy(true);
    setError("");
    const job = jobs.find((j) => j.id === jobId);
    const msg = await onSubmit({
      body,
      jobId,
      jobLabel: job?.label ?? (jobId === initial.jobId ? initial.jobLabel : ""),
      noteDate,
      billingYm,
      involves: initial.involves,
      bills,
    });
    setBusy(false);
    if (msg) setError(msg);
  };

  return (
    <div className="space-y-2 rounded-control border border-line bg-white p-3 dark:bg-ink-raised">
      <div
        role="separator"
        aria-label="Drag to resize the note box"
        className="-mt-1 flex h-4 cursor-ns-resize touch-none items-center justify-center"
        onPointerDown={(e) => {
          const box = e.currentTarget.nextElementSibling as HTMLTextAreaElement | null;
          if (!box) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const y0 = e.clientY;
          const h0 = box.offsetHeight;
          const move = (m: PointerEvent) => {
            box.style.height = `${Math.max(60, h0 + y0 - m.clientY)}px`;
          };
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      >
        <span className="h-1 w-10 rounded-pill bg-neutral-300 dark:bg-neutral-600" />
      </div>
      <Textarea
        autoFocus
        className="resize-none"
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="What happened, was decided or needs remembering?"
        aria-label="Note"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0">
          <span className={caption}>Date</span>
          <Input
            type="date"
            value={noteDate}
            onChange={(e) => {
              setNoteDate(e.target.value);
              if (!ymTouched && e.target.value) setBillingYm(billingYmForDate(e.target.value));
            }}
          />
        </label>
        <label className="min-w-0">
          <span className={caption}>Billing month</span>
          <Select
            value={billingYm}
            onChange={(e) => {
              setBillingYm(e.target.value);
              setYmTouched(true);
            }}
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {jobs.length > 0 && (
        <label className="block">
          <span className={caption}>Job</span>
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)}>
            <option value="">No job</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      {/* Bills carry their cost: the picker is a Tracking Sheets read (field has none). */}
      {canLinkBills && <BillPicker jobId={jobId} ym={billingYm} bills={bills} onChange={setBills} />}
      {error && <Banner tone="error">{error}</Banner>}
      <div className="flex justify-end gap-2">
        <Button size="xs" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button size="xs" onClick={submit} disabled={busy || !body.trim()}>
          {busy ? "Saving…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- bill picker */

/**
 * Link a note to bills: the chosen ones as removable pills, and a pop-up that
 * holds the Tracking Sheet's own month bill list (AllBills in pick mode) for
 * the note's billing month — narrowed to its job when it has one. A tap on a
 * bill links or unlinks it. The note keeps the document id and a label.
 */
function BillPicker({
  jobId,
  ym,
  bills,
  onChange,
}: {
  jobId: string;
  ym: string;
  bills: NoteBill[];
  onChange: (b: NoteBill[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const picked = useMemo(() => new Set(bills.map((b) => b.docId)), [bills]);
  const toggle = (b: PickedBill) => {
    if (picked.has(b.id)) return onChange(bills.filter((x) => x.docId !== b.id));
    if (bills.length >= BILLS_MAX) return;
    onChange([
      ...bills,
      { docId: b.id, label: `${b.vendor || "Bill"} · ${money(b.cost)}`, ...(b.jobId ? { jobId: b.jobId } : {}) },
    ]);
  };
  return (
    <div>
      <span className={caption}>Bills</span>
      {bills.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1.5">
          {bills.map((b) => (
            <button
              key={b.docId}
              type="button"
              onClick={() => onChange(bills.filter((x) => x.docId !== b.docId))}
              title="Remove"
              className="rounded-pill border border-line px-2.5 py-0.5 text-[12px] hover:border-danger hover:text-danger"
            >
              {b.label || "Bill"} ×
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block text-[12px] font-semibold text-neutral-500 hover:text-accent dark:text-neutral-400"
      >
        + Link bills
      </button>
      {open && (
        <Dialog
          onClose={() => setOpen(false)}
          size="xl"
          title={`Link bills · ${monthLabel(ym)}`}
          description={
            jobId
              ? "This job's bills for the billing month. Tap a bill to link or unlink it."
              : "Every job's bills for the billing month. Tap a bill to link or unlink it."
          }
          footer={
            <Button size="sm" onClick={() => setOpen(false)}>
              Done{bills.length > 0 ? ` (${bills.length} linked)` : ""}
            </Button>
          }
        >
          <AllBills
            ym={ym}
            pick={{ endpoint: "/api/notes/month-bills", jobId: jobId || undefined, picked, onToggle: toggle }}
          />
        </Dialog>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ floating form */

/**
 * The add form floats over the page from the foot of the Notes header, as wide
 * as the panel, and runs past the card's bottom edge instead of scrolling
 * inside it (owner, 2026-11-06). A portal, because the Jobs page's card clips
 * what overflows it. Fixed to the header's place on screen, re-measured on any
 * scroll or resize (the page may scroll inside #app-shell, not the window).
 * Escape closes it, as Cancel does.
 */
function FloatingBelow({
  anchor,
  onClose,
  children,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (r) setBox({ top: r.bottom + 6, left: r.left, width: Math.max(r.width, 320) });
    };
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [anchor]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  if (!box) return null;
  // Kept inside the window's right edge when the panel is narrower than 320px.
  const left = Math.max(8, Math.min(box.left, window.innerWidth - box.width - 8));
  return createPortal(
    <div
      className="fixed z-40 rounded-control shadow-xl"
      style={{ top: box.top, left, width: box.width }}
    >
      {children}
    </div>,
    document.body,
  );
}
