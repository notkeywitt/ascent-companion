"use client";

import { useEffect, useState } from "react";
import { Button, Input, Select } from "@/components/ui";

/**
 * "This vendor is in JobTread, under another name." A bill whose vendor didn't
 * resolve (the invoice reads "A1 Septic on Lopez LLC", JobTread calls it
 * "A1 Septic") gets pointed at the existing vendor instead of a duplicate being
 * created.
 *
 * The Apps Script `linkVendor` action does the work: it learns the name on the
 * Vendor Aliases tab, so the next invoice read under it lands on the same
 * vendor, and it moves every not-yet-pushed bill holding the name. Sheet only —
 * the bill reaches JobTread on its next push.
 *
 * With `suggestedName` it also offers "New vendor": the vendor is not in JobTread
 * at all, so create it (/api/vendor-create refuses a name JobTread already has),
 * then link the bill to it in the same step.
 *
 * `endpoint` is the route of the surface it sits on (/api/uncaptured,
 * /api/stuck-vendors), so it rides that surface's view gate.
 */
export function LinkVendor({
  expId,
  endpoint,
  onLinked,
  suggestedName,
}: {
  expId: string;
  endpoint: string;
  suggestedName?: string;
  onLinked: (linked: { vendorId: string; vendor: string; moved: string[] }) => void;
}) {
  const [vendors, setVendors] = useState<{ id: string; name: string }[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/vendors")
      .then((r) => r.json())
      .then((j) => setVendors(j.vendors ?? []))
      .catch(() => setError("Could not load the JobTread vendor list."));
  }, []);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState(suggestedName ?? "");
  const [newEmail, setNewEmail] = useState("");
  const [note, setNote] = useState("");

  async function link(accountId: string = pick) {
    if (!accountId || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expId, linkAccountId: accountId }),
      });
      const json = await res.json();
      if (!res.ok || json?.ok === false || json?.error) throw new Error(json?.error || "Could not link the vendor.");
      onLinked({ vendorId: String(json.vendorId), vendor: String(json.vendor), moved: json.moved ?? [] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  }

  async function createAndLink() {
    if (busy || !newName.trim()) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await fetch("/api/vendor-create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), email: newEmail.trim() }),
      });
      const json = await res.json();
      if (res.status === 409 && json?.existing?.id) {
        // JobTread already has it: point at the existing vendor, never a second copy.
        setVendors((prev) => (prev.some((v) => v.id === json.existing.id) ? prev : [...prev, json.existing]));
        setPick(String(json.existing.id));
        setCreating(false);
        setError(`JobTread already has a vendor called “${json.existing.name}”. It is picked below — press Link to use it.`);
        return;
      }
      if (!res.ok || json?.error) {
        throw new Error(
          res.status === 403
            ? "Saving to JobTread is switched off right now, so the vendor was not created."
            : json?.error || "JobTread would not create the vendor.",
        );
      }
      const made = { id: String(json.vendor.id), name: String(json.vendor.name ?? newName.trim()) };
      setVendors((prev) => [...prev, made]);
      setPick(made.id);
      setCreating(false);
      if (json.warning) setNote(String(json.warning));
      setBusy(false);
      await link(made.id);
      return;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    }
    setBusy(false);
  }

  if (creating) {
    return (
      <div className="space-y-2 rounded-control border border-line bg-page p-2.5 dark:bg-ink-overlay">
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Vendor name</span>
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} disabled={busy} />
        </label>
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Email (optional)</span>
          <Input
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="billing@vendor.com"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            disabled={busy}
          />
        </label>
        <p className="text-xs text-neutral-500">
          This adds a new vendor to JobTread and attaches this bill to it. Phone, address and insurance papers can be
          added afterward on the Vendors page.
        </p>
        {error && <p className="text-xs font-semibold text-danger">{error}</p>}
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void createAndLink()} disabled={busy || !newName.trim()}>
            {busy ? "Creating…" : "Create in JobTread"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setCreating(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Select value={pick} onChange={(e) => setPick(e.target.value)} disabled={busy} className="min-w-0 flex-1">
          <option value="">{vendors.length ? "Pick the JobTread vendor…" : "Loading vendors…"}</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="secondary" onClick={() => void link()} disabled={!pick || busy}>
          {busy ? "Linking…" : "Link"}
        </Button>
        {suggestedName && (
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)} disabled={busy}>
            New vendor
          </Button>
        )}
      </div>
      {note && <p className="mt-1 text-xs font-semibold text-warn">{note}</p>}
      {error && <p className="mt-1 text-xs font-semibold text-danger">{error}</p>}
    </div>
  );
}
