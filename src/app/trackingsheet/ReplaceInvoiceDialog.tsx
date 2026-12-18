"use client";

import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { FileDrop } from "@/components/FileDrop";
import { Button, IconButton, Label, QuietInput } from "@/components/ui";
import { money } from "@/lib/money";
import type { BillFile, CodingLine } from "./BillCodingCard";

interface Row {
  /** The line's JobTread id; absent on a line added here. */
  id?: string;
  name: string;
  quantity: string;
  unitCost: string;
  removed: boolean;
}

const amount = (r: Row) => (Number(r.quantity) || 0) * (Number(r.unitCost) || 0);

/**
 * Replace Invoice: a subcontractor sent an updated invoice for this bill. The
 * office picks the new file and fixes the lines to match it; Save writes both
 * (/api/bill/replace-invoice). The old file comes off the bill in JobTread, and
 * the sync swaps and renames the Drive copy. Changed lines keep their coding;
 * a new line lands uncoded, for the board to code like any other.
 */
export function ReplaceInvoiceDialog({
  docId,
  lines,
  onClose,
  onSaved,
}: {
  docId: string;
  lines: CodingLine[];
  onClose: () => void;
  /** After a save: what to say, and the bill's files as they are now. */
  onSaved: (msg: string, files: BillFile[] | null) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<Row[]>(() =>
    lines.map((l) => ({
      id: l.id,
      name: l.name ?? "",
      quantity: String(l.quantity ?? 1),
      unitCost: String(l.unitCost ?? l.cost ?? 0),
      removed: false,
    })),
  );
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  const set = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = rows.filter((r) => !r.removed).reduce((s, r) => s + amount(r), 0);
  const was = lines.reduce((s, l) => s + (l.cost || 0), 0);

  const save = async () => {
    if (!file) return;
    setSaving(true);
    setMsg("");
    const changes = {
      edits: rows.filter((r) => r.id && !r.removed).map((r) => ({
        id: r.id,
        name: r.name,
        quantity: r.quantity,
        unitCost: r.unitCost,
      })),
      deletes: rows.filter((r) => r.id && r.removed).map((r) => r.id),
      adds: rows.filter((r) => !r.id && !r.removed).map((r) => ({
        name: r.name,
        quantity: r.quantity,
        unitCost: r.unitCost,
      })),
    };
    const form = new FormData();
    form.set("docId", docId);
    form.set("file", file);
    form.set("changes", JSON.stringify(changes));
    try {
      const r = await fetch("/api/bill/replace-invoice", { method: "POST", body: form });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      const f = await fetch(`/api/bill/files?docId=${encodeURIComponent(docId)}`)
        .then((x) => x.json())
        .catch(() => null);
      const warnings: string[] = j.warnings ?? [];
      onSaved(["Invoice replaced. Drive will show the new file within a few minutes.", ...warnings].join(" "), f?.files ?? null);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not replace the invoice.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      size="lg"
      busy={saving}
      onClose={onClose}
      title="Replace invoice"
      description="Upload the updated invoice and change the lines to match it. The old file is replaced in JobTread and Google Drive."
      footer={
        <>
          <Button variant="secondary" size="xs" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button size="xs" disabled={saving || !file} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <FileDrop
        label={file ? file.name : "Choose the new invoice"}
        hint="PDF, or a JPEG or PNG photo"
        accept="application/pdf,image/jpeg,image/png"
        disabled={saving}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />

      <div className="mt-4 mb-1 flex items-baseline justify-between gap-2">
        <Label>Lines</Label>
        <span className="text-xs text-neutral-500">
          Total {money(total)}
          {Math.abs(total - was) >= 0.005 && <> (was {money(was)})</>}
        </span>
      </div>
      <div className="divide-y divide-line-soft">
        {rows.map((r, i) => (
          <div
            key={r.id ?? `new-${i}`}
            className={
              "grid grid-cols-[1fr_1fr_auto] items-center gap-1.5 py-1.5 sm:grid-cols-[1fr_4rem_6rem_auto]" +
              (r.removed ? " opacity-40" : "")
            }
          >
            <QuietInput
              aria-label="Description"
              className="col-span-3 sm:col-span-1"
              value={r.name}
              placeholder="Description"
              disabled={r.removed || saving}
              onChange={(e) => set(i, { name: e.target.value })}
            />
            <QuietInput
              aria-label="Quantity"
              inputMode="decimal"
              value={r.quantity}
              disabled={r.removed || saving}
              onChange={(e) => set(i, { quantity: e.target.value })}
            />
            <QuietInput
              aria-label="Unit cost"
              inputMode="decimal"
              value={r.unitCost}
              disabled={r.removed || saving}
              onChange={(e) => set(i, { unitCost: e.target.value })}
            />
            <IconButton
              label={r.removed ? "Keep this line" : "Remove this line"}
              tone={r.removed ? "default" : "danger"}
              disabled={saving}
              onClick={() => (r.id ? set(i, { removed: !r.removed }) : setRows((rs) => rs.filter((_, j) => j !== i)))}
            >
              {r.removed ? "↺" : "✕"}
            </IconButton>
          </div>
        ))}
      </div>
      <Button
        variant="secondary"
        size="xs"
        className="mt-2"
        disabled={saving}
        onClick={() => setRows((rs) => [...rs, { name: "", quantity: "1", unitCost: "", removed: false }])}
      >
        Add line
      </Button>
      <p className="mt-2 text-[11px] text-neutral-500">
        Changed lines keep their cost code. New lines need coding after you save.
      </p>
      {msg && <p className="mt-1.5 text-[11px] text-danger">{msg}</p>}
    </Dialog>
  );
}
