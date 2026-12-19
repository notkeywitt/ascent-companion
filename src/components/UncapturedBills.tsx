"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Banner, Button, CountBadge, Notice } from "@/components/ui";
import { useStuckBills, useStuckLoader } from "@/components/StuckBillDialog";
import { money } from "@/lib/money";
import { openStuck } from "@/lib/stuckBills";

/**
 * "Not in JobTread" — the job board's notice of this job's captured bills that
 * never pushed. Every row is a real cost missing from the client invoice you
 * are about to stage. It ignores the month picker on purpose: these rows go
 * stale because nothing looks at them, and several carry the wrong billing
 * period. "Fix" opens the stuck-bill pop-up (components/StuckBillDialog) on
 * this job's bills, one at a time; the lines are edited and pushed there.
 */
export function UncapturedBills({ jobId }: { jobId?: string } = {}) {
  const stuck = useStuckBills();
  const reload = useStuckLoader();

  useEffect(() => {
    void reload();
  }, [reload]);

  const all = stuck.never ?? [];
  const shown = jobId ? all.filter((b) => b.jtJobId === jobId) : all;
  const elsewhere = all.length - shown.length;
  const total = shown.reduce((s, b) => s + (b.amount || 0), 0);

  // The scan failed. Never mistakable for an all-clear: this queue is the only
  // thing watching these rows. The likely cause is the Apps Script web app not
  // carrying the action yet (clasp push does not advance the deployment).
  if (stuck.neverError) {
    const notDeployed = /unknown action/i.test(stuck.neverError);
    return (
      <Banner tone="error" className="mb-4">
        <span className="block font-semibold">Couldn’t check for unpushed bills</span>
        <span className="mt-0.5 block text-xs">
          {notDeployed
            ? "The Apps Script web app doesn’t have this action yet — redeploy it (clasp deploy -i …), since clasp push alone doesn’t advance the versioned deployment."
            : stuck.neverError}
        </span>
        <span className="mt-1 block text-xs opacity-80">
          Until this succeeds, treat the absence of a queue as unknown, not as clear.
        </span>
        <Button variant="ghost" size="xs" className="mt-2" onClick={() => void reload()} disabled={stuck.loading}>
          {stuck.loading ? "Retrying…" : "Retry"}
        </Button>
      </Banner>
    );
  }

  // First load or all clear: show nothing. This queue is only worth screen
  // space when a bill actually needs pushing.
  if (shown.length === 0) return null;

  return (
    <section className="mb-4">
      <Notice
        title={
          <span className="flex items-center gap-2">
            Not in JobTread
            <CountBadge n={shown.length} />
          </span>
        }
        action={{ label: "Fix", onClick: () => openStuck(shown[0].expId, shown.map((b) => b.expId)) }}
      >
        <span className="block text-xs">
          {money(total)} of ingested bills never pushed — missing from {jobId ? "this job’s invoice" : "these invoices"}
        </span>
        {stuck.scan && (
          <span className="mt-0.5 block text-[11px] opacity-70">
            of {stuck.scan.scanned.toLocaleString("en-US")} checked
            {stuck.scan.since ? ` since ${stuck.scan.since}` : ""} · {stuck.scan.at}
          </span>
        )}
        {elsewhere > 0 && (
          <Link href="/email?section=stuck" className="mt-1 block text-xs font-semibold text-accent dark:text-accent-soft">
            {elsewhere} on other jobs →
          </Link>
        )}
      </Notice>
    </section>
  );
}
