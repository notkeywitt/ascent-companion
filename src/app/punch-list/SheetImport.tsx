"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Dialog } from "@/components/Dialog";
import { Banner, Button, Input, Label, Select } from "@/components/ui";
import type { SheetColumn, SheetSetup } from "@/lib/punchSheet";

import { SheetLayoutEditor } from "./SheetLayoutEditor";
import { jobLabel, useJobs } from "./SheetPunchList";

/**
 * Import a Google Sheet as a punch list: paste the link of the office's COPY
 * of the customer's sheet, pick the job, check the columns the app guessed,
 * then Import. The values are copied into the app; the sheet is not changed.
 */

interface Preview {
  title: string;
  sheetTitle: string;
  gid: string;
  sheets: { gid: string; title: string }[];
  columns: SheetColumn[];
  setup: SheetSetup;
  rows: string[][];
  itemCount: number;
}

export function SheetImport({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const jobs = useJobs();
  const [url, setUrl] = useState("");
  const [jobId, setJobId] = useState("");
  const [title, setTitle] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const call = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/punch-list/sheets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(d.error || `Failed (${r.status}).`);
    return d;
  };

  const read = async (gid?: string) => {
    setBusy(true);
    setErr("");
    try {
      const d: Preview = await call({ action: "preview", url, gid });
      setPreview(d);
      if (!title) setTitle(d.title.replace(/[\s-]+$/, ""));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!preview) return;
    setBusy(true);
    setErr("");
    try {
      const job = jobs?.find((j) => j.id === jobId);
      const d = await call({
        action: "import",
        url,
        gid: preview.gid,
        title,
        jobId,
        jobName: job ? jobLabel(job) : "",
        columns: preview.columns,
        setup: preview.setup,
      });
      router.push(`/punch-list/${d.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const items = preview
    ? preview.rows.slice(preview.setup.headerRow).filter((r) => r.some((v) => String(v).trim()))
    : [];
  const titleCol = preview?.setup.titleCol ?? -1;

  return (
    <Dialog
      onClose={onClose}
      title="Import a Google Sheet"
      size="lg"
      busy={busy}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {preview ? (
            <Button onClick={doImport} disabled={busy || !title.trim()}>
              {busy ? "Importing…" : "Import"}
            </Button>
          ) : (
            <Button onClick={() => read()} disabled={busy || !url.trim()}>
              {busy ? "Reading…" : "Read the sheet"}
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-neutral-500">
          Use your own copy of the customer&apos;s sheet. The crew&apos;s changes are written to that copy, never to the
          customer&apos;s.
        </p>
        {err && <Banner tone="error">{err}</Banner>}
        <div>
          <Label>Sheet link</Label>
          <Input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setPreview(null);
            }}
            placeholder="https://docs.google.com/spreadsheets/d/…"
            inputMode="url"
          />
        </div>
        <div>
          <Label>Job</Label>
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)} aria-label="Job">
            <option value="">{jobs ? "Pick a job…" : "Loading jobs…"}</option>
            {(jobs ?? []).map((j) => (
              <option key={j.id} value={j.id}>
                {jobLabel(j)}
              </option>
            ))}
          </Select>
        </div>

        {preview && (
          <>
            {preview.sheets.length > 1 && (
              <div>
                <Label>Tab</Label>
                <Select value={preview.gid} onChange={(e) => read(e.target.value)} aria-label="Tab" disabled={busy}>
                  {preview.sheets.map((t) => (
                    <option key={t.gid} value={t.gid}>
                      {t.title}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label>Name in the app</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <Banner tone="info">
              Found {preview.itemCount} items
              {titleCol >= 0 && items.length > 0 && <>, starting with “{items[0][titleCol]}”</>}. Check the columns below.
            </Banner>
            <SheetLayoutEditor
              columns={preview.columns}
              setup={preview.setup}
              onChange={(columns, setup) => setPreview({ ...preview, columns, setup })}
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
