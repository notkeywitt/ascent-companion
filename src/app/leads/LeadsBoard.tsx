"use client";

/**
 * Leads — every JobTread customer sitting at Status = "New Lead", PLUS the leads
 * logged here without JobTread, with the Companion's own follow-up tracking on
 * top of both.
 *
 * The point of the page is that a lead cannot go quiet unnoticed. Two signals
 * do that work, and they are what the list sorts by:
 *   • OVERDUE — the lead has a next action whose date has passed (or, worse, no
 *     next action committed at all).
 *   • STALE — days since we last logged a touch (or, with no touch ever, days
 *     since the lead arrived). Amber past 7 days, red past 14.
 *
 * TWO KINDS OF LEAD, one list. A JobTread lead is a mirror: JobTread owns who is
 * a lead, moving someone out of the pipeline is a Status edit there, and this
 * page never writes to it. A LOCAL lead ("New lead" button) is the Companion's
 * own — the website intake form filled in for someone who phoned instead — and
 * lives only here until someone pushes it across, which is the one action on this
 * page that writes to JobTread (it creates the customer, and from then on the
 * lead is a JobTread lead like any other).
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import {
  Banner,
  Button,
  Card,
  CardSkeletonList,
  Chip,
  EmptyState,
  Input,
  Label,
  PageHeader,
  SectionHeading,
  Segmented,
  Select,
  SplitView,
} from "@/components/ui";
import type { InquiryFields } from "@/lib/leadInquiry";
import {
  LEAD_QUIET_DEFAULTS,
  LEAD_QUIET_MAX,
  fmtDate,
  normalizeThresholds,
  type LeadQuietThresholds,
} from "@/lib/leadBoard";

import { useAccess } from "@/components/AccessProvider";
import { CustomerPanel } from "@/app/clients/CustomerPanel";
import { JobPanel } from "@/app/clients/JobPanel";
import type { ClientDirectory, DirectoryCustomer } from "@/app/clients/types";
import { LeadIntakeForm } from "./LeadIntakeForm";
import { LeadDetail } from "./LeadDetail";
import {
  SORTS,
  buildLeadsEmail,
  derive,
  needsReview,
  printLeads,
  staleTone,
  stageLabel,
  type Derived,
  type Lead,
  type SortMode,
  type Tracking,
} from "./leadsModel";


/* -------------------------------------------------------------------- page */

export function LeadsBoard({ embedded = false }: { embedded?: boolean } = {}) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  /* The lead archive: leads marked "Not qualified". They leave the board and the
     home panel, and stay here for our records. */
  // All = open + complete leads + every other JobTread customer; Leads = open
  // leads; Complete = the archive (Not qualified / Not converted).
  const { can } = useAccess();
  const [mode, setMode] = useState<"all" | "leads" | "complete">("leads");
  const archive = mode === "complete";
  const [customers, setCustomers] = useState<DirectoryCustomer[]>([]);
  const [openJobId, setOpenJobId] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("attention");
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [scanErr, setScanErr] = useState("");
  const [draftNote, setDraftNote] = useState<{ tone: "info" | "warning"; text: string } | null>(
    null,
  );
  /* The org's amber/red thresholds. They arrive with the leads in the same
     fetch, so the chips are never painted with the wrong bands first. */
  const [thresholds, setThresholds] = useState<LeadQuietThresholds>(LEAD_QUIET_DEFAULTS);
  /* The lead named in the URL fragment, until we have scrolled to it. Separate
     from `openId` because openId survives (the card stays open) while this is
     cleared the moment the scroll happens — otherwise every later reload would
     yank the page back to it. */
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const all = mode === "all";
      const [res, doneRes, dirRes] = await Promise.all([
        fetch(archive ? "/api/leads?archived=1" : "/api/leads"),
        all ? fetch("/api/leads?archived=1") : null,
        all && can("clients") ? fetch("/api/clients") : null,
      ]);
      const json = await res.json();
      if (!res.ok) setError(json.error ?? "Failed to load leads");
      else {
        const done = doneRes ? await doneRes.json() : null;
        setLeads([...(json.leads ?? []), ...(done?.leads ?? [])]);
        if (json.quiet) setThresholds(normalizeThresholds(json.quiet));
      }
      const dir: (ClientDirectory & { error?: string }) | null = dirRes ? await dirRes.json() : null;
      setCustomers(dir && !dir.error ? (dir.customers ?? []) : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setLoading(false);
    }
  }, [mode, archive, can]);

  /**
   * File any website form submission that isn't on the board yet.
   *
   * Runs once when the page opens, and again on Refresh — the ingest is keyed on
   * the Gmail message id, so scanning repeatedly is free and can't duplicate a
   * lead. An automatic scan stays SILENT on failure (a mailbox blip must not put
   * an error across a board that is otherwise working); a scan the user asked
   * for reports what went wrong.
   */
  const scan = useCallback(
    async (manual = false) => {
      setScanning(true);
      if (manual) setScanNote("");
      try {
        const res = await fetch("/api/leads/ingest", { method: "POST" });
        const json = await res.json();
        if (!res.ok) {
          if (manual) setScanErr(json.error ?? "Could not check the website inbox");
          return;
        }
        setScanErr("");
        // Tagging the emails is the cosmetic half — the leads are filed either
        // way — so a tagging failure is a footnote on the note, never an error.
        const tagNote = json.tagError ? " Couldn't tag the emails in Gmail." : "";
        if (json.added > 0) {
          const what = json.added === 1 ? "inquiry" : "inquiries";
          const who = json.names?.length ? `: ${json.names.join(", ")}` : "";
          setScanNote(`${json.added} new website ${what}${who}.${tagNote}`);
          await load();
        } else if (manual) {
          setScanNote(`No new website inquiries.${tagNote}`);
        }
      } catch (e) {
        if (manual) setScanErr(e instanceof Error ? e.message : "Network error");
      } finally {
        setScanning(false);
      }
    },
    [load],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    void scan();
  }, [scan]);

  /* Open the lead named in the URL fragment — the home page's Leads panel links
     each card to /leads#<id>. Read from location.hash rather than a query
     parameter on purpose: useSearchParams would need this whole page wrapped in
     a Suspense boundary, and the fragment costs nothing.
     The filters are per-visit state that start at "all", so arriving here always
     starts with nothing hidden — there is no filter to clear. */
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.replace(/^#/, "")).trim();
    if (!id) return;
    setOpenId(id);
    setPendingScroll(id);
  }, []);

  /* Scroll the deep-linked lead into view, ONCE, after the board has rendered
     it. Native hash scrolling can't do this: the element does not exist at
     first paint, because the list arrives from /api/leads. `scroll-below-header`
     is what stops it landing under the sticky header. */
  useEffect(() => {
    if (!pendingScroll || loading) return;
    const el = document.getElementById(`lead-${pendingScroll}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setPendingScroll(null);
  }, [pendingScroll, loading, leads]);

  /** Merge a saved tracking row back into the list without a full reload. */
  const applyTracking = useCallback((accountId: string, tracking: Tracking) => {
    setLeads((prev) => prev.map((l) => (l.id === accountId ? { ...l, tracking } : l)));
  }, []);

  const rows = useMemo(() => {
    const withD = leads.map((l) => ({ lead: l, d: derive(l) }));
    // "attention" is the board's reason for being — most urgent first (default).
    // The date modes let the owner read the pipeline as a plain chronology
    // instead, which is also the order the drafted email comes out in.
    const created = (r: { lead: Lead }) =>
      Date.parse(`${(r.lead.createdAt || "").slice(0, 10)}T00:00:00Z`) || 0;
    if (sortMode === "newest") {
      withD.sort((a, b) => created(b) - created(a) || a.lead.name.localeCompare(b.lead.name));
    } else if (sortMode === "oldest") {
      withD.sort((a, b) => created(a) - created(b) || a.lead.name.localeCompare(b.lead.name));
    } else {
      withD.sort((a, b) => b.d.rank - a.d.rank || a.lead.name.localeCompare(b.lead.name));
    }
    return withD;
  }, [leads, sortMode]);


  const visible = rows;
  // Customers that are not leads, for All.
  const otherCustomers = useMemo(() => {
    const ids = new Set(leads.map((l) => l.id));
    return customers.filter((c) => !c.archivedAt && !ids.has(c.id));
  }, [customers, leads]);

  /**
   * Copy the leads on screen as formatted text, ready to paste into an email.
   *
   * Deliberately NOT a Gmail/mailto link: those open unreliably on a phone (the
   * compose URL 400s past ~2k chars, and the OS handoff often fails), which is
   * the whole reason this is a plain copy. The office pastes the list into a new
   * message in whatever mail app they like. Copies exactly what's VISIBLE, in the
   * current filter and sort.
   */
  const copyEmailText = useCallback(async () => {
    if (visible.length === 0) return;
    const { body, html } = buildLeadsEmail(visible);
    const ok = () =>
      setDraftNote({
        tone: "info",
        text: "Leads copied — paste them into a new email (long-press → Paste on a phone, ⌘/Ctrl-V on a computer).",
      });
    try {
      // Copy BOTH rich HTML (email becomes a clickable link) and plain text
      // (the fallback when pasting into a plain box). Older browsers without the
      // richer write()/ClipboardItem API fall back to plain text only.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([body], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(body);
      }
      ok();
    } catch {
      try {
        await navigator.clipboard.writeText(body); // rich copy blocked — plain still works
        ok();
      } catch {
        setDraftNote({
          tone: "warning",
          text: "Couldn’t reach the clipboard. Try again, or select the leads on screen and copy them by hand.",
        });
      }
    }
  }, [visible]);

  /** Open the printable leads sheet (Save-as-PDF), same styling as the invoice
   *  summary. Prints exactly what's visible, in the current filter/sort. */
  const printLeadsPdf = useCallback(() => {
    if (visible.length === 0) return;
    printLeads(visible);
  }, [visible]);

  /** Log a brand-new lead. Companion-only — nothing reaches JobTread here. */
  const createLead = useCallback(
    async (fields: InquiryFields): Promise<string | null> => {
      try {
        const res = await fetch("/api/leads/inquiries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fields),
        });
        const json = await res.json();
        if (!res.ok) return json.error ?? "Could not save that lead";
        setAdding(false);
        await load();
        // Open the new lead so its next action can be set straight away.
        if (json.inquiry?.id) setOpenId(json.inquiry.id);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : "Network error";
      }
    },
    [load],
  );

  const openLead = openId ? visible.find(({ lead }) => lead.id === openId) : undefined;
  const openCustomer = openId && !openLead ? otherCustomers.find((c) => c.id === openId) : undefined;

  // Where Customers.tsx wants the buttons. Found after mount: the slot is
  // drawn by the parent's header.
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (embedded) setActionSlot(document.getElementById("customers-actions"));
  }, [embedded]);

  const actionButtons = (
<div className="flex items-center gap-2">
      <Button size="sm" onClick={() => setAdding((v) => !v)}>
        {adding ? "Close" : "New lead"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        title="Reload the board and check the office inbox for new website inquiries"
        onClick={() => {
          void load();
          void scan(true);
        }}
        disabled={loading || scanning}
      >
        {scanning ? "Checking…" : "Refresh"}
      </Button>
    </div>
  );

  return (
    <Wrap embedded={embedded}>
      {embedded ? (
        // The page header (Customers.tsx) owns the top right corner; the
        // buttons are drawn there.
        <>
          <span className="sr-only">Customers</span>
          {actionSlot && createPortal(actionButtons, actionSlot)}
        </>
      ) : (
        <PageHeader
          title={mode === "complete" ? "Complete" : mode === "all" ? "Customers" : "Leads"}
          description='Customers marked "New Lead" in JobTread, plus leads logged here, sorted by who needs attention first.'
          actions={actionButtons}
        />
      )}

      {scanNote && (
        <Banner tone="info" className="mb-4">
          {scanNote}
        </Banner>
      )}
      {scanErr && (
        <Banner tone="warning" className="mb-4">
          Couldn&apos;t check the website inbox: {scanErr}
        </Banner>
      )}
      {draftNote && (
        <Banner tone={draftNote.tone} className="mb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{draftNote.text}</span>
            {draftNote.tone === "warning" && (
              <Button size="sm" variant="outline" onClick={() => void copyEmailText()}>
                Try again
              </Button>
            )}
          </div>
        </Banner>
      )}

      {adding && (
        <Card className="mb-4">
          <SectionHeading className="mb-3">Log a new lead</SectionHeading>
          <p className="mb-3 text-xs text-neutral-500">
            The same questions as the website inquiry form. Saved here only — use “Push to
            JobTread” on the lead once it&apos;s worth a customer record.
          </p>
          <LeadIntakeForm onSave={createLead} onCancel={() => setAdding(false)} />
        </Card>
      )}

      {error && (
        <Banner tone="error" className="mb-4">
          {error}
        </Banner>
      )}

      <SplitView
        onClose={() => {
          setOpenId(null);
          setOpenJobId(null);
        }}
        backLabel="Back to the list"
        empty="Pick a customer to see its details."
        detail={
          (openCustomer && (
            <div className="space-y-4">
              {openJobId ? (
                <>
                  <button
                    type="button"
                    onClick={() => setOpenJobId(null)}
                    className="text-sm font-semibold text-accent hover:underline"
                  >
                    ‹ Back to {openCustomer.name}
                  </button>
                  <JobPanel jobId={openJobId} tag={null} onRenamed={() => void load()} />
                </>
              ) : (
                <>
                  <SectionHeading>{openCustomer.name}</SectionHeading>
                  <CustomerPanel
                    key={openCustomer.id}
                    accountId={openCustomer.id}
                    jobs={openCustomer.jobs}
                    onOpenJob={setOpenJobId}
                    onSaved={() => void load()}
                  />
                </>
              )}
            </div>
          )) ||
          (openLead && (
            <div className="space-y-4">
              <SectionHeading>{openLead.lead.name}</SectionHeading>
              <Card className="p-0">
                <LeadDetail
                  key={openLead.lead.id}
                  lead={openLead.lead}
                  onTracking={(t) => applyTracking(openLead.lead.id, t)}
                  onChanged={() => void load()}
                />
              </Card>
            </div>
          ))
        }
        list={
          <div>
      <Segmented
        label="Show"
        className="mb-3"
        value={mode}
        onChange={(m) => {
          setOpenId(null);
          setOpenJobId(null);
          setMode(m);
        }}
        options={[
          ...(can("clients") ? [{ value: "all" as const, label: "All" }] : []),
          { value: "leads" as const, label: "Leads" },
          { value: "complete" as const, label: "Complete" },
        ]}
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Label htmlFor="lead-sort" className="mb-0 whitespace-nowrap">
            Sort
          </Label>
          <Select
            id="lead-sort"
            className="w-auto"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={printLeadsPdf}
            disabled={visible.length === 0}
            title="Open a printable PDF of the leads shown below, styled like the invoice summary"
          >
            PDF
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void copyEmailText()}
            disabled={visible.length === 0}
            title="Copy the leads shown below as text, to paste into an email"
          >
            Copy for email ({visible.length})
          </Button>
        </div>
      </div>

      {loading && leads.length === 0 ? (
        <CardSkeletonList rows={4} />
      ) : visible.length === 0 ? (
        <EmptyState>
          {archive
            ? "Nothing is complete yet. A lead marked Not qualified or Not converted lands here."
            : leads.length === 0
            ? 'No customers are marked "New Lead" in JobTread, and nothing has been logged here — use “New lead” to add one.'
            : "No leads."}
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {visible.map(({ lead, d }) => (
            // The id is what the deep-link scroll targets (/leads#<id> from the
            // home panel). Prefixed, because a bare JobTread id as a DOM id
            // would collide with the fragment the browser tries to jump to
            // itself before the list exists.
            <li key={lead.id} id={`lead-${lead.id}`} className="scroll-below-header">
              <LeadCard
                lead={lead}
                derived={d}
                thresholds={thresholds}
                open={openId === lead.id}
                onToggle={() => setOpenId(openId === lead.id ? null : lead.id)}
              />
            </li>
          ))}
        </ul>
      )}
      {mode === "all" && otherCustomers.length > 0 && (
        <ul className="mt-2 space-y-2">
          {otherCustomers.map((c) => (
            <li key={c.id}>
              <Card className={`p-0 ${openId === c.id ? "ring-2 ring-inset ring-accent/50" : ""}`}>
                <button
                  type="button"
                  aria-expanded={openId === c.id}
                  onClick={() => {
                    setOpenJobId(null);
                    setOpenId(openId === c.id ? null : c.id);
                  }}
                  className="w-full px-3 py-3 text-left"
                >
                  <div className="font-semibold">{c.name}</div>
                  <div className="text-xs text-neutral-500">
                    {[c.contactName, c.address].filter(Boolean).join(" · ")}
                  </div>
                </button>
              </Card>
            </li>
          ))}
        </ul>
      )}
          </div>
        }
      />
    </Wrap>
  );
}

/**
 * The two numbers behind every amber and red mark on a lead — here, and on the
 * home page's Leads panel. Org-wide, so this is the ONE place they are set.
 *
 * Folded away by default: it is a setting, not a daily control. The heading
 * carries the current pair so it can be read without opening it.
 */
function QuietThresholdEditor({
  thresholds,
  onSaved,
}: {
  thresholds: LeadQuietThresholds;
  onSaved: (t: LeadQuietThresholds) => void;
}) {
  const [open, setOpen] = useState(false);
  // Held as STRINGS while editing: a number input mid-edit is legitimately
  // empty ("" while you retype it), and forcing that through Number() every
  // keystroke fights the person typing. normalizeThresholds settles it on save.
  const [warn, setWarn] = useState(String(thresholds.warnDays));
  const [alert, setAlert] = useState(String(thresholds.alertDays));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");

  // Follow a value loaded (or changed) elsewhere, unless a save is in flight.
  useEffect(() => {
    setWarn(String(thresholds.warnDays));
    setAlert(String(thresholds.alertDays));
  }, [thresholds.warnDays, thresholds.alertDays]);

  async function save() {
    setSaving(true);
    setErr("");
    setNote("");
    try {
      const res = await fetch("/api/leads/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ warnDays: warn, alertDays: alert }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Could not save the thresholds");
        return;
      }
      const saved = normalizeThresholds(json.quiet ?? {});
      onSaved(saved);
      // Say so when the stored pair is not what was typed — the route clamps a
      // 0, a blank or a swapped pair rather than refusing it, and a silent
      // correction would read as the save not working.
      const changed =
        String(saved.warnDays) !== warn.trim() || String(saved.alertDays) !== alert.trim();
      setNote(
        changed
          ? `Saved as amber at ${saved.warnDays} days, red at ${saved.alertDays} — red has to come after amber.`
          : "Saved.",
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  const dirty =
    warn.trim() !== String(thresholds.warnDays) || alert.trim() !== String(thresholds.alertDays);

  return (
    <section className="mb-4 space-y-2">
      <SectionHeading
        onToggle={() => setOpen((v) => !v)}
        open={open}
        trailing={
          <span className="text-[11px] tabular-nums text-neutral-500">
            {thresholds.warnDays}d / {thresholds.alertDays}d
          </span>
        }
      >
        Colour thresholds
      </SectionHeading>

      {open && (
        <Card className="space-y-3">
          <p className="text-[12px] text-neutral-500 dark:text-neutral-400">
            Days of silence before a lead turns amber, then red. Applies to the quiet marks
            here, the “Gone quiet” filter, and the Leads panel on the home page — for
            everyone, not just this device.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="quiet-warn">Amber after</Label>
              <Input
                id="quiet-warn"
                type="number"
                inputMode="numeric"
                min={1}
                max={LEAD_QUIET_MAX}
                value={warn}
                onChange={(e) => setWarn(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="quiet-alert">Red after</Label>
              <Input
                id="quiet-alert"
                type="number"
                inputMode="numeric"
                min={2}
                max={LEAD_QUIET_MAX}
                value={alert}
                onChange={(e) => setAlert(e.target.value)}
              />
            </div>
          </div>

          {/* What the numbers on screen will look like, before saving them. */}
          <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              Preview
            </span>
            {[0, Number(warn) || 0, Number(alert) || 0].map((d, i) => (
              <Chip
                key={i}
                tone={staleTone(d, normalizeThresholds({ warnDays: warn, alertDays: alert }))}
              >
                {d}d quiet
              </Chip>
            ))}
          </div>

          {err && <Banner tone="error">{err}</Banner>}
          {note && !err && <Banner tone="info">{note}</Banner>}

          <Button size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            {saving ? "Saving…" : dirty ? "Save thresholds" : "Saved"}
          </Button>
        </Card>
      )}
    </section>
  );
}

/* --------------------------------------------------------------- lead card */

function LeadCard({
  lead,
  derived,
  thresholds,
  open,
  onToggle,
}: {
  lead: Lead;
  derived: Derived;
  /** The org's amber/red bands — see the "Colour thresholds" control. */
  thresholds: LeadQuietThresholds;
  open: boolean;
  onToggle: () => void;
}) {
  const quiet = derived.quietDays;

  return (
    <Card className={`p-0 ${open ? "ring-2 ring-inset ring-accent/50" : ""}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full px-3 py-3 text-left"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate font-semibold">{lead.name}</div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {needsReview(lead) && (
              <Chip tone="info" title="Straight from the website form — not reviewed yet">
                New from web
              </Chip>
            )}
            {lead.local && (
              <Chip tone="accent" title="Logged here — no customer in JobTread yet">
                Not in JT
              </Chip>
            )}
            {/* A pill only once the lead has gone quiet past the amber line (look
                rule 2); below it the days are quiet text. */}
            {quiet !== null &&
              (staleTone(quiet, thresholds) === "neutral" ? (
                <span
                  className="text-[11px] text-neutral-500 dark:text-neutral-400"
                  title="Days since the last logged contact"
                >
                  {quiet}d {derived.neverContacted ? "no contact" : "quiet"}
                </span>
              ) : (
                <Chip
                  tone={staleTone(quiet, thresholds)}
                  title={
                    derived.neverContacted
                      ? "No contact ever logged — measured from when JobTread created the account"
                      : "Days since the last logged contact"
                  }
                >
                  {quiet}d {derived.neverContacted ? "no contact" : "quiet"}
                </Chip>
              ))}
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="rounded-chip bg-neutral-100 px-1.5 py-0.5 font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            {stageLabel(lead.tracking.stage)}
          </span>
          <span className="text-neutral-500">
            {lead.tracking.nextAction ? (
              <>
                Next: <span className="text-neutral-700 dark:text-neutral-200">{lead.tracking.nextAction}</span>
                {lead.tracking.nextActionDate && ` · ${fmtDate(lead.tracking.nextActionDate)}`}
              </>
            ) : (
              <span className="italic">No next step set</span>
            )}
          </span>
        </div>
      </button>

    </Card>
  );
}

/** A page of its own, or a section of Customers (/leads). */
function Wrap({ embedded, children }: { embedded: boolean; children: React.ReactNode }) {
  return embedded ? <div>{children}</div> : <main className="w-full max-w-4xl px-4 pad:px-7 py-6 lg:max-w-[1600px]">{children}</main>;
}
