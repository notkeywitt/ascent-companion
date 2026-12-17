"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "@/components/Toast";
import {
  Banner,
  Button,
  Card,
  ChipScroller,
  Dialog,
  EmptyState,
  FileDrop,
  FilterChip,
  Input,
  Label,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  QuietInput,
  SectionHeading,
} from "@/components/ui";
import { money } from "@/lib/money";
import { setUrlParam } from "@/lib/urlParam";
import {
  WAIVER_FORMS,
  dayLabel,
  groupWaivers,
  missingWaiver,
  type WaiverFormKey,
  type WaiverKind,
  type WaiverRow,
} from "@/lib/lienWaivers";

/**
 * LIEN WAIVERS — the Bills dashboard's tab (src/lib/lienWaivers.ts). Every
 * tracked vendor's bills from the past year, by job, then vendor, then bill:
 * amount, paid or not, and the conditional and unconditional waivers received.
 * A waiver opens a pop-up for the date and the file. The four blank forms sit
 * below the list. Writes the companion database only (/api/lien-waivers).
 */

interface Data {
  today: string;
  rows: WaiverRow[];
  forms: Partial<Record<WaiverFormKey, string>>;
}

const KIND_LABEL: Record<WaiverKind, string> = { conditional: "Conditional", unconditional: "Unconditional" };
const PAID_LABEL = { unpaid: "Unpaid", partial: "Part paid", paid: "Paid" } as const;

export function LienWaivers() {
  const params = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [jobId, setJobId] = useState(params.get("job") ?? "");
  const [open, setOpen] = useState<{ row: WaiverRow; kind: WaiverKind } | null>(null);

  const load = useCallback(() => {
    setError("");
    fetch("/api/lien-waivers")
      .then((r) => r.json())
      .then((d) => (d.error ? setError(String(d.error)) : setData(d)))
      .catch(() => setError("Couldn't reach the app. Check your connection and try again."));
  }, []);
  useEffect(load, [load]);

  const groups = useMemo(() => {
    const rows = (data?.rows ?? []).filter((r) => (!jobId || r.jobId === jobId) && (!missingOnly || missingWaiver(r)));
    return groupWaivers(rows);
  }, [data, jobId, missingOnly]);

  if (!data)
    return error ? (
      <div className="space-y-3">
        <Banner tone="error">{error}</Banner>
        <Button variant="secondary" onClick={load}>
          Try again
        </Button>
      </div>
    ) : (
      <Loading />
    );
  const jobName = jobId ? data.rows.find((r) => r.jobId === jobId)?.jobName : "";

  return (
    <div className="space-y-5">
      <h2 className="sr-only">Lien Waivers</h2>
      <ChipScroller>
        <FilterChip on={!missingOnly} onClick={() => setMissingOnly(false)}>
          All
        </FilterChip>
        <FilterChip on={missingOnly} onClick={() => setMissingOnly(true)}>
          Missing a waiver
        </FilterChip>
        {jobId && (
          <FilterChip
            on
            onClick={() => {
              setJobId("");
              setUrlParam("job", "");
            }}
          >
            {jobName || "One job"} ✕
          </FilterChip>
        )}
      </ChipScroller>

      {error && <Banner tone="error">{error}</Banner>}
      {groups.length === 0 && <EmptyState>{missingOnly ? "No waivers missing." : "No bills from vendors that give lien waivers."}</EmptyState>}

      {groups.map((job) => {
        const missing = job.vendors.reduce((n, v) => n + v.rows.filter(missingWaiver).length, 0);
        return (
          <section key={job.jobId} className="space-y-2">
            <SectionHeading
              trailing={
                missing ? <span className="text-[12px] tabular-nums text-warn">{missing} missing</span> : null
              }
            >
              {job.jobName}
            </SectionHeading>
            <Card pad={false} className="divide-y divide-line-soft">
              {job.vendors.map((v) => (
                <div key={v.vendorId} className="divide-y divide-line-soft">
                  <div className="px-3 pb-1 pt-2.5 text-[13px] font-semibold">{v.vendorName}</div>
                  {v.rows.map((r) => (
                    <div key={r.billId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm tabular-nums">
                          {r.number != null ? `#${r.number} · ` : ""}
                          {money(r.cost)}
                        </div>
                        <MetaLine
                          items={[
                            dayLabel(r.issueDate),
                            r.paid === "unpaid" ? "Unpaid" : `${PAID_LABEL[r.paid]}${r.paidOn ? ` ${dayLabel(r.paidOn)}` : ""}`,
                          ]}
                        />
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {(["conditional", "unconditional"] as const).map((kind) => {
                          const mark = r[kind];
                          return (
                            <Button
                              key={kind}
                              size="xs"
                              variant={mark ? "secondary" : "outline"}
                              onClick={() => setOpen({ row: r, kind })}
                              aria-label={`${KIND_LABEL[kind]} waiver: ${mark ? `received ${dayLabel(mark.on)}` : "not received"}`}
                            >
                              {mark ? (
                                <span>
                                  <span className="text-ok">✓</span> {KIND_LABEL[kind]} {dayLabel(mark.on).replace(/, \d{4}$/, "")}
                                </span>
                              ) : (
                                KIND_LABEL[kind]
                              )}
                            </Button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </Card>
          </section>
        );
      })}

      <BlankForms forms={data.forms} onSaved={load} />

      {open && (
        <WaiverDialog
          row={open.row}
          kind={open.kind}
          today={data.today}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function WaiverDialog({
  row,
  kind,
  today,
  onClose,
  onSaved,
}: {
  row: WaiverRow;
  kind: WaiverKind;
  today: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const mark = row[kind];
  const [on, setOn] = useState(mark?.on ?? today);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(init: RequestInit, done: string) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/lien-waivers", { method: "POST", ...init });
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "Not saved.");
      toast(done);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const save = () => {
    const fd = new FormData();
    fd.set("billId", row.billId);
    fd.set("kind", kind);
    fd.set("on", on);
    if (file) fd.set("file", file);
    void send({ body: fd }, "Saved");
  };
  const remove = () =>
    void send(
      {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billId: row.billId, kind, on: "" }),
      },
      "Removed",
    );

  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      title={`${KIND_LABEL[kind]} waiver`}
      description={`${row.vendorName}${row.number != null ? ` #${row.number}` : ""} · ${money(row.cost)} · ${row.jobName}`}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {mark && (
            <Button variant="ghost" onClick={remove} disabled={busy}>
              Remove
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(on)}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <Label htmlFor="waiver-on">Received</Label>
          <Input id="waiver-on" type="date" value={on} onChange={(e) => setOn(e.target.value)} />
        </div>
        {mark?.fileName && (
          <ListCard>
            <ListRow
              href={`/api/lien-waivers/file?billId=${encodeURIComponent(row.billId)}&kind=${kind}`}
              external
              label={mark.fileName}
              desc="Waiver on file"
            />
          </ListCard>
        )}
        <FileDrop
          label={file ? file.name : mark?.fileName ? "Replace the file" : "Add the waiver file"}
          hint="PDF or photo, 4 MB at most"
          accept="application/pdf,image/*"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          disabled={busy}
        />
        {error && <Banner tone="error">{error}</Banner>}
      </div>
    </Dialog>
  );
}

/** The four blank forms. A form not added yet says so; Edit takes a link for each. */
function BlankForms({ forms, onSaved }: { forms: Partial<Record<WaiverFormKey, string>>; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<WaiverFormKey, string>>>({});
  const [error, setError] = useState("");

  async function saveOne(key: WaiverFormKey) {
    const url = (drafts[key] ?? forms[key] ?? "").trim();
    if (url === (forms[key] ?? "")) return;
    setError("");
    const r = await fetch("/api/lien-waivers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ form: key, url }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) setError(d.error || "Not saved.");
    else {
      toast("Saved");
      onSaved();
    }
  }

  return (
    <section className="space-y-2">
      <SectionHeading
        trailing={
          <Button size="xs" variant={editing ? "primary" : "outline"} onClick={() => setEditing((e) => !e)}>
            {editing ? "Done" : "Edit"}
          </Button>
        }
      >
        Blank forms
      </SectionHeading>
      {editing ? (
        <Card pad={false} className="divide-y divide-line-soft">
          {WAIVER_FORMS.map((f) => (
            <div key={f.key} className="px-3 py-2">
              <Label htmlFor={`form-${f.key}`}>{f.label}</Label>
              <QuietInput
                id={`form-${f.key}`}
                type="url"
                placeholder="https://"
                value={drafts[f.key] ?? forms[f.key] ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [f.key]: e.target.value }))}
                onBlur={() => void saveOne(f.key)}
              />
            </div>
          ))}
        </Card>
      ) : (
        <ListCard>
          {WAIVER_FORMS.map((f) =>
            forms[f.key] ? (
              <ListRow key={f.key} href={forms[f.key]} external label={f.label} />
            ) : (
              <ListRow key={f.key} label={f.label} desc="Form not added yet" />
            ),
          )}
        </ListCard>
      )}
      {error && <Banner tone="error">{error}</Banner>}
    </section>
  );
}
