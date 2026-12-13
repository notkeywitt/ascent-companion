"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { toast } from "@/components/Toast";
import { Banner, Button, Input } from "@/components/ui";
import { parseJobFolderName } from "@/lib/jobFolder";

/**
 * The job's Drive folder on the Jobs page's job card: a link once the job has
 * one, else "Make job folder" — a name like "2026-04 Berger" to check, then
 * Apps Script copies the job template into "6) Projects/Jobs"
 * (/api/jobs-hub/job-folder). Office and admin only: the caller checks.
 */

interface Folder {
  id: string;
  name: string;
  url: string;
}

const linkCls = "text-[12px] font-semibold text-neutral-600 hover:text-accent dark:text-neutral-300";

export function JobFolderButton({ jobId, jobName, customer }: { jobId: string; jobName: string; customer: string }) {
  // undefined = still reading; null = the job has no folder yet.
  const [folder, setFolder] = useState<Folder | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/jobs-hub/job-folder?jobId=${encodeURIComponent(jobId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && setFolder(d ? (d.folder ?? null) : undefined))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  if (folder === undefined) return null;
  if (folder) {
    return (
      <a href={folder.url} target="_blank" rel="noreferrer" className={`mt-1 block truncate ${linkCls}`}>
        {folder.name} ↗
      </a>
    );
  }

  const start = async () => {
    setOpen(true);
    setError("");
    setName("");
    setBusy(true);
    try {
      const r = await fetch(
        `/api/jobs-hub/job-folder?jobId=${encodeURIComponent(jobId)}&customer=${encodeURIComponent(customer)}`,
      );
      const d = await r.json();
      if (d.folder) {
        setFolder(d.folder);
        setOpen(false);
      } else setName(d.suggested ?? "");
    } catch {
      setError("Couldn't suggest a name. Type one like 2026-04 Berger.");
    } finally {
      setBusy(false);
    }
  };

  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/jobs-hub/job-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, jobName, name }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.folder) {
        setError(d.error ? `Couldn't make the folder. ${d.error}` : "Couldn't make the folder.");
        return;
      }
      setFolder(d.folder);
      setOpen(false);
      toast("Folder made");
    } catch {
      setError("Couldn't make the folder.");
    } finally {
      setBusy(false);
    }
  };

  const valid = !!parseJobFolderName(name);
  return (
    <>
      <Button variant="ghost" size="xs" onClick={start} className="mt-1 -ml-2 self-start">
        Make job folder
      </Button>
      {open && (
        <Dialog
          size="sm"
          busy={busy}
          onClose={() => setOpen(false)}
          title="Make job folder"
          footer={
            <div className="grid w-full grid-cols-2 gap-2">
              <Button variant="secondary" className="w-full" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button className="w-full" onClick={make} disabled={busy || !valid}>
                {busy && name ? "Making…" : "Make folder"}
              </Button>
            </div>
          }
        >
          <label className="block text-sm font-medium" htmlFor="job-folder-name">
            Folder name
          </label>
          <Input
            id="job-folder-name"
            className="mt-1"
            value={name}
            placeholder={busy ? "Reading…" : "2026-04 Berger"}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && valid && !busy && make()}
            disabled={busy}
          />
          {error && (
            <Banner tone="error" className="mt-3">
              {error}
            </Banner>
          )}
        </Dialog>
      )}
    </>
  );
}
