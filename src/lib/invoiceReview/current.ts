/**
 * A month's review findings as they stand NOW: the last filed run, with
 * today's rulings ("Not an issue") and Claude's verdicts laid on top. The
 * Checks page opens with this, and Needs attention and the Warnings page tier
 * their invoice problems from it, so all three always agree, with no sync step.
 */
import { attachDispositions, readDispositions } from "./dispositions";
import { LENS_TIER, lensOf } from "./lens";
import { applyRulings, listRulings, type Ruling } from "./rulings";
import { readLatestRun } from "./runs";
import type { ReviewPayload } from "./types";

export async function currentRun(
  ym: string,
  rulings?: Ruling[],
): Promise<(ReviewPayload & { storedAt: string }) | null> {
  const stored = await readLatestRun(ym);
  if (!stored?.payload) return null;
  // Drop the run's own set-asides first, so a ruling lifted since comes back.
  const bare = stored.payload.findings.map(({ suppressedBy: _s, ...f }) => f);
  const ruled = applyRulings(bare, rulings ?? (await listRulings()));
  return {
    ...stored.payload,
    findings: attachDispositions(ruled, await readDispositions(ym)),
    storedAt: stored.ranAt,
  };
}

export type InboxTier = (typeof LENS_TIER)[keyof typeof LENS_TIER];

/**
 * For each month: finding key → its tier, or null when it is set aside.
 * A month with no filed run is absent (its inbox rows keep their own tiering).
 * A key missing from a month's map is not in its latest run.
 */
export async function reviewTiers(months: string[]): Promise<Map<string, Map<string, InboxTier | null>>> {
  const rulings = months.length ? await listRulings() : [];
  const out = new Map<string, Map<string, InboxTier | null>>();
  await Promise.all(
    months.map(async (ym) => {
      const run = await currentRun(ym, rulings);
      if (!run) return;
      const m = new Map<string, InboxTier | null>();
      for (const f of run.findings) {
        const lens = lensOf(f);
        m.set(f.key, lens === "set-aside" ? null : LENS_TIER[lens]);
      }
      out.set(ym, m);
    }),
  );
  return out;
}
