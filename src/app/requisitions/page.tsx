"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

import { JobPicker } from "@/components/JobPicker";
import { ToolsTabs, toolsTitle } from "@/components/ToolsTabs";
import { markRequisitionsSeen } from "@/lib/requisitionsSeen";
import {
  Banner,
  Button,
  Card,
  Chip,
  CountBadge,
  EmptyState,
  FilterChip,
  Label,
  Loading,
  PageHeader,
  Select,
  Textarea,
  inputCls,
} from "@/components/ui";

/**
 * /requisitions — leads submit a request for the office to buy/approve something
 * for their job (materials, a rental, a sub, a misc purchase); the office tracks
 * it through its status lifecycle. One free-text description box per request (the
 * owner's chosen structure). The page adapts to `isOffice` from the API: a lead
 * sees only their own requests (read-only status), the office sees every request
 * and can change status + add office notes. No JobTread write. Apps Script emails
 * the office each new request; the office opening this page clears Home's "new"
 * mark (lib/requisitionsSeen). Storage is the Project Database "Requisitions" tab.
 */

// A requisition row as returned by Apps Script: an object keyed by sheet header,
// values are display strings.
type Requisition = Record<string, string>;
// Active roster entry for the "Requested by" dropdown (file on behalf of a lead).
type Employee = { name: string; position: string };

const TYPES = ["Materials", "Rental", "Equipment", "Subcontractor", "Other"];
const PRIORITIES = ["Normal", "Urgent"];

const statusClass: Record<string, string> = {
  // "Requested" = needs attention → filled theme accent. Ordered is the accent
  // tinted; Received is done-green; Denied/Canceled are muted.
  Requested: "text-accent-fg bg-accent",
  Ordered: "text-accent bg-accent/10",
  Received: "text-ok bg-green-100 dark:bg-green-950/50",
  Denied: "text-danger bg-red-100 dark:bg-red-950/40",
  Canceled: "text-neutral-600 bg-neutral-200 dark:text-neutral-300 dark:bg-neutral-800",
};

function StatusBadge({ status }: { status: string }) {
  // A pill only for the exception — a request still waiting on the office.
  // Every other state is quiet text (look rule 2).
  if (status && status !== "Requested") {
    return <span className="shrink-0 text-xs font-medium text-neutral-500 dark:text-neutral-400">{status}</span>;
  }
  const cls = statusClass[status] ?? statusClass.Requested;
  return (
    <span className={`shrink-0 rounded-pill px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      {status || "Requested"}
    </span>
  );
}

const jobLabelOf = (j: { name: string; customer?: string }) =>
  j.customer ? `${j.customer} - ${j.name}` : j.name;

// Long product links (tracking strings and all) become one short tap-able chip
// instead of a wall of text that runs out of the card.
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/\S+)/g);
  return (
    <>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 rounded-pill border border-line px-2 py-0.5 align-baseline text-xs font-semibold text-accent hover:border-accent"
          >
            Product link ↗
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function newClientKey() {
  try {
    return crypto.randomUUID();
  } catch {
    return `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function Requisitions() {
  const search = useSearchParams();
  const initialJob = (search.get("jobId") ?? "").trim();

  const [rows, setRows] = useState<Requisition[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isOffice, setIsOffice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  // ?status= opens the list filtered; the filter works on the loaded list so each
  // status can show its count (Home's Requisitions row sends "Requested").
  const [statusFilter, setStatusFilter] = useState(() => search.get("status") ?? "");

  // Job id → label, so the submit can send a human label alongside the id (the
  // JobPicker only surfaces the id). Fetched once; cheap + browser-cached.
  const [jobMap, setJobMap] = useState<Record<string, string>>({});

  // New-request form (revealed by the header button).
  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState("");
  const [requestedBy, setRequestedBy] = useState(""); // "" = the signed-in user
  const [jobId, setJobId] = useState(initialJob);
  const [type, setType] = useState(TYPES[0]);
  const [priority, setPriority] = useState(PRIORITIES[0]);
  const [neededBy, setNeededBy] = useState("");
  const [deliverTo, setDeliverTo] = useState("");
  const [description, setDescription] = useState("");
  const [estCost, setEstCost] = useState("");
  const [clientKey, setClientKey] = useState(newClientKey);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");

  async function load() {
    setLoading(true);
    setLoadErr("");
    try {
      const res = await fetch("/api/requisitions");
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setLoadErr(json.error || "Could not load requisitions.");
        return;
      }
      setRows(json.requisitions ?? []);
      setStatuses(json.statuses ?? []);
      setEmployees(json.employees ?? []);
      setIsOffice(!!json.isOffice);
      if (json.isOffice) markRequisitionsSeen(json.requisitions ?? []);
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Could not load requisitions.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((j) => {
        const map: Record<string, string> = {};
        for (const job of j.jobs ?? []) map[job.id] = jobLabelOf(job);
        setJobMap(map);
      })
      .catch(() => {});
  }, []);

  function resetForm() {
    setTitle("");
    setRequestedBy("");
    setJobId(initialJob);
    setType(TYPES[0]);
    setPriority(PRIORITIES[0]);
    setNeededBy("");
    setDeliverTo("");
    setDescription("");
    setEstCost("");
    setClientKey(newClientKey());
    setSaveErr("");
  }

  async function submit() {
    setSaveErr("");
    if (!description.trim()) return setSaveErr("Describe what you need.");
    setSaving(true);
    try {
      const res = await fetch("/api/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          requestedBy,
          jobId,
          jobLabel: jobId ? jobMap[jobId] ?? "" : "",
          type,
          priority,
          neededBy,
          deliverTo: deliverTo.trim(),
          description: description.trim(),
          estCost: estCost.trim(),
          clientKey,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setSaveErr(json.error || "Submit failed.");
        return;
      }
      setShowNew(false);
      resetForm();
      load();
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Submit failed.");
    } finally {
      setSaving(false);
    }
  }

  const shownRows = statusFilter
    ? rows.filter((r) => (r["Status"] || "Requested") === statusFilter)
    : rows;

  return (
    <main className="w-full max-w-2xl lg:max-w-6xl 2xl:max-w-[1600px] px-4 pad:px-7 pb-24 pt-6">
      <ToolsTabs current="requisitions" />
      <PageHeader
        title={toolsTitle("requisitions")}
        description={
          isOffice
            ? "Requests from the field to buy or approve. Move each through its status."
            : "Ask the office to buy or approve something for your job."
        }
        actions={
          <Button
            onClick={() => {
              setShowNew((s) => !s);
              if (!showNew) resetForm();
            }}
          >
            {showNew ? "Cancel" : "New request"}
          </Button>
        }
      />

      <div className={showNew ? "lg:grid lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start lg:gap-6" : ""}>
      {/* New-request form */}
      {showNew && (
        <Card className="mb-5 space-y-3 lg:sticky lg:top-4">
          <div>
            <Label>Title</Label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short summary — e.g. Scissor lift rental"
              className={inputCls}
            />
          </div>

          <div>
            <Label>Requested by</Label>
            <Select value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)}>
              <option value="">Me (signed in)</option>
              {employees.map((emp) => (
                <option key={emp.name} value={emp.name}>
                  {emp.name}
                  {emp.position ? ` — ${emp.position}` : ""}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label>Job (optional)</Label>
            <JobPicker value={jobId} onChange={setJobId} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Type</Label>
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Priority</Label>
              <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <Label>What do you need?</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={4}
              placeholder="e.g. Scissor lift rental for 1 week, or 40 studs + 25 sheets 5/8 drywall delivered Fri…"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Needed by (optional)</Label>
              <input
                type="date"
                value={neededBy}
                onChange={(e) => setNeededBy(e.target.value)}
                className={inputCls}
              />
            </div>
            <div>
              <Label>Est. cost (optional)</Label>
              <input
                type="number"
                inputMode="decimal"
                value={estCost}
                onChange={(e) => setEstCost(e.target.value)}
                placeholder="$"
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <Label>Deliver to / pick up (optional)</Label>
            <input
              value={deliverTo}
              onChange={(e) => setDeliverTo(e.target.value)}
              placeholder="Job site, the shop, an address…"
              className={inputCls}
            />
          </div>

          {saveErr && <Banner tone="error">{saveErr}</Banner>}

          <Button className="w-full" size="lg" onClick={submit} disabled={saving}>
            {saving ? "Submitting…" : "Submit request"}
          </Button>
        </Card>
      )}

      <div className="min-w-0">
      {/* Office-only status filter: a dropdown on a phone, one chip per status from iPad up */}
      {isOffice && !loading && rows.length > 0 && (
        <>
          <div className="mb-3 flex items-center gap-2 pad:hidden">
            <Label className="!mb-0">Status</Label>
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="!w-auto"
            >
              <option value="">All</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
          <div role="group" aria-label="Status" className="mb-4 hidden flex-wrap gap-2 pad:flex">
            <FilterChip on={!statusFilter} onClick={() => setStatusFilter("")}>
              All <span className="tabular-nums opacity-70">{rows.length}</span>
            </FilterChip>
            {statuses.map((s) => {
              const n = rows.filter((x) => (x["Status"] || "Requested") === s).length;
              return (
                <FilterChip key={s} on={statusFilter === s} onClick={() => setStatusFilter(s)}>
                  {s}
                  {s === "Requested" && n > 0 ? (
                    <CountBadge n={n} />
                  ) : (
                    <span className="tabular-nums opacity-70">{n}</span>
                  )}
                </FilterChip>
              );
            })}
          </div>
        </>
      )}

      {loadErr && (
        <Banner tone="error" className="mb-3">
          {loadErr}
        </Banner>
      )}

      {loading ? (
        <Loading label="Loading requisitions…" />
      ) : shownRows.length === 0 ? (
        <EmptyState>
          {statusFilter
            ? `No ${statusFilter.toLowerCase()} requisitions.`
            : isOffice
              ? "No requisitions yet."
              : "You haven't submitted any requests yet. Tap “New request” to start one."}
        </EmptyState>
      ) : (
        // One hairline list, not a card per request (THEME.md: a hairline, not a box).
        <Card pad={false} className="overflow-hidden">
        <ul
          className={`divide-y divide-line-soft ${
            showNew
              ? "2xl:grid 2xl:grid-cols-2 2xl:divide-y-0 2xl:[&>li]:border-t 2xl:[&>li:nth-child(-n+2)]:border-t-0 2xl:[&>li:nth-child(odd)]:border-r 2xl:[&>li]:border-line-soft"
              : "lg:grid lg:grid-cols-2 lg:divide-y-0 lg:[&>li]:border-t lg:[&>li:nth-child(-n+2)]:border-t-0 lg:[&>li:nth-child(odd)]:border-r lg:[&>li]:border-line-soft"
          }`}
        >
          {shownRows.map((r) => (
            <RequisitionCard
              key={r["ReqID"]}
              r={r}
              isOffice={isOffice}
              statuses={statuses}
              onUpdated={(fresh) =>
                setRows((list) => list.map((x) => (x["ReqID"] === fresh["ReqID"] ? fresh : x)))
              }
            />
          ))}
        </ul>
        </Card>
      )}
      </div>
      </div>
    </main>
  );
}

function RequisitionCard({
  r,
  isOffice,
  statuses,
  onUpdated,
}: {
  r: Requisition;
  isOffice: boolean;
  statuses: string[];
  onUpdated: (fresh: Requisition) => void;
}) {
  const [notes, setNotes] = useState(r["Office Notes"] ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState(false); // iPad/desktop: the notes box is open

  const meta = useMemo(() => {
    const bits = [
      r["Type"],
      r["Priority"],
      r["Needed By"] ? `by ${r["Needed By"]}` : "",
      r["Est. Cost"] ? `~$${r["Est. Cost"]}` : "",
    ].filter(Boolean);
    return bits.join(" · ");
  }, [r]);

  async function patch(payload: Record<string, unknown>): Promise<boolean> {
    setErr("");
    setBusy(true);
    try {
      const res = await fetch("/api/requisitions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reqId: r["ReqID"], ...payload }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setErr(json.error || "Update failed.");
        return false;
      }
      if (json.requisition) onUpdated(json.requisition);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const notesDirty = notes !== (r["Office Notes"] ?? "");

  const priority = r["Priority"] ?? "";
  const rush = priority !== "" && priority !== "Normal";
  const savedNotes = r["Office Notes"] ?? "";
  const statusSelect = (
    <Select
      value={r["Status"] || "Requested"}
      onChange={(e) => patch({ status: e.target.value })}
      disabled={busy}
      aria-label="Status"
      className="!w-auto"
    >
      {statuses.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </Select>
  );

  return (
    <li className="flex flex-col gap-2 p-4 pad:gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">
              {r["Title"] || r["Job"] || "Requisition"}
            </div>
            <div className="text-xs text-neutral-500">
              {[
                r["Title"] && r["Job"] ? r["Job"] : "",
                r["Requested By"] || r["Requester Email"],
                r["Date"],
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
          {/* iPad/desktop: the office's one status control lives here, in place of the badge */}
          {isOffice && <div className="hidden shrink-0 pad:block">{statusSelect}</div>}
          <div className={isOffice ? "pad:hidden" : ""}>
            <StatusBadge status={r["Status"]} />
          </div>
        </div>

        <p className="whitespace-pre-wrap break-words text-sm">
          <Linkified text={r["Description"] ?? ""} />
        </p>

        {meta && <div className="text-xs text-neutral-500 pad:hidden">{meta}</div>}
        {r["Deliver To"] && (
          <div className="text-xs text-neutral-500 pad:hidden">Deliver to: {r["Deliver To"]}</div>
        )}

        {/* iPad/desktop: the buying facts stand out one by one */}
        <div className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-xs pad:flex">
          {r["Est. Cost"] && (
            <span className="text-sm font-semibold tabular-nums">
              ~${r["Est. Cost"]}
            </span>
          )}
          {r["Needed By"] && (
            <span className="text-neutral-500 dark:text-neutral-400">
              Needed by <span className="font-semibold">{r["Needed By"]}</span>
            </span>
          )}
          {rush && <Chip tone="danger">{priority}</Chip>}
          {r["Type"] && <span className="text-neutral-500 dark:text-neutral-400">{r["Type"]}</span>}
          {!rush && priority && <span className="text-neutral-400">{priority}</span>}
          {r["Deliver To"] && (
            <span className="min-w-0 break-words text-neutral-500 dark:text-neutral-400">
              Deliver to: <span className="font-medium">{r["Deliver To"]}</span>
            </span>
          )}
        </div>

        {/* Office notes — read-only line for a lead, editable for the office. */}
        {isOffice ? (
          <div className="space-y-2 border-t border-line-soft pt-2 pad:mt-auto">
            <div className="flex flex-wrap items-center gap-2 pad:hidden">
              <Label className="!mb-0">Status</Label>
              {statusSelect}
            </div>
            {/* Phone: the notes box is always open */}
            <div className="space-y-2 pad:hidden">
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="Office notes (PO #, vendor, ETA…)"
              />
              {notesDirty && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => patch({ officeNotes: notes })} disabled={busy}>
                    {busy ? "Saving…" : "Save notes"}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setNotes(savedNotes)}
                    disabled={busy}
                  >
                    Discard
                  </Button>
                </div>
              )}
            </div>
            {/* iPad/desktop: a short note line; tap to open the box */}
            <div className="hidden pad:block">
              {editing ? (
                <div className="space-y-2">
                  <Textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    autoFocus
                    placeholder="Office notes (PO #, vendor, ETA…)"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={async () => {
                        if (!notesDirty || (await patch({ officeNotes: notes }))) setEditing(false);
                      }}
                      disabled={busy}
                    >
                      {busy ? "Saving…" : "Save notes"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setNotes(savedNotes);
                        setEditing(false);
                      }}
                      disabled={busy}
                    >
                      Discard
                    </Button>
                  </div>
                </div>
              ) : savedNotes ? (
                <div className="flex items-start gap-2 text-sm">
                  <p className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap break-words">
                    <span className="font-semibold">Office:</span> <Linkified text={savedNotes} />
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="shrink-0 text-xs font-semibold text-accent hover:underline"
                  >
                    Edit
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  + Add office note
                </button>
              )}
            </div>
          </div>
        ) : (
          savedNotes && (
            <div className="border-t border-line-soft pt-2 text-xs text-neutral-500 pad:mt-auto">
              <span className="font-semibold">Office:</span> <Linkified text={savedNotes} />
            </div>
          )
        )}

        {err && <Banner tone="error">{err}</Banner>}
    </li>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<main className="p-6 text-sm text-neutral-500">Loading…</main>}>
      <Requisitions />
    </Suspense>
  );
}
