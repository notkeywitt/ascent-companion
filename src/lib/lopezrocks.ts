import { unstable_cache } from "next/cache";

import { LR_ORIGIN, LrNotAPage, parseLopezRocks, upstreamPath, type LrLink, type LrParsed } from "@/lib/lopezrocksParse";

/**
 * LopezRocks pages for /lopezrocks — the fetch and the cache. Server only.
 * The reading of a page is `src/lib/lopezrocksParse.ts`.
 *
 * ONE REQUEST PER PAGE PER 15 MINUTES, however many people are reading. The
 * parsed page sits in Next's Data Cache, which every lambda shares, so a team
 * of phones costs LopezRocks about what one visitor costs it.
 *
 * NEVER A STALE FIRST READ. The cache key carries the 15-minute slot (BUCKET).
 * A new slot has no copy, so the first reader waits for a fresh fetch. Next's
 * own revalidation would hand that reader the stored copy at any age, even
 * three days old, on a quiet page. When the fetch fails, the reader gets the
 * newest copy from the last few hours, marked with the time it was fetched
 * (`staleAt`). With no copy, the reader sees the "try again" notice.
 *
 * THE FIREWALL. LopezRocks sits behind a Sucuri firewall that answers some
 * requests from a server with a "checking your browser" page, or drops the
 * connection (2 of 10 in a test on 2026-09-27). Neither is stored: the fetch
 * throws, and a throw never enters the cache — so a page read once keeps
 * showing, and a page never read yet shows a "try again" notice. The reader
 * never tries to get past the check, and the request says who is asking
 * (USER_AGENT), because the site is a small not-for-profit that owes the app
 * nothing.
 */

const USER_AGENT =
  "AscentAssistant/1.0 (LopezRocks reader for Ascent Building Co. staff; +https://www.ascentbuildingco.com)";

// A phone is waiting on this, and the site answers in well under a second
// when it answers at all.
const TIMEOUT_MS = 8000;

async function load(path: string): Promise<LrParsed> {
  const started = Date.now();
  const res = await fetch(`${LR_ORIGIN}/${path}`, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    cache: "no-store", // the parsed page is cached below, not the raw HTML
    redirect: "manual", // the firewall's check arrives as a redirect
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  console.info(`[lopezrocks] ${path} ${res.status} ${Date.now() - started}ms`);
  if (res.status !== 200) throw new LrNotAPage(`LopezRocks answered ${res.status}`);
  return parseLopezRocks(await res.text());
}

const BUCKET_MS = 900_000;
// How many earlier slots to search for a copy when a fresh fetch fails.
const FALLBACK_SLOTS = 24; // 6 hours

type Stored = { at: number; parsed: LrParsed };

async function loadStored(path: string, _slot: number): Promise<Stored> {
  return { at: Date.now(), parsed: await load(path) };
}

class CacheMiss extends Error {
  override name = "CacheMiss";
}

// Bump the version whenever the parsed shape changes, so a deploy never draws
// a page from a copy the old parser made.
const cachedLoad = unstable_cache(loadStored, ["lopezrocks-page-v3"], { revalidate: BUCKET_MS / 1000 });

// Reads a slot's copy and never fetches: a miss throws, and a throw is never stored.
const peekStored = unstable_cache(
  async (_path: string, _slot: number): Promise<Stored> => {
    throw new CacheMiss();
  },
  ["lopezrocks-page-v3"],
  { revalidate: BUCKET_MS / 1000 },
);

export type LopezRocksResult =
  | { ok: true; data: LrParsed; /** Set when the copy is old: the time it was fetched. */ staleAt?: number }
  /** blocked: the firewall's check, or a page that is not LopezRocks'. */
  | { ok: false; reason: "blocked" | "timeout" | "error" };

async function newestOldCopy(path: string, slot: number): Promise<Stored | null> {
  for (let i = 1; i <= FALLBACK_SLOTS; i++) {
    try {
      return await peekStored(path, slot - i);
    } catch {
      // no copy in that slot; look further back
    }
  }
  return null;
}

/** One LopezRocks page, parsed — or why it could not be read this time. */
export async function getLopezRocksPage(link: LrLink): Promise<LopezRocksResult> {
  const path = upstreamPath(link);
  if (!path) return { ok: false, reason: "error" };
  const slot = Math.floor(Date.now() / BUCKET_MS);
  try {
    return { ok: true, data: (await cachedLoad(path, slot)).parsed };
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const old = await newestOldCopy(path, slot);
    if (old) return { ok: true, data: old.parsed, staleAt: old.at };
    if (name === "LrNotAPage") return { ok: false, reason: "blocked" };
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, reason: "timeout" };
    console.error("[lopezrocks]", path, err);
    return { ok: false, reason: "error" };
  }
}
