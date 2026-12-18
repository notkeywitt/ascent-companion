"use client";

import { useCallback, useEffect, useState } from "react";

import { Dialog } from "@/components/Dialog";
import { JtLink } from "@/components/JtLink";
import { ResearchCard } from "./ResearchCard";
import {
  Banner,
  Button,
  Input,
  Label,
  SectionHeading,
  Select,
  Textarea,
} from "@/components/ui";
import { INQUIRY_ROWS } from "@/lib/leadInquiry";
import { fmtDate, today } from "@/lib/leadBoard";
import { LocalLeadPanel } from "./LocalLeadPanel";
import {
  KINDS,
  STAGES,
  isArchived,
  kindLabel,
  trackingKey,
  type Activity,
  type Inquiry,
  type Lead,
  type Tracking,
} from "./leadsModel";

/* ------------------------------------------------------------------ detail */

export function LeadDetail({
  lead,
  onTracking,
  onChanged,
}: {
  lead: Lead;
  onTracking: (t: Tracking) => void;
  onChanged: () => void;
}) {
  const [form, setForm] = useState<Tracking>(lead.tracking);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const [activities, setActivities] = useState<Activity[]>([]);
  const [loadingLog, setLoadingLog] = useState(true);
  const [log, setLog] = useState({ kind: "call", note: "", occurredAt: today() });
  const [logging, setLogging] = useState(false);
  const [editingNext, setEditingNext] = useState(false);
  const [draft, setDraft] = useState({ nextAction: "", nextActionDate: "", lastContactDate: "", notes: "" });
  const [savingNext, setSavingNext] = useState(false);

  // Keep the form in step with a tracking row changed elsewhere (a logged touch
  // stamps last contact server-side).
  useEffect(() => setForm(lead.tracking), [lead.tracking]);

  const loadLog = useCallback(async () => {
    setLoadingLog(true);
    try {
      const res = await fetch(`/api/leads/activities?accountId=${encodeURIComponent(lead.id)}`);
      const json = await res.json();
      if (res.ok) setActivities(json.activities ?? []);
    } finally {
      setLoadingLog(false);
    }
  }, [lead.id]);

  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  const saveTracking = useCallback(
    async (t: Tracking) => {
      setSaving(true);
      setErr("");
      try {
        const res = await fetch("/api/leads", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountId: lead.id, ...t }),
        });
        const json = await res.json();
        if (!res.ok) setErr(json.error ?? "Save failed");
        else onTracking(json.tracking);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Network error");
      } finally {
        setSaving(false);
      }
    },
    [lead.id, onTracking],
  );

  // The tracking fields have no save button: an edit writes itself once typing
  // stops. The saved row comes back through onTracking, so the next run of this
  // effect sees the form and the row agree and does nothing.
  useEffect(() => {
    if (trackingKey(form) === trackingKey(lead.tracking)) return;
    const id = setTimeout(() => void saveTracking(form), 700);
    return () => clearTimeout(id);
  }, [form, lead.tracking, saveTracking]);

  async function logTouch() {
    setLogging(true);
    setErr("");
    try {
      const res = await fetch("/api/leads/activities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: lead.id, ...log }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Could not log that");
        return;
      }
      setLog({ kind: "call", note: "", occurredAt: today() });
      await loadLog();
      // The POST may have moved last-contact; pull the fresh tracking row.
      if (log.kind !== "note") {
        const r = await fetch("/api/leads", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accountId: lead.id }) });
        const j = await r.json();
        if (r.ok && j.tracking) onTracking(j.tracking);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setLogging(false);
    }
  }

  function openNextSteps() {
    const t = lead.tracking;
    setDraft({
      nextAction: t.nextAction,
      nextActionDate: t.nextActionDate,
      lastContactDate: t.lastContactDate,
      notes: t.notes,
    });
    setErr("");
    setEditingNext(true);
  }

  /** Save the dialog. A changed next action or date also lands in the history. */
  async function saveNextSteps() {
    setSavingNext(true);
    setErr("");
    try {
      const t = lead.tracking;
      const res = await fetch("/api/leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: lead.id, ...draft }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Save failed");
        return;
      }
      const changed =
        draft.nextAction.trim() !== t.nextAction ||
        draft.nextActionDate !== t.nextActionDate ||
        draft.notes.trim() !== (t.notes ?? "").trim();
      if (changed && (draft.nextAction.trim() || draft.nextActionDate || draft.notes.trim())) {
        const note = `${draft.nextAction.trim() || "(no action)"}${draft.nextActionDate ? ` — by ${fmtDate(draft.nextActionDate)}` : ""}${(t.notes ?? "").trim() ? `\n${(t.notes ?? "").trim()}` : ""}`;
        await fetch("/api/leads/activities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountId: lead.id, kind: "next_step", note, occurredAt: today() }),
        });
        await loadLog();
      }
      onTracking(json.tracking);
      setEditingNext(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setSavingNext(false);
    }
  }

  /** Mark the lead Qualified / Not qualified / Not converted, or clear it (""). The
   *  last two move it to the archive, so the board reloads and the card leaves the list. */
  async function setQualification(qualification: string) {
    setSaving(true);
    setErr("");
    try {
      const res = await fetch("/api/leads", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: lead.id, qualification }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Save failed");
        return;
      }
      if (isArchived(qualification) || isArchived(lead.tracking.qualification)) onChanged();
      else onTracking(json.tracking);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setSaving(false);
    }
  }

  const nextHistory = activities.filter((a) => a.kind === "next_step");
  const logEntries = activities.filter((a) => a.kind !== "next_step");

  const contacts = lead.contacts.length ? lead.contacts : lead.primaryContact ? [lead.primaryContact] : [];
  const openTasks = lead.tasks.filter((t) => !t.completed);

  return (
    <div className="space-y-4 border-t border-line px-3 pb-4 pt-3">
      {err && <Banner tone="error">{err}</Banner>}

      {/* ---------------------------------------------------------- next steps */}
      <section className="space-y-2">
        <SectionHeading>Next steps</SectionHeading>
        <div className="rounded-control bg-neutral-50 px-3 py-2.5 text-xs dark:bg-white/5">
          {lead.tracking.nextAction ? (
            <details className="group">
              <summary className="cursor-pointer list-none">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Next action</span>
                <span className="ml-1 text-[10px] text-neutral-400 group-open:hidden">▸ details</span>
                <span className="ml-1 hidden text-[10px] text-neutral-400 group-open:inline">▾</span>
                <div className="text-neutral-800 dark:text-neutral-200">{lead.tracking.nextAction}</div>
              </summary>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
                <Field label="By" value={lead.tracking.nextActionDate ? fmtDate(lead.tracking.nextActionDate) : "—"} />
                <Field
                  label="Last contact"
                  value={lead.tracking.lastContactDate ? fmtDate(lead.tracking.lastContactDate) : "—"}
                />
                <div className="col-span-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Our notes</dt>
                  <dd className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
                    {lead.tracking.notes || "—"}
                  </dd>
                </div>
              </dl>
            </details>
          ) : (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Next action</div>
              <div className="italic text-neutral-500">No next step set</div>
            </div>
          )}
          <div className="mt-2.5">
            <Button size="sm" variant="outline" onClick={openNextSteps}>
              Update
            </Button>
          </div>
        </div>

        {nextHistory.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer font-semibold text-neutral-600 dark:text-neutral-300">
              Next step history ({nextHistory.length})
            </summary>
            <ul className="mt-1.5 space-y-1.5">
              {nextHistory.map((a) => {
                const [title, ...rest] = a.note.split("\n");
                const notes = rest.join("\n").trim();
                return (
                  <li key={a.id} className="border-l-2 border-line pl-2.5">
                    <details>
                      <summary className="cursor-pointer text-neutral-700 dark:text-neutral-300">{title}</summary>
                      <div className="mt-1 space-y-0.5 text-[11px] text-neutral-600 dark:text-neutral-400">
                        <div>
                          Set {fmtDate(a.occurredAt)}
                          {a.createdBy && ` · ${a.createdBy}`}
                        </div>
                        <div className="whitespace-pre-wrap">
                          <span className="font-semibold uppercase tracking-wide text-neutral-500">Our notes: </span>
                          {notes || "—"}
                        </div>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </section>

      <ResearchCard lead={{ id: lead.id, name: lead.name, address: lead.address || lead.inquiry?.address || "" }} />

      {editingNext && (
        <Dialog
          onClose={() => setEditingNext(false)}
          title="Update next steps"
          busy={savingNext}
          footer={
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditingNext(false)} disabled={savingNext}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void saveNextSteps()} disabled={savingNext}>
                {savingNext ? "Saving…" : "Save"}
              </Button>
            </div>
          }
        >
          <div className="grid grid-cols-2 gap-2">
            {err && (
              <div className="col-span-2">
                <Banner tone="error">{err}</Banner>
              </div>
            )}
            <div className="col-span-2">
              <Label htmlFor={`next-${lead.id}`}>Next action</Label>
              <Input
                id={`next-${lead.id}`}
                autoFocus
                placeholder="e.g. Send siding scope + ballpark"
                value={draft.nextAction}
                onChange={(e) => setDraft({ ...draft, nextAction: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`nextdate-${lead.id}`}>By</Label>
              <Input
                id={`nextdate-${lead.id}`}
                type="date"
                value={draft.nextActionDate}
                onChange={(e) => setDraft({ ...draft, nextActionDate: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor={`lastc-${lead.id}`}>Last contact</Label>
              <Input
                id={`lastc-${lead.id}`}
                type="date"
                value={draft.lastContactDate}
                onChange={(e) => setDraft({ ...draft, lastContactDate: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <Label htmlFor={`ournotes-${lead.id}`}>Our notes</Label>
              <Textarea
                id={`ournotes-${lead.id}`}
                rows={3}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </div>
          </div>
        </Dialog>
      )}

      {/* ------------------------------------------------------- contact log */}
      <section className="space-y-2">
        <SectionHeading>Log contact</SectionHeading>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor={`kind-${lead.id}`}>What happened</Label>
            <Select
              id={`kind-${lead.id}`}
              value={log.kind}
              onChange={(e) => setLog({ ...log, kind: e.target.value })}
            >
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor={`when-${lead.id}`}>When</Label>
            <Input
              id={`when-${lead.id}`}
              type="date"
              value={log.occurredAt}
              onChange={(e) => setLog({ ...log, occurredAt: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <Label htmlFor={`lognote-${lead.id}`}>Note</Label>
            <Textarea
              id={`lognote-${lead.id}`}
              rows={2}
              placeholder="What was said, what we owe them"
              value={log.note}
              onChange={(e) => setLog({ ...log, note: e.target.value })}
            />
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void logTouch()} disabled={logging}>
          {logging ? "Logging…" : "Log contact"}
        </Button>

        {loadingLog ? (
          <p className="text-xs text-neutral-500">Loading log…</p>
        ) : logEntries.length === 0 ? (
          <p className="text-xs italic text-neutral-500">Nothing logged yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {logEntries.map((a) => (
              <li key={a.id} className="border-l-2 border-line pl-2.5 text-xs">
                <div className="font-semibold">
                  {kindLabel(a.kind)}
                  <span className="ml-1.5 font-normal text-neutral-500">{fmtDate(a.occurredAt)}</span>
                  {a.createdBy && (
                    <span className="ml-1.5 font-normal text-neutral-400">· {a.createdBy}</span>
                  )}
                </div>
                {a.note && (
                  <p className="whitespace-pre-wrap text-neutral-600 dark:text-neutral-400">{a.note}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ------------------------------ where the customer lives in JobTread */}
      {!lead.local && (
      <section className="space-y-2">
        <SectionHeading>Customer Details</SectionHeading>

        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
          <Field label={lead.local ? "Logged" : "Created"} value={fmtDate(lead.createdAt)} />
          <Field label="Lead source" value={lead.source || "—"} />
          <Field label="Type" value={lead.customerType || "—"} />
          <Field label="Address" value={lead.address || "—"} />
          {lead.inquiry?.loggedBy && <Field label="Logged by" value={lead.inquiry.loggedBy} />}
          {!lead.local && lead.inquiry?.pushedAt && (
            <Field label="Pushed to JT" value={fmtDate(lead.inquiry.pushedAt)} />
          )}
        </dl>

        {contacts.length > 0 && (
          <ul className="space-y-1">
            {contacts.map((c) => (
              <li key={c.id} className="rounded-control bg-neutral-50 px-2.5 py-2 text-xs dark:bg-white/5">
                <div className="font-semibold">
                  {c.name}
                  {c.title && <span className="ml-1 font-normal text-neutral-500">{c.title}</span>}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {c.phone && (
                    <a href={`tel:${c.phone}`} className="font-medium text-accent hover:underline">
                      {c.phone}
                    </a>
                  )}
                  {c.email && (
                    <a href={`mailto:${c.email}`} className="font-medium text-accent hover:underline">
                      {c.email}
                    </a>
                  )}
                  {!c.phone && !c.email && <span className="text-neutral-500">No phone or email</span>}
                </div>
              </li>
            ))}
          </ul>
        )}

        {lead.notes && (
          <details className="text-xs">
            <summary className="cursor-pointer font-semibold text-neutral-600 dark:text-neutral-300">
              Notes
            </summary>
            <p className="mt-1 whitespace-pre-wrap text-neutral-600 dark:text-neutral-400">{lead.notes}</p>
          </details>
        )}

        {openTasks.length > 0 && (
          <div className="text-xs">
            <span className="font-semibold text-neutral-600 dark:text-neutral-300">Open JT tasks: </span>
            <span className="text-neutral-600 dark:text-neutral-400">
              {openTasks.map((t) => `${t.name}${t.endDate ? ` (${fmtDate(t.endDate)})` : ""}`).join(", ")}
            </span>
          </div>
        )}
      </section>

      )}

      {/* ------------------------------------------------------- job details */}
      <section className="space-y-2">
        <SectionHeading
          trailing={saving ? <span className="text-[11px] text-neutral-500">Saving…</span> : undefined}
        >
          Job Details
        </SectionHeading>
        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <Label htmlFor={`scope-${lead.id}`}>Project scope</Label>
            <Textarea
              id={`scope-${lead.id}`}
              rows={2}
              placeholder="e.g. Re-side the house and rebuild the south deck"
              value={form.projectScope}
              onChange={(e) => setForm({ ...form, projectScope: e.target.value })}
            />
            <p className="mt-1 text-[11px] text-neutral-500">
              What the job is, in our words. Shows on the home page&apos;s Leads panel.
            </p>
          </div>
          <div>
            <Label htmlFor={`stage-${lead.id}`}>Stage</Label>
            <Select
              id={`stage-${lead.id}`}
              value={form.stage}
              onChange={(e) => setForm({ ...form, stage: e.target.value })}
            >
              {STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor={`value-${lead.id}`}>Est. value</Label>
            <Input
              id={`value-${lead.id}`}
              inputMode="decimal"
              placeholder="e.g. 85000"
              value={form.estValue}
              onChange={(e) => setForm({ ...form, estValue: e.target.value })}
            />
          </div>
        </div>
      </section>

      {/* ----------------------------------------- the intake answers, if any */}
      {lead.inquiry && <InquiryPanel inquiry={lead.inquiry} onChanged={onChanged} />}

      {/* ------------------------------------------------------ qualification */}
      <section className="space-y-2 border-t border-line pt-3">
        <SectionHeading>Qualified?</SectionHeading>
        <div className="flex flex-wrap items-center gap-2">
          {isArchived(lead.tracking.qualification) ? (
            <>
              <span className="text-xs text-neutral-600 dark:text-neutral-400">
                {lead.tracking.qualification === "not_converted" ? "Not converted" : "Not qualified"}
                {" — kept in the archive."}
              </span>
              <Button
                size="sm"
                variant="outline"
                // A lead that was qualified and did not convert goes back as qualified.
                onClick={() =>
                  void setQualification(lead.tracking.qualification === "not_converted" ? "qualified" : "")
                }
                disabled={saving}
              >
                Restore to leads
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant={lead.tracking.qualification === "qualified" ? "primary" : "outline"}
                onClick={() => void setQualification(lead.tracking.qualification === "qualified" ? "" : "qualified")}
                disabled={saving}
                aria-pressed={lead.tracking.qualification === "qualified"}
              >
                Qualified
              </Button>
              {lead.tracking.qualification === "qualified" && (
                <Button
                  size="sm"
                  variant="outline"
                  title="Moves this lead to the archive and off the leads list"
                  onClick={() => void setQualification("not_converted")}
                  disabled={saving}
                >
                  Not converted
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                title="Moves this lead to the archive and off the leads list"
                onClick={() => void setQualification("not_qualified")}
                disabled={saving}
              >
                Not qualified
              </Button>
            </>
          )}
        </div>
      </section>

      {/* ------------------------- what a local lead can do that a JT one can't */}
      {lead.local && lead.inquiry && (
        <LocalLeadPanel
          inquiry={lead.inquiry}
          qualified={lead.tracking.qualification === "qualified"}
          onChanged={onChanged}
        />
      )}

      {!lead.local && (
        <JtLink
          href={`https://app.jobtread.com/customers/${lead.id}`}
          className="block text-xs font-semibold text-accent hover:underline"
        >
          Open in JobTread ↗
        </JtLink>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ intake answers */

/**
 * The intake answers, read back in the website form's own order and wording
 * (INQUIRY_ROWS is shared with the form and with the summary pushed to JobTread,
 * so all three always agree). Unanswered questions are left out rather than
 * shown blank — a two-minute phone call fills in three of these, not eleven.
 */
function InquiryPanel({ inquiry, onChanged }: { inquiry: Inquiry; onChanged: () => void }) {
  const [marking, setMarking] = useState(false);
  const answered = INQUIRY_ROWS.filter((row) => inquiry[row.key]);
  const unreviewed = inquiry.fromWebsite && !inquiry.reviewedAt;
  if (answered.length === 0 && inquiry.files.length === 0 && !inquiry.fromWebsite) return null;

  async function markReviewed() {
    setMarking(true);
    try {
      const res = await fetch("/api/leads/inquiries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: inquiry.id, reviewed: true }),
      });
      if (res.ok) onChanged();
    } finally {
      setMarking(false);
    }
  }

  return (
    <section className="space-y-2">
      <SectionHeading
        trailing={
          inquiry.fromWebsite ? (
            unreviewed ? (
              <Button size="sm" variant="outline" onClick={() => void markReviewed()} disabled={marking}>
                {marking ? "Marking…" : "Mark reviewed"}
              </Button>
            ) : (
              <span className="text-[11px] text-neutral-500">
                Reviewed {fmtDate(inquiry.reviewedAt)}
                {inquiry.reviewedBy ? ` · ${inquiry.reviewedBy}` : ""}
              </span>
            )
          ) : undefined
        }
      >
        {inquiry.fromWebsite ? "Website inquiry" : "Inquiry"}
      </SectionHeading>

      {inquiry.fromWebsite && (
        <p className="text-[11px] text-neutral-500">
          Filed automatically from the website form
          {inquiry.sourceForm ? ` (${inquiry.sourceForm})` : ""} · received{" "}
          {fmtDate(inquiry.loggedAt)}
        </p>
      )}

      {inquiry.files.length > 0 && (
        <div className="text-xs">
          <span className="font-semibold text-neutral-600 dark:text-neutral-300">
            Files they attached:{" "}
          </span>
          {inquiry.files.map((f, i) => (
            <span key={f.url}>
              {i > 0 && ", "}
              <a
                href={f.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent hover:underline"
              >
                {f.name}
              </a>
            </span>
          ))}
        </div>
      )}

      <dl className="space-y-1.5 text-xs">
        {answered.map((row) => (
          <div key={row.key}>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
              {row.label}
            </dt>
            <dd className="whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
              {row.key === "startDate" || row.key === "targetDate"
                ? fmtDate(inquiry[row.key])
                : inquiry[row.key]}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{label}</dt>
      <dd className="truncate text-neutral-700 dark:text-neutral-300" title={value}>
        {value}
      </dd>
    </div>
  );
}
