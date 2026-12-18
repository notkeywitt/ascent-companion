import { type Option } from "@/components/CostCodeSelect";

export interface Line {
  id: string;
  name?: string;
  cost?: number;
  quantity?: number;
  unitCost?: number;
  costCode?: { number?: string; name?: string } | null;
  jobCostItem?: { id?: string } | null;
}
export interface Header {
  id: string;
  name?: string;
  subject?: string;
  fromName?: string;
  /** The bill's own job and its customer. */
  jobName?: string;
  customerName?: string;
  number?: string;
  externalId?: string;
  status?: string;
  cost?: number;
  issueDate?: string;
  /** JobTread's "Payment Due" — when the vendor's invoice is due. Empty when the
   *  bill runs on net terms instead. */
  dueDate?: string;
  /** Net terms in days, set only when there is no explicit due date. */
  dueDays?: number | null;
  qboIsIgnored?: boolean;
  /** QuickBooks "Push as": "bill" | "purchase" (Expense) | null (Bill). */
  qboDocumentType?: string | null;
  /** Legacy document tax field — non-zero only on a bill pushed before 2026-09-05.
   *  A bill's real sales tax comes off its 88 80 00 line (splitSalesTax). */
  nonRecoverableTax?: number;
  /** JobTread's "Record Tax" toggle. On means the bill shows a document tax row —
   *  which the 88 80 00 model forbids, so a Save turns it off. */
  recordsTax?: boolean;
}
export interface FileNode {
  id: string;
  name?: string;
  type?: string;
  url?: string;
  /** JobTread's own flat render of the file — page 1 as a JPEG. See BillFile in
   *  src/lib/jobtread.ts, and InvoiceViewer.tsx for why the scan is never
   *  iframed. */
  imageUrl?: string | null;
}

/** Everything /api/bill returns — the whole bill view in one payload. */
export interface BillPayload {
  header?: Header | null;
  lines?: Line[];
  budget?: Option[];
  costToComplete?: Record<string, { budget: number; actual: number; remaining: number }>;
  files?: FileNode[];
  /** The bill's own job, resolved server-side — present even when the link that
   *  opened this page carried no ?jobId. */
  jobId?: string;
  /** That job's Phase — what decides whether this bill's sales tax is recoverable. */
  jobPhase?: string;
  writesEnabled?: boolean;
  reviewed?: boolean;
  saved?: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// BILL PAYLOAD CACHE
// Coding is a queue: the bill you open next is almost always the one ‹ prev /
// next › points at. So keep recent payloads here and fetch the neighbours in the
// background while you read the current bill — stepping through the queue then
// costs a state update instead of a round trip. Entries are short-lived, and a
// cache hit still revalidates behind the scenes, so a stale read (someone edited
// the bill in JobTread meanwhile) corrects itself a few hundred ms after landing.
// Module scope, so it survives navigation between bills but not a page reload.
// ---------------------------------------------------------------------------
const BILL_CACHE_TTL_MS = 30_000;
export const billCache = new Map<string, { at: number; payload: BillPayload }>();
const billCacheKey = (docId: string, jobId: string) => `${docId}|${jobId}`;

export async function fetchBillPayload(docId: string, jobId: string): Promise<BillPayload> {
  const res = await fetch(
    `/api/bill?docId=${encodeURIComponent(docId)}&jobId=${encodeURIComponent(jobId)}`,
  );
  const json = (await res.json()) as BillPayload;
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  billCache.set(billCacheKey(docId, jobId), { at: Date.now(), payload: json });
  return json;
}

export function cachedBillPayload(docId: string, jobId: string): BillPayload | null {
  const key = billCacheKey(docId, jobId);
  const hit = billCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > BILL_CACHE_TTL_MS) {
    billCache.delete(key);
    return null;
  }
  return hit.payload;
}

/** Warm a bill into the cache ahead of a click — /bills does this down its list. */
export function prefetchBill(docId: string, jobId: string): Promise<unknown> {
  if (cachedBillPayload(docId, jobId)) return Promise.resolve();
  return fetchBillPayload(docId, jobId).catch(() => {
    /* best-effort; opening the bill retries and shows any error */
  });
}

// In the side panel, ask the extension to open a bill in the docked JobTread
// window (no-op on mobile / standalone).
export function driveMainWindowToDoc(jobId: string, docId: string) {
  try {
    if (typeof window !== "undefined" && window.top !== window.self && jobId) {
      window.parent.postMessage(
        { type: "ascentOpenJtDoc", href: `https://app.jobtread.com/jobs/${jobId}/documents/${docId}` },
        "*",
      );
    }
  } catch {
    /* unframed — ignore */
  }
}

// Ask the extension to reload the docked JobTread tab so JobTread's page shows
// what the assistant just wrote (its SPA doesn't live-update from API writes).
export function reloadJtWindow() {
  try {
    if (typeof window !== "undefined" && window.top !== window.self) {
      window.parent.postMessage({ type: "ascentReloadJt" }, "*");
    }
  } catch {
    /* unframed — ignore */
  }
}
