/**
 * STUCK BILLS — the one list behind Needs attention's "Bills that can't reach
 * JobTread" row, the Inbox → Stuck page and the per-job "Not in JobTread"
 * notice, and the one pop-up that fixes them (components/StuckBillDialog).
 *
 * Two kinds, both captured on the sheet and never in JobTread, so neither has a
 * JobTread bill to open yet:
 *   held  — ingestion could not work out the job (/api/needs-project). Pick it.
 *   never — has a job but the push never happened (/api/uncaptured). Check the
 *           lines and push.
 * Counted once by expId, held first — the same union lib/homeAttention counts.
 *
 * A plain module store (no React here): the page and the pop-up read the same
 * copy, so a bill fixed in the pop-up leaves the page's list too, and the
 * Needs attention count is re-read (forgetFact + ATTENTION_CHANGED).
 */

import { forgetFact } from "@/lib/homeFacts";

export interface HeldBill {
  kind: "held";
  expId: string;
  vendor: string;
  amount: number;
  date: string;
  driveUrl: string;
}

export interface StuckLine {
  lineId?: string;
  csi: string;
  description: string;
  amount: number;
}

export interface NeverBill {
  kind: "never";
  expId: string;
  vendor: string;
  vendorId: string;
  /** No JobTread account behind the vendor — the push fails until it's linked. */
  vendorUnmatched?: boolean;
  amount: number;
  date: string;
  status: string;
  projectId: string;
  projectName: string;
  customerName: string;
  jtJobId: string;
  billingMonth: number | null;
  billingYear: number | null;
  driveUrl: string;
  paymentReceipt: boolean;
  lines: StuckLine[];
}

export type StuckBill = HeldBill | NeverBill;

export interface StuckState {
  held: HeldBill[] | null;
  never: NeverBill[] | null;
  heldError: string;
  neverError: string;
  loading: boolean;
  /** When the lists were last read (ms), so the pop-up re-reads a stale copy on open. */
  loadedAt: number;
  /** Proof the never-pushed sweep ran: how many it checked, since when, at what time. */
  scan: { scanned: number; since: string; at: string } | null;
  /** The pop-up: which bill is showing ("" = the first), and the expIds it steps through (null = all). */
  open: { expId: string; only: string[] | null } | null;
}

/** Fired after a stuck bill is fixed, so every Needs attention list re-reads its count. */
export const ATTENTION_CHANGED = "attention:changed";

// A queue row is only actionable while it is still stuck. Both backend guards
// answer "already in JobTread" when a sync linked it while you were looking —
// that means it is handled, so the row drops rather than showing an error.
export const isStale = (err?: string) => /already in JobTread/i.test(err ?? "");

/** Held first, then never-pushed, each expId once. */
export function mergeStuck(held: HeldBill[] | null, never: NeverBill[] | null): StuckBill[] {
  const seen = new Set<string>();
  const out: StuckBill[] = [];
  for (const b of [...(held ?? []), ...(never ?? [])]) {
    if (seen.has(b.expId)) continue;
    seen.add(b.expId);
    out.push(b);
  }
  return out;
}

/** The bill to show once `gone` leaves `ids`: the one after it, else the one before, else none. */
export function nextAfter(ids: string[], gone: string): string | null {
  const i = ids.indexOf(gone);
  if (i < 0) return ids[0] ?? null;
  return ids[i + 1] ?? ids[i - 1] ?? null;
}

let state: StuckState = {
  held: null,
  never: null,
  heldError: "",
  neverError: "",
  loading: false,
  loadedAt: 0,
  scan: null,
  open: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<StuckState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function subscribeStuck(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
export const getStuck = () => state;

async function read<T>(url: string): Promise<{ data?: T; error?: string }> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok || json.ok === false) return { error: json.error ?? "Request failed" };
    return { data: json as T };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Network error" };
  }
}

let inflight: Promise<void> | null = null;

/**
 * Re-read the lists this person may see (each rides its own view). A read
 * already running is shared (the page and the pop-up mount together), unless
 * `fresh` (the Refresh button) asks the server to skip its one-minute copy.
 */
export function loadStuck(can: { held: boolean; never: boolean }, fresh = false): Promise<void> {
  if (inflight && !fresh) return inflight;
  const p = readStuck(can, fresh).finally(() => {
    if (inflight === p) inflight = null;
  });
  inflight = p;
  return p;
}

async function readStuck(can: { held: boolean; never: boolean }, fresh: boolean): Promise<void> {
  set({ loading: true });
  const q = fresh ? "?refresh=1" : "";
  const [h, n] = await Promise.all([
    can.held ? read<{ items?: Omit<HeldBill, "kind">[] }>(`/api/needs-project${q}`) : null,
    can.never ? read<{ items?: Omit<NeverBill, "kind">[]; scanned?: number; since?: string }>(`/api/uncaptured${q}`) : null,
  ]);
  set({
    loading: false,
    loadedAt: Date.now(),
    held: h?.data ? (h.data.items ?? []).map((b) => ({ ...b, kind: "held" as const })) : h ? state.held : [],
    heldError: h?.error ?? "",
    never: n?.data ? (n.data.items ?? []).map((b) => ({ ...b, kind: "never" as const })) : n ? state.never : [],
    neverError: n?.error ?? "",
    scan: n?.data
      ? {
          scanned: Number(n.data.scanned ?? 0),
          since: String(n.data.since ?? ""),
          at: new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
        }
      : n?.error
        ? null
        : state.scan,
  });
}

/** Tell every Needs attention list its count may have changed. */
export function attentionChanged(): void {
  forgetFact("attention");
  window.dispatchEvent(new Event(ATTENTION_CHANGED));
}

/** A bill left the queue (fixed, dismissed, deleted, or already in JobTread). */
export function dropStuck(expId: string): void {
  set({
    held: state.held && state.held.filter((b) => b.expId !== expId),
    never: state.never && state.never.filter((b) => b.expId !== expId),
  });
  attentionChanged();
}

/** Change never-pushed rows in place (a vendor link moves every row of that vendor). */
export function patchNever(expIds: string[], patch: Partial<NeverBill>): void {
  set({ never: state.never && state.never.map((b) => (expIds.includes(b.expId) ? { ...b, ...patch } : b)) });
}

/** Open the pop-up on one bill (or the first), stepping through `only` when given. */
export function openStuck(expId = "", only: string[] | null = null): void {
  set({ open: { expId, only } });
}
export function showStuck(expId: string): void {
  if (state.open) set({ open: { ...state.open, expId } });
}
export function closeStuck(): void {
  set({ open: null });
}
