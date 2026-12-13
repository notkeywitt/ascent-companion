"use client";

import { useEffect, useState } from "react";

import { HubTabs } from "@/components/HubTabs";
import { toast } from "@/components/Toast";
import {
  Banner,
  btn,
  Button,
  Checkbox,
  Chip,
  Dialog,
  EmptyState,
  Input,
  Label,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  PageHeader,
  Segmented,
  Select,
} from "@/components/ui";
import {
  TREATMENTS,
  dateLabel,
  dateTimeLabel,
  injuryKindLabel,
  isRecordable,
  recordableByRule,
  treatmentLabel,
  type Incident,
  type OfficeEdit,
  type Treatment,
} from "@/lib/incidentRules";

/**
 * /injury-log — every incident report for a year (office + admin), the
 * Recordable flag per report (the rule, or the office's ruling), and links to
 * the printable OSHA 300 log and 300A summary. Reads /api/injury-log.
 */

async function errorOf(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j?.error) return String(j.error);
  } catch {}
  return `Failed (${res.status}).`;
}

export function InjuryLog({ initialYear }: { initialYear: number }) {
  const [year, setYear] = useState(initialYear);
  const [data, setData] = useState<{ incidents: Incident[]; years: number[] } | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);

  async function load(y: number) {
    setError("");
    try {
      const r = await fetch(`/api/injury-log?year=${y}`, { cache: "no-store" });
      if (!r.ok) throw new Error(await errorOf(r));
      setData(await r.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the log.");
    }
  }

  useEffect(() => {
    void load(year);
  }, [year]);

  const years = [...new Set([initialYear, year, ...(data?.years ?? [])])].sort((a, b) => b - a);
  const open = data?.incidents.find((i) => i.id === openId) ?? null;

  return (
    <div className="space-y-4">
      <HubTabs hub="people" />
      <PageHeader
        title="Injury Log"
        actions={
          <Select aria-label="Year" value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28">
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        }
      />
      <div className="flex flex-wrap gap-2">
        <a href={`/injury-log/print?year=${year}`} className={btn("outline", "sm")}>
          Print log (300)
        </a>
        <a href={`/injury-log/summary?year=${year}`} className={btn("outline", "sm")}>
          Print summary (300A)
        </a>
      </div>
      {error && <Banner tone="error">{error}</Banner>}

      {!data ? (
        !error && <Loading />
      ) : data.incidents.length === 0 ? (
        <EmptyState>No reports in {year}.</EmptyState>
      ) : (
        <ListCard>
          {data.incidents.map((i) => (
            <ListRow
              key={i.id}
              onClick={() => setOpenId(i.id)}
              wrap
              label={i.personName || "No one hurt"}
              desc={
                <MetaLine
                  items={[
                    dateLabel(i.occurredAt),
                    i.jobName,
                    i.injury ? [injuryKindLabel(i.injuryKind), i.bodyPart].filter(Boolean).join(", ") || "Hurt" : "Near miss",
                    i.injury && treatmentLabel(i.treatment),
                  ]}
                />
              }
              badge={isRecordable(i) ? <Chip tone="warning">Recordable</Chip> : undefined}
            />
          ))}
        </ListCard>
      )}

      {open && (
        <ReportDialog
          incident={open}
          onClose={() => setOpenId(null)}
          onSaved={async () => {
            setOpenId(null);
            await load(year);
          }}
        />
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <div>
      <Label>{label}</Label>
      <div className="whitespace-pre-wrap text-sm">{children}</div>
    </div>
  );
}

function ReportDialog({
  incident: i,
  onClose,
  onSaved,
}: {
  incident: Incident;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [edit, setEdit] = useState<OfficeEdit>({
    personTitle: i.personTitle,
    treatment: i.treatment,
    daysAway: i.daysAway,
    daysLight: i.daysLight,
    lostConsciousness: i.lostConsciousness,
    died: i.died,
    recordable: i.recordable,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rule = recordableByRule({ ...i, ...edit });

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/injury-log", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: i.id, ...edit }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      toast("Saved");
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={i.personName || "Near miss"}
      onClose={onClose}
      busy={busy}
      size="lg"
      footer={
        <div className="flex gap-2">
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Banner tone="error">{error}</Banner>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Fact label="Date and time">{dateTimeLabel(i.occurredAt)}</Fact>
          <Fact label="Job">{i.jobName}</Fact>
          <Fact label="Person hurt">
            {i.personName && `${i.personName}${i.isEmployee ? "" : " (not an employee)"}`}
          </Fact>
          <Fact label="Where on the site">{i.location}</Fact>
          <Fact label="Body part">{i.bodyPart}</Fact>
          <Fact label="Kind of injury">{i.injuryKind && injuryKindLabel(i.injuryKind)}</Fact>
          <Fact label="Witnesses">{i.witnesses}</Fact>
          <Fact label="Reported by">
            {`${i.reportedByName || i.reportedBy}${i.reportedAt ? `, ${dateLabel(i.reportedAt.slice(0, 10))}` : ""}`}
          </Fact>
        </div>
        <Fact label="What happened">{i.whatHappened}</Fact>
        {i.photoIds.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {i.photoIds.map((id, n) => (
              <a key={id} href={`/api/injury-log/photo?id=${id}`} target="_blank" rel="noreferrer" className={btn("outline", "xs")}>
                Photo {n + 1}
              </a>
            ))}
          </div>
        )}

        <div className="space-y-3 border-t border-line-soft pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Job title</Label>
              <Input value={edit.personTitle} onChange={(e) => setEdit({ ...edit, personTitle: e.target.value })} />
            </div>
            <div>
              <Label>Treatment</Label>
              <Select value={edit.treatment} onChange={(e) => setEdit({ ...edit, treatment: e.target.value as Treatment })}>
                {TREATMENTS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label>Days away from work</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                value={edit.daysAway}
                onChange={(e) => setEdit({ ...edit, daysAway: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
            <div>
              <Label>Days on light duty</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                value={edit.daysLight}
                onChange={(e) => setEdit({ ...edit, daysLight: Math.max(0, Number(e.target.value) || 0) })}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-4">
            <Checkbox
              label="Passed out or knocked out"
              checked={edit.lostConsciousness}
              onChange={(e) => setEdit({ ...edit, lostConsciousness: e.target.checked })}
            />
            <Checkbox label="Died" checked={edit.died} onChange={(e) => setEdit({ ...edit, died: e.target.checked })} />
          </div>
          <div>
            <Label>Recordable</Label>
            <Segmented
              label="Recordable"
              size="md"
              fill
              value={edit.recordable || "rule"}
              onChange={(v) => setEdit({ ...edit, recordable: v === "rule" ? "" : v })}
              options={[
                { value: "rule", label: `Rule says ${rule ? "yes" : "no"}` },
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
              ]}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
