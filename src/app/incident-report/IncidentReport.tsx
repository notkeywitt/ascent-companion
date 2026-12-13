"use client";

import { useEffect, useState } from "react";

import { JobPicker } from "@/components/JobPicker";
import { toast } from "@/components/Toast";
import { Banner, Button, Card, Checkbox, FileDrop, Input, Label, PageHeader, Segmented, Select, Textarea } from "@/components/ui";
import { INJURY_KINDS, TREATMENTS, type IncidentInput, type InjuryKind, type Treatment } from "@/lib/incidentRules";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

/**
 * /incident-report — report an injury or a near miss from the phone. Every
 * role. Saves to the companion DB (/api/incidents), then each photo
 * (/api/incidents/photos). "Reported by" is the signed-in person. The office
 * reads the reports on /injury-log.
 */

type Employee = { id: string; name: string; position: string };

const OTHER = "__other__";
const FILE_ACCEPT = "image/jpeg,image/png,image/heic,image/webp,application/pdf";

/** Now, in the browser's own zone, as "YYYY-MM-DDTHH:MM". */
function now() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function errorOf(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j?.error) return String(j.error);
  } catch {}
  return `Failed (${res.status}).`;
}

export function IncidentReport() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [occurredAt, setOccurredAt] = useState(now);
  const [jobId, setJobId] = useState("");
  const [jobName, setJobName] = useState("");
  const [person, setPerson] = useState("");
  const [otherName, setOtherName] = useState("");
  const [whatHappened, setWhatHappened] = useState("");
  const [location, setLocation] = useState("");
  const [injury, setInjury] = useState<"no" | "yes">("no");
  const [bodyPart, setBodyPart] = useState("");
  const [injuryKind, setInjuryKind] = useState<InjuryKind | "">("");
  const [treatment, setTreatment] = useState<Treatment>("none");
  const [daysAway, setDaysAway] = useState("");
  const [daysLight, setDaysLight] = useState("");
  const [passedOut, setPassedOut] = useState(false);
  const [witnesses, setWitnesses] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    fetch("/api/employees")
      .then((r) => r.json())
      .then((j) => setEmployees(j.employees ?? []))
      .catch(() => {});
  }, []);

  function reset() {
    setOccurredAt(now());
    setJobId("");
    setJobName("");
    setPerson("");
    setOtherName("");
    setWhatHappened("");
    setLocation("");
    setInjury("no");
    setBodyPart("");
    setInjuryKind("");
    setTreatment("none");
    setDaysAway("");
    setDaysLight("");
    setPassedOut(false);
    setWitnesses("");
    setFiles([]);
    setFormKey((k) => k + 1);
  }

  async function submit() {
    const emp = employees.find((e) => e.name === person);
    const report: IncidentInput = {
      occurredAt,
      jobId,
      jobName,
      personEmployeeId: emp?.id ?? "",
      personName: person === OTHER ? otherName.trim() : person,
      personTitle: emp?.position ?? "",
      isEmployee: !!emp,
      whatHappened,
      location,
      injury: injury === "yes",
      bodyPart,
      injuryKind,
      treatment,
      daysAway: Number(daysAway) || 0,
      daysLight: Number(daysLight) || 0,
      lostConsciousness: passedOut,
      witnesses,
    };
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/incidents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(report),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      const { id } = await res.json();
      let failed = 0;
      for (const f of files) {
        const form = new FormData();
        form.set("incidentId", String(id));
        form.set("file", await shrinkPhoto(f));
        const up = await fetch("/api/incidents/photos", { method: "POST", body: form }).catch(() => null);
        if (!up?.ok) failed++;
      }
      toast(failed ? `Report sent, but ${failed} photo${failed === 1 ? "" : "s"} did not upload` : "Report sent", {
        tone: failed ? "error" : "success",
      });
      reset();
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the report.");
    } finally {
      setBusy(false);
    }
  }

  const hurt = injury === "yes";
  const ready = !!occurredAt && !!whatHappened.trim() && (!hurt || (person && (person !== OTHER || otherName.trim())));

  return (
    <div className="space-y-4">
      <PageHeader title="Incident Report" />
      {sent && <Banner tone="success">Report sent.</Banner>}
      {error && <Banner tone="error">{error}</Banner>}

      <Card key={formKey} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Date and time</Label>
            <Input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
          </div>
          <div>
            <Label>Job</Label>
            <JobPicker
              value={jobId}
              onChange={setJobId}
              onSelect={(j) => setJobName(j ? (j.customer ? `${j.customer} - ${j.name}` : j.name) : "")}
              includeAll={false}
              placeholder="Pick a job"
              showNearest
            />
          </div>
        </div>

        <div>
          <Label>Person hurt</Label>
          <Select value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">No one</option>
            {employees.map((e) => (
              <option key={e.id || e.name} value={e.name}>
                {e.name}
              </option>
            ))}
            <option value={OTHER}>Someone else (not an employee)</option>
          </Select>
          {person === OTHER && (
            <Input className="mt-2" placeholder="Their name" value={otherName} onChange={(e) => setOtherName(e.target.value)} />
          )}
        </div>

        <div>
          <Label>What happened</Label>
          <Textarea rows={4} maxLength={4000} value={whatHappened} onChange={(e) => setWhatHappened(e.target.value)} />
        </div>

        <div>
          <Label>Where on the site</Label>
          <Input value={location} placeholder="e.g. Garage roof" onChange={(e) => setLocation(e.target.value)} />
        </div>

        <div>
          <Label>Was anyone hurt?</Label>
          <Segmented
            label="Was anyone hurt?"
            size="md"
            fill
            value={injury}
            onChange={setInjury}
            options={[
              { value: "no", label: "No" },
              { value: "yes", label: "Yes" },
            ]}
          />
        </div>

        {hurt && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Body part</Label>
                <Input value={bodyPart} placeholder="e.g. Left hand" onChange={(e) => setBodyPart(e.target.value)} />
              </div>
              <div>
                <Label>Kind of injury</Label>
                <Select value={injuryKind} onChange={(e) => setInjuryKind(e.target.value as InjuryKind | "")}>
                  <option value="">Pick one</option>
                  {INJURY_KINDS.map((k) => (
                    <option key={k.key} value={k.key}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div>
              <Label>Treatment</Label>
              <Select value={treatment} onChange={(e) => setTreatment(e.target.value as Treatment)}>
                {TREATMENTS.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Days away from work</Label>
                <Input type="number" inputMode="numeric" min={0} value={daysAway} onChange={(e) => setDaysAway(e.target.value)} />
              </div>
              <div>
                <Label>Days on light duty</Label>
                <Input type="number" inputMode="numeric" min={0} value={daysLight} onChange={(e) => setDaysLight(e.target.value)} />
              </div>
            </div>
            <Checkbox label="Passed out or knocked out" checked={passedOut} onChange={(e) => setPassedOut(e.target.checked)} />
          </>
        )}

        <div>
          <Label>Witnesses</Label>
          <Input value={witnesses} onChange={(e) => setWitnesses(e.target.value)} />
        </div>

        <FileDrop
          label="Photos"
          hint={files.length ? `${files.length} photo${files.length === 1 ? "" : "s"}` : "Optional"}
          accept={FILE_ACCEPT}
          multiple
          onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 8))}
        />

        <Button className="w-full" onClick={submit} disabled={busy || !ready}>
          {busy ? "Sending…" : "Send report"}
        </Button>
      </Card>
    </div>
  );
}
