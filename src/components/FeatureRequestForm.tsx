"use client";

import { useState } from "react";

import { Button, inputCls } from "@/components/ui";

/**
 * The new Feature Request form. One form, two places: the /requests page and
 * the admin's Home button (OfficeHome), which opens it in a sheet.
 * Posts to /api/feature-requests and calls `onDone` after a save.
 * `initial` fills it in (Page Map's plan); a long plan gets a taller box.
 */
export function FeatureRequestForm({
  onDone,
  initial,
  className = "",
}: {
  onDone: () => void;
  /** Opens filled in (Page Map's "Send to Feature Requests"). */
  initial?: { title: string; detail: string };
  className?: string;
}) {
  const [form, setForm] = useState(initial ?? { title: "", detail: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/feature-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setForm({ title: "", detail: "" });
      onDone();
    } catch {
      setError("The request did not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={create} className={`space-y-2 ${className}`}>
      <input
        autoFocus
        value={form.title}
        onChange={(e) => setForm({ ...form, title: e.target.value })}
        placeholder="What do you want? (required)"
        className={inputCls}
      />
      <textarea
        value={form.detail}
        onChange={(e) => setForm({ ...form, detail: e.target.value })}
        placeholder="Any details — where it goes, how it should work…"
        rows={initial?.detail ? 10 : 3}
        className={inputCls}
      />
      {error && <p className="text-[12px] text-danger">{error}</p>}
      <Button type="submit" className="w-full" disabled={saving}>
        {saving ? "Saving…" : "Submit request"}
      </Button>
    </form>
  );
}
