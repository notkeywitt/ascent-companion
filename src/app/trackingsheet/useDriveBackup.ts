"use client";

import { useEffect, useState } from "react";

/**
 * The bill's backup in Google Drive — the filed PDF and the Customer/Job/month
 * folder around it. Fetched HERE rather than threaded from the two hosts: both
 * already fetch the JobTread attachment and would each need the same second
 * request, and this one is best-effort (null until it answers, "" for a link
 * Drive can't supply, and no error surface at all).
 *
 * The Assistant has no Drive grant, so /api/bill/drive asks the Apps Script web
 * app, which resolves both from the Expenditure row's file link.
 */
export interface DriveBackup {
  fileUrl: string;
  fileName: string;
  folderUrl: string;
  folderName: string;
}

export function useDriveBackup(docId: string | undefined): DriveBackup | null {
  const [drive, setDrive] = useState<DriveBackup | null>(null);
  useEffect(() => {
    let cancelled = false;
    setDrive(null);
    if (!docId) return;
    fetch(`/api/bill/drive?docId=${encodeURIComponent(docId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j) return;
        setDrive({
          fileUrl: j.fileUrl ?? "",
          fileName: j.fileName ?? "",
          folderUrl: j.folderUrl ?? "",
          folderName: j.folderName ?? "",
        });
      })
      .catch(() => {
        /* best-effort — no Drive links is fine */
      });
    return () => {
      cancelled = true;
    };
  }, [docId]);
  return drive;
}
