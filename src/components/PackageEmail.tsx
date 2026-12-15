"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccess } from "@/components/AccessProvider";
import { Banner, Button, Dialog, Textarea } from "@/components/ui";
import { appendNoteLines, emailLinesForJob, firstLine, type Note } from "@/lib/notes";

/**
 * "Draft invoicing email" — POST /api/invoicing-summary/email, which saves the
 * month's Invoicing Package email as a Gmail draft with each job's tracking
 * sheet and JobTread invoice linked. A second run replaces that month's draft with the latest,
 * overwriting edits made in Gmail. One run at a time; the result stays until
 * the next run.
 *
 * `stale`: GET on the same route says the email would now read differently from
 * the draft (a bill, amount, coding, note or invoice changed). Checked when the
 * month opens, when the tab comes back after three minutes, and by `recheck()`.
 */
export function usePackageEmail(ym: string) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{
    draftUrl: string;
    updated: boolean;
    warnings: string[];
  } | null>(null);

  const [stale, setStale] = useState(false);
  const lastCheck = useRef(0);
  const recheck = useCallback(async () => {
    if (!ym) return;
    lastCheck.current = Date.now();
    try {
      const res = await fetch(`/api/invoicing-summary/email?ym=${encodeURIComponent(ym)}`);
      const j = await res.json();
      if (res.ok) setStale(j.stale === true);
    } catch {
      /* a failed check says nothing: leave the notice as it was */
    }
  }, [ym]);
  useEffect(() => {
    setStale(false);
    recheck();
  }, [recheck]);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheck.current > 180_000) recheck();
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [recheck]);

  const run = async () => {
    setRunning(true);
    setError("");
    setDone(null);
    try {
      const res = await fetch("/api/invoicing-summary/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ym }),
      });
      const j = await res.json();
      if (!res.ok || j.error) setError(j.error || `HTTP ${res.status}`);
      else {
        setDone(j);
        setStale(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setRunning(false);
    }
  };

  return { run, running, error, done, stale, recheck };
}

const STALE_TITLE =
  "Out of date: a bill, amount, coding, note or invoice has changed since the draft was made. Open this and press Draft email to recreate it.";

/** A small amber bug on the button's corner: the Gmail draft is out of date. */
function StaleDot({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span
      role="img"
      aria-label="Email out of date"
      title={STALE_TITLE}
      className="pointer-events-none absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold leading-none text-white"
    >
      !
    </span>
  );
}

/** The button, on the Package tab's action bar (moved from Tracking Sheets'
 *  all-jobs row 2026-10-18, so the package and its email sit together). */
export function PackageEmailButton({
  email,
  ym,
  onOpen,
  label = "Invoicing email",
}: {
  email: ReturnType<typeof usePackageEmail>;
  ym: string;
  /** The button's words; the Bookkeeper page says what the email is for. */
  label?: string;
  /** Opens the notes card; the card's own button runs the draft. */
  onOpen: () => void;
}) {
  const stale = email.stale && !email.running;
  return (
    <span className="relative inline-block">
      <Button
        variant="secondary"
        onClick={onOpen}
        disabled={email.running || !ym}
        title={`${stale ? STALE_TITLE + " " : ""}Opens the notes for each job. Save the notes, or draft the Invoicing Package email as a Gmail draft with each job's tracking sheet, Drive folder, per-job Invoicing Summary PDF (filed in its Drive folder) and invoices as links. A new draft replaces this month's draft.`}
      >
        {email.running ? "Drafting email…" : label}
      </Button>
      <StaleDot show={stale} />
    </span>
  );
}

export function PackageEmailResult({ email }: { email: ReturnType<typeof usePackageEmail> }) {
  if (!email.error && !email.done) return null;
  return (
    <div className="mb-3">
      {email.error && (
        <Banner tone="error" className="">
          Invoicing email: {email.error}
        </Banner>
      )}
      {email.done && (
        <Banner tone={email.done.warnings.length ? "warning" : "success"} className="">
          <a href={email.done.draftUrl} target="_blank" rel="noreferrer" className="font-semibold underline">
            Open the draft in Gmail ↗
          </a>{" "}
          · {email.done.updated ? "Updated this month's draft with the latest" : "New draft"} · Every PDF is a link.
          Nothing is sent until you send it.
          {email.done.warnings.map((w) => (
            <div key={w} className="mt-1 text-[12px]">
              {w}
            </div>
          ))}
        </Banner>
      )}
    </div>
  );
}

export interface NoteJob {
  jtJobId: string;
  jobLabel: string;
  customerLabel: string;
  invoiceNumber: string;
  /** Every invoice for the month (a $0 warranty record can sit beside the
   *  normal one). Absent on an older payload; `invoiceNumber` stands in. */
  invoices?: { number: string; warranty?: boolean }[];
  note: string;
}

/** "invoice #134 + warranty #130", or the primary's number on an older payload. */
function invoiceLabel(j: NoteJob): string {
  const list = j.invoices?.length ? j.invoices : j.invoiceNumber ? [{ number: j.invoiceNumber }] : [];
  return list
    .map((i) => `${"warranty" in i && i.warranty ? "warranty" : "invoice"} #${i.number}`)
    .join(" + ");
}

/**
 * The notes card: one text box per job in the email. A note is the line under
 * that job in the email, and it is the same note the job's "Edit for the email"
 * panel holds — saved to the month's sheet, so it stays for the next edit and
 * the next draft. Each box saves on blur. "Save" waits for every save to land,
 * then closes. "Draft email" waits the same way first, because Apps Script
 * reads the notes when it builds the draft. `jobs` is null while the caller
 * still reads the month, so the card opens at once.
 *
 * Under each box: that job's notes for the month from the Jobs page (job and
 * bill notes, /api/notes) and "Add to note", which adds the ones the box does
 * not hold yet and saves (owner, 2026-11-14). Hidden without the jobs-hub view.
 */
export function PackageEmailNotes({
  ym,
  jobs,
  running,
  onPatch,
  onSave,
  onDraft,
  onClose,
  loadError,
}: {
  /** The billing month, YYYY-MM — whose Jobs page notes to show. */
  ym: string;
  jobs: NoteJob[] | null;
  running: boolean;
  /** Set when the caller could not read the month's jobs. */
  loadError?: string;
  onPatch: (jobId: string, note: string) => void;
  /** Saves one job's note; resolves false when the save failed. */
  onSave: (jobId: string, note: string) => Promise<boolean>;
  onDraft: () => Promise<void> | void;
  onClose: () => void;
}) {
  const pending = useRef(new Set<Promise<boolean>>());
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "draft">("");

  // The month's Jobs page notes, every job. A failed read shows nothing.
  const canNotes = useAccess().can("jobs-hub");
  const [hubNotes, setHubNotes] = useState<Note[]>([]);
  useEffect(() => {
    if (!canNotes || !ym) return;
    let live = true;
    fetch(`/api/notes?ym=${encodeURIComponent(ym)}`, { cache: "no-store" })
      .then((r): Promise<{ notes?: Note[] }> => (r.ok ? r.json() : Promise.resolve({})))
      .then((b) => live && setHubNotes(Array.isArray(b.notes) ? b.notes : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [canNotes, ym]);

  const saveNote = (jobId: string, note: string) => {
    const p = onSave(jobId, note);
    pending.current.add(p);
    void p.finally(() => pending.current.delete(p));
  };

  /** Waits for every note save in flight; false when one failed. */
  const settle = async (kind: "save" | "draft") => {
    setBusy(kind);
    setFailed(false);
    const results = await Promise.all([...pending.current]);
    if (results.includes(false)) {
      setFailed(true);
      setBusy("");
      return false;
    }
    return true;
  };

  const save = async () => {
    if (!(await settle("save"))) return;
    setBusy("");
    onClose();
  };

  const draft = async () => {
    if (!(await settle("draft"))) return;
    await onDraft();
    setBusy("");
  };

  const locked = !!busy || running;
  const ready = jobs !== null;

  // Invoiced jobs first, the order the email lists them in.
  const ordered = jobs ? [...jobs.filter((j) => invoiceLabel(j)), ...jobs.filter((j) => !invoiceLabel(j))] : [];

  return (
    <Dialog
      onClose={onClose}
      busy={locked}
      size="lg"
      title="Notes for the invoicing email"
      description="A note prints as the last line under its job. Leave a box empty for no note. Save keeps the notes without drafting."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={locked}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={save} disabled={locked || !ready}>
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
          <Button onClick={draft} disabled={locked || !ready}>
            {busy === "draft" || running ? "Drafting email…" : "Draft email"}
          </Button>
        </>
      }
    >
      {failed && (
        <Banner tone="error" className="mb-3">
          A note did not save. Fix it and press Save or Draft email again.
        </Banner>
      )}
      {loadError && (
        <Banner tone="error" className="mb-3">
          {loadError}
        </Banner>
      )}
      {!ready && !loadError && <p className="text-[13px] text-neutral-500">Loading the month&apos;s jobs…</p>}
      {ready && ordered.length === 0 && (
        <p className="text-[13px] text-neutral-500">No jobs are included this month.</p>
      )}
      <div className="space-y-3">
        {ordered.map((j) => {
          const lines = emailLinesForJob(hubNotes, j.jtJobId);
          const added = appendNoteLines(j.note, lines) === j.note;
          return (
            <div key={j.jtJobId}>
              <label className="block">
                <span className="text-[13px] font-semibold">
                  {j.jobLabel} - {j.customerLabel}
                  {invoiceLabel(j) ? <span className="font-normal text-neutral-500"> · {invoiceLabel(j)}</span> : null}
                </span>
                <Textarea
                  rows={2}
                  value={j.note}
                  placeholder="Note"
                  onChange={(e) => onPatch(j.jtJobId, e.target.value)}
                  onBlur={(e) => saveNote(j.jtJobId, e.target.value)}
                  disabled={locked}
                />
              </label>
              {lines.length > 0 && (
                <div className="mt-1 flex items-start gap-2 text-[12px] text-neutral-500 dark:text-neutral-400">
                  <span className="min-w-0 flex-1">
                    Jobs page notes: {lines.map((l) => firstLine(l, 60)).join(" · ")}
                  </span>
                  <button
                    type="button"
                    disabled={locked || added}
                    onClick={() => {
                      const next = appendNoteLines(j.note, lines);
                      onPatch(j.jtJobId, next);
                      saveNote(j.jtJobId, next);
                    }}
                    className="shrink-0 font-semibold text-accent underline disabled:no-underline disabled:opacity-60"
                  >
                    {added ? "In the note" : "Add to note"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

/**
 * "Invoicing email" on its own — the same action as Invoice Status's button,
 * for a page that does not hold the month's job list. It opens the notes card
 * at once and reads the month inside it. Renders nothing without the
 * "invoicing-summary" view.
 */
export function DraftInvoicingEmail({ ym, className }: { ym: string; className?: string }) {
  const { can } = useAccess();
  const email = usePackageEmail(ym);
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<NoteJob[] | null>(null);
  const [loadError, setLoadError] = useState("");

  if (!can("invoicing-summary")) return null;

  const close = () => {
    setOpen(false);
    setJobs(null);
  };

  const show = async () => {
    setOpen(true);
    setJobs(null);
    setLoadError("");
    try {
      const res = await fetch(`/api/invoicing-summary/notes?ym=${encodeURIComponent(ym)}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setJobs(((body.jobs ?? []) as (NoteJob & { include: boolean })[]).filter((j) => j.include));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Could not read the month.");
    }
  };

  return (
    <div className={className}>
      {/* `w-full`: as wide as the wrapper, which a grid cell stretches. */}
      <span className="relative inline-block w-full">
        <Button
          variant="secondary"
          className="min-h-11 w-full"
          onClick={() => void show()}
          disabled={email.running || !ym}
          title={`${email.stale && !email.running ? STALE_TITLE + " " : ""}Opens the notes for each job. Save the notes, or draft the Invoicing Package email as a Gmail draft with each job's tracking sheet, Drive folder, per-job Invoicing Summary PDF (filed in its Drive folder) and invoices as links.`}
        >
          {email.running ? "Drafting email…" : "Invoicing Email"}
        </Button>
        <StaleDot show={email.stale && !email.running} />
      </span>
      <PackageEmailResult email={email} />
      {open && (
        <PackageEmailNotes
          ym={ym}
          jobs={jobs}
          loadError={loadError}
          running={email.running}
          onPatch={(id, note) => setJobs((js) => js && js.map((j) => (j.jtJobId === id ? { ...j, note } : j)))}
          onSave={async (id, note) => {
            try {
              const res = await fetch("/api/invoicing-summary", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ op: "save", ym, jobId: id, note }),
              });
              return res.ok;
            } catch {
              return false;
            }
          }}
          onDraft={async () => {
            await email.run();
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}
