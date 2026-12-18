"use client";

import { useEffect, useState } from "react";

import { JtLink } from "@/components/JtLink";
import {
  Banner,
  Button,
  Input,
  Label,
  SectionHeading,
} from "@/components/ui";
import { BLANK_INQUIRY, type InquiryFields } from "@/lib/leadInquiry";
import type { CustomerHit } from "@/lib/leadPush";
import { LeadIntakeForm } from "./LeadIntakeForm";
import type { Inquiry } from "./leadsModel";

/* --------------------------------------------------------- local lead panel */

/**
 * Everything you can do to a lead that lives only here: push it to JobTread,
 * correct what was logged, or drop it if it was a mistake.
 *
 * The push is the only action on this page that writes to JobTread, and it
 * creates a customer in the live org, so it asks first. Two answers from the
 * server get special handling rather than being shown as plain errors:
 *  • a same-name customer already in JobTread — offered as "create anyway",
 *    because sometimes it really is a second project for a second Jack Warner.
 *  • a preview (a dry run, or the write gate being closed) — shown as the list
 *    of calls it WOULD make, with nothing sent.
 */
export function LocalLeadPanel({
  inquiry,
  qualified,
  onChanged,
}: {
  inquiry: Inquiry;
  /** Push to JobTread shows only once the lead is marked Qualified. */
  qualified: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [duplicates, setDuplicates] = useState<{ id: string; name: string }[]>([]);
  const [plan, setPlan] = useState<{ label: string; query: unknown }[] | null>(null);
  /* The push asks first: is this person already a customer? "ask" → "pick" (search
     and choose one) → "connect" (confirm), or "ask" → "create" (confirm a new one). */
  const [step, setStep] = useState<"" | "ask" | "pick" | "connect" | "create">("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<CustomerHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [picked, setPicked] = useState<CustomerHit | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditing] = useState(false);

  // Search the org's customers while the picker is open. Debounced; a stale
  // answer (the box moved on while it was in flight) is dropped.
  useEffect(() => {
    if (step !== "pick") return;
    const text = q.trim();
    if (text.length < 2) {
      setHits([]);
      setSearchErr("");
      return;
    }
    let live = true;
    const id = setTimeout(async () => {
      setSearching(true);
      setSearchErr("");
      try {
        const res = await fetch(`/api/leads/customers?q=${encodeURIComponent(text)}`);
        const json = await res.json();
        if (!live) return;
        if (!res.ok) setSearchErr(json.error ?? "Search failed");
        else setHits(json.customers ?? []);
      } catch (e) {
        if (live) setSearchErr(e instanceof Error ? e.message : "Network error");
      } finally {
        if (live) setSearching(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [q, step]);

  async function push(
    opts: { dryRun?: boolean; force?: boolean; existingAccountId?: string } = {},
  ) {
    setBusy(true);
    setErr("");
    setOk("");
    setPlan(null);
    setWarnings([]);
    if (!opts.dryRun) setStep("");
    try {
      const res = await fetch("/api/leads/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inquiryId: inquiry.id, ...opts }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Push failed");
        setDuplicates(json.needsForce ? (json.duplicates ?? []) : []);
        return;
      }
      setDuplicates([]);
      if (json.previewed) {
        setPlan(json.plan ?? []);
        setOk(
          json.writesEnabled
            ? "Preview only — nothing was sent to JobTread."
            : "Writes to JobTread are switched off, so nothing was sent. This is what it would do.",
        );
        return;
      }
      setWarnings(json.warnings ?? []);
      setOk(
        json.connected
          ? `Connected to ${picked?.name ?? "the customer"} in JobTread.`
          : "Customer created in JobTread.",
      );
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(fields: InquiryFields): Promise<string | null> {
    try {
      const res = await fetch("/api/leads/inquiries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: inquiry.id, ...fields }),
      });
      const json = await res.json();
      if (!res.ok) return json.error ?? "Could not save";
      setEditing(false);
      onChanged();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Network error";
    }
  }

  async function remove() {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/leads/inquiries?id=${encodeURIComponent(inquiry.id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? "Could not delete");
        return;
      }
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
      setConfirmingDelete(false);
    }
  }

  if (editing) {
    return (
      <section className="space-y-2">
        <SectionHeading>Edit lead</SectionHeading>
        <LeadIntakeForm
          // Only the answer fields — an Inquiry also carries provenance and
          // review state, which the form has no business holding.
          initial={Object.fromEntries(
            (Object.keys(BLANK_INQUIRY) as (keyof InquiryFields)[]).map((k) => [k, inquiry[k]]),
          )}
          submitLabel="Save changes"
          onSave={saveEdit}
          onCancel={() => setEditing(false)}
        />
      </section>
    );
  }

  return (
    <section className="space-y-2">
      <SectionHeading>Not in JobTread yet</SectionHeading>

      {err && <Banner tone="error">{err}</Banner>}
      {ok && <Banner tone={plan ? "info" : "success"}>{ok}</Banner>}
      {warnings.length > 0 && (
        <Banner tone="warning">
          The customer was created, but:
          <ul className="mt-1 list-disc pl-4">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          Worth fixing by hand in JobTread.
        </Banner>
      )}

      {duplicates.length > 0 && (
        <Banner tone="warning">
          JobTread already has{" "}
          {duplicates.map((d, i) => (
            <span key={d.id}>
              {i > 0 && ", "}
              <JtLink
                href={`https://app.jobtread.com/customers/${d.id}`}
                className="font-semibold underline"
              >
                {d.name}
              </JtLink>
            </span>
          ))}
          . Push anyway only if this is a different customer.
          <div className="mt-2">
            <Button size="sm" variant="danger" onClick={() => void push({ force: true })} disabled={busy}>
              Create anyway
            </Button>
          </div>
        </Banner>
      )}

      {plan && (
        <details className="text-xs">
          <summary className="cursor-pointer font-semibold text-neutral-600 dark:text-neutral-300">
            {plan.length} call{plan.length === 1 ? "" : "s"} it would make
          </summary>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            {plan.map((step) => (
              <li key={step.label} className="text-neutral-600 dark:text-neutral-400">
                {step.label}
              </li>
            ))}
          </ol>
        </details>
      )}

      {step === "ask" ? (
        <div className="space-y-2">
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Is <span className="font-semibold">{inquiry.name}</span> already a customer in
            JobTread?
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                setQ(inquiry.name);
                setPicked(null);
                setStep("pick");
              }}
            >
              Yes, pick the customer
            </Button>
            <Button size="sm" variant="outline" onClick={() => setStep("create")}>
              No, create a new one
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : step === "pick" ? (
        <div className="space-y-2">
          <Label htmlFor={`cust-${inquiry.id}`}>Find the existing customer</Label>
          <Input
            id={`cust-${inquiry.id}`}
            placeholder="Start typing a customer name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {searchErr && <Banner tone="error">{searchErr}</Banner>}
          {searching ? (
            <p className="text-xs text-neutral-500">Searching…</p>
          ) : q.trim().length < 2 ? null : hits.length === 0 && !searchErr ? (
            <p className="text-xs italic text-neutral-500">No customer matches that name.</p>
          ) : (
            <ul className="max-h-60 space-y-1 overflow-y-auto">
              {hits.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPicked(h);
                      setStep("connect");
                    }}
                    className="w-full rounded-control bg-neutral-50 px-2.5 py-2 text-left text-xs hover:bg-neutral-100 dark:bg-white/5 dark:hover:bg-white/10"
                  >
                    <div className="font-semibold">{h.name}</div>
                    {h.address && <div className="text-neutral-500">{h.address}</div>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setStep("create")}>
              Not here — create a new one
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("")}>
              Cancel
            </Button>
          </div>
        </div>
      ) : step === "connect" && picked ? (
        <div className="space-y-2">
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            This connects <span className="font-semibold">{inquiry.name}</span> to the existing
            customer <span className="font-semibold">{picked.name}</span> in JobTread. It sets
            that customer&apos;s status to “New Lead” and adds these answers to the end of its
            Notes. It creates no new customer. There&apos;s no undo from here.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => void push({ existingAccountId: picked.id })}
              disabled={busy}
            >
              {busy ? "Connecting…" : "Yes, connect to this customer"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void push({ existingAccountId: picked.id, dryRun: true })}
              disabled={busy}
            >
              Preview
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("pick")} disabled={busy}>
              Back
            </Button>
          </div>
        </div>
      ) : step === "create" ? (
        <div className="space-y-2">
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            This creates <span className="font-semibold">{inquiry.name}</span> as a customer in
            JobTread, at status “New Lead”, with these answers in its Notes. There&apos;s no undo
            from here — deleting a customer is a JobTread job.
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void push()} disabled={busy}>
              {busy ? "Creating…" : "Yes, create the customer"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("")} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {qualified && (
            <>
              <Button size="sm" onClick={() => setStep("ask")} disabled={busy}>
                Push to JobTread
              </Button>
              <Button size="sm" variant="outline" onClick={() => void push({ dryRun: true })} disabled={busy}>
                Preview
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={busy}>
            Edit
          </Button>
          {confirmingDelete ? (
            <>
              <Button size="sm" variant="danger" onClick={() => void remove()} disabled={busy}>
                Delete for good
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmingDelete(false)}
                disabled={busy}
              >
                Keep
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirmingDelete(true)}
              disabled={busy}
            >
              Delete
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
