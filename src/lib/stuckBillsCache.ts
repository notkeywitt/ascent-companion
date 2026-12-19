import { revalidateTag, unstable_cache } from "next/cache";
import { callAppsScriptOrThrow } from "@/lib/appsScript";

/**
 * The two stuck-bill lists (held for a job, never pushed), read from Apps
 * Script once a minute and shared by every reader on the server: the Inbox →
 * Stuck page (/api/needs-project, /api/uncaptured) and Needs attention's count
 * (lib/homeAttention). Each Apps Script read takes seconds, and the page used to
 * repeat the two reads Needs attention had just made.
 *
 * Every write that adds or removes a stuck bill drops the copy
 * (`dropStuckBillsCache`). A failed read throws, so it is never kept. A bill
 * that left the queue some other way inside the minute still answers "already
 * in JobTread" when acted on, and the page drops it (lib/stuckBills `isStale`).
 */
export type StuckList = { ok?: boolean; items?: Record<string, unknown>[]; scanned?: number; since?: string };
type StuckAction = "listNeedsProject" | "listUncaptured";

const TAG = "stuck-bills";

const cached = unstable_cache((action: StuckAction) => callAppsScriptOrThrow<StuckList>({ action }), ["stuck-bills"], {
  revalidate: 60,
  tags: [TAG],
});

/** One list. `fresh` (the page's Refresh button) skips the copy and replaces it. */
export async function readStuckList(action: StuckAction, fresh = false): Promise<StuckList> {
  if (!fresh) return cached(action);
  const r = await callAppsScriptOrThrow<StuckList>({ action });
  revalidateTag(TAG);
  return r;
}

export function dropStuckBillsCache(): void {
  revalidateTag(TAG);
}
