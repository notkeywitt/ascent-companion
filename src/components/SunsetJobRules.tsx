"use client";

/**
 * Sunset job rules — the dialog behind "Account jobs" on Sunset Statements.
 *
 * A Sunset invoice names only the account ("ASCENT - GORMLEY"). When that
 * customer has more than one job, the invoice waits for someone to pick one.
 * A rule here says "this account always bills to this job", and the invoice
 * reader sends the bill straight to that job as a draft.
 *
 * Reads and saves through /api/sunset-statements/job-rules (appscript
 * listSunsetJobRules / saveSunsetJobRules). Save replaces the whole list.
 */

import { useEffect, useMemo, useState } from "react";
import { Banner, Button, Dialog, IconButton, Input, Loading, Select } from "@/components/ui";
import { toast } from "@/components/Toast";

interface Rule {
  account: string;
  jtJobId: string;
}
interface RuleJob {
  jobId: string;
  name: string;
  customer: string;
}

/** "ASCENT - GORMLEY" → "GORMLEY": the part of the account name a rule keys on. */
export function sunsetAccountKey(name: string): string {
  return name.trim().replace(/^ascent\s*[-:]\s*/i, "").trim();
}

let rowSeq = 0;

export function SunsetJobRules({ onClose, accountNames }: { onClose: () => void; accountNames: string[] }) {
  const [rows, setRows] = useState<(Rule & { key: number })[]>([]);
  const [jobs, setJobs] = useState<RuleJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch("/api/sunset-statements/job-rules");
        const json = await res.json();
        if (!live) return;
        if (!res.ok) throw new Error(json.error || "Could not read the account jobs.");
        setJobs(json.jobs ?? []);
        setRows(
          (json.rules ?? []).map((r: { account: string; jtJobId: string }) => ({
            account: r.account,
            jtJobId: r.jtJobId,
            key: ++rowSeq,
          })),
        );
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Could not read the account jobs.");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  // Statement account names not yet given a job, offered as you type.
  const suggestions = useMemo(() => {
    const taken = new Set(rows.map((r) => sunsetAccountKey(r.account).toLowerCase()));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of accountNames) {
      const name = sunsetAccountKey(raw);
      const k = name.toLowerCase();
      if (!name || k === "small projects" || taken.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push(name);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }, [accountNames, rows]);

  // Jobs grouped by customer, so "Studio" reads as Genna Gormley's Studio.
  const groups = useMemo(() => {
    const m = new Map<string, RuleJob[]>();
    for (const j of jobs) {
      const c = j.customer || "Other";
      m.set(c, [...(m.get(c) ?? []), j]);
    }
    return Array.from(m.entries());
  }, [jobs]);

  function update(key: number, patch: Partial<Rule>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function save() {
    setError("");
    const clean = rows.map((r) => ({ account: sunsetAccountKey(r.account), jobId: r.jtJobId }));
    const blank = clean.find((r) => !r.account || !r.jobId);
    if (blank) {
      setError(blank.account ? `Pick a job for "${blank.account}".` : "Every row needs a Sunset account name.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/sunset-statements/job-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules: clean }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not save.");
      toast("Account jobs saved");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      onClose={onClose}
      busy={saving}
      size="lg"
      title="Sunset account jobs"
      description="Pick the job each Sunset account bills to. New invoices from that account go straight to that job instead of waiting for someone to choose."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || loading}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      }
    >
      {loading ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          {error && <Banner tone="error">{error}</Banner>}

          {rows.length === 0 && (
            <p className="text-sm text-neutral-500">
              No accounts yet. Every Sunset invoice for a customer with more than one job waits for a pick.
            </p>
          )}

          {rows.map((r) => (
            <div key={r.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                aria-label="Sunset account name"
                placeholder="Sunset account, e.g. Gormley"
                list="sunset-account-names"
                value={r.account}
                onChange={(e) => update(r.key, { account: e.target.value })}
                className="sm:w-48"
              />
              <div className="flex flex-1 items-center gap-1">
                <Select
                  aria-label={`Job for ${r.account || "this account"}`}
                  value={r.jtJobId}
                  onChange={(e) => update(r.key, { jtJobId: e.target.value })}
                >
                  <option value="">Pick a job…</option>
                  {groups.map(([customer, list]) => (
                    <optgroup key={customer} label={customer}>
                      {list.map((j) => (
                        <option key={j.jobId} value={j.jobId}>
                          {j.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
                <IconButton
                  tone="danger"
                  label={`Remove ${r.account || "this account"}`}
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" />
                  </svg>
                </IconButton>
              </div>
            </div>
          ))}

          <datalist id="sunset-account-names">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setRows((rs) => [...rs, { account: "", jtJobId: "", key: ++rowSeq }])}
          >
            Add account
          </Button>

          <p className="text-xs text-neutral-500">
            Invoices already waiting for a job are not moved. Pick their job under Bills → Inbox → Stuck.
          </p>
        </div>
      )}
    </Dialog>
  );
}
