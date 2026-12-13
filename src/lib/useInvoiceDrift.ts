"use client";

import { useCallback, useEffect, useState } from "react";
import type { DriftMarks } from "@/lib/invoiceDrift";

export type { DriftMarks };

const EMPTY: DriftMarks = { jobs: {}, bills: {}, time: {} };

/**
 * The draft-invoice marks a page shows (src/lib/invoiceDrift.ts): which jobs,
 * bills and time entries no longer match their draft client invoice.
 *
 * Reads the stored marks at once, then asks the server to check every draft
 * (it does so at most every 10 minutes) and reads them again. `recheck(jobId)`
 * checks one job now, after an edit on the page. Off (`enabled` false) for a
 * person without Bill Management: the route is theirs only.
 */
export function useInvoiceDrift(enabled: boolean) {
  const [marks, setMarks] = useState<DriftMarks>(EMPTY);

  const post = useCallback(async (body: Record<string, unknown>) => {
    try {
      const r = await fetch("/api/invoice-draft/drift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (j?.marks) setMarks(j.marks);
    } catch {
      /* the marks stay as they were */
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const j = await (await fetch("/api/invoice-draft/drift", { cache: "no-store" })).json();
      if (j?.marks) setMarks(j.marks);
    } catch {
      /* the marks stay as they were */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload().then(() => post({ sweep: true }));
  }, [enabled, reload, post]);

  const recheck = useCallback((jobId: string) => (enabled && jobId ? post({ jobId }) : Promise.resolve()), [enabled, post]);

  return { marks: enabled ? marks : EMPTY, reload, recheck };
}
