import { auth } from "@/auth";
import { callAppsScript } from "@/lib/appsScript";
import { countOpenMarks } from "@/lib/billDeletions";
import { canSeeKind, kindHref, kindLabel, WARNING_KINDS } from "@/lib/attentionKinds";
import { kindFacts, type TierSplit } from "@/lib/attentionTriage";
import { list as listFindings, type FindingRow } from "@/lib/findings";
import { readDispositions } from "@/lib/invoiceReview/dispositions";
import { reviewTiers } from "@/lib/invoiceReview/current";
import { refreshSources } from "@/lib/findingSources";
import { listRequests } from "@/lib/leaveService";
import { resolveAllowedViews } from "@/lib/views";

/**
 * NEEDS ATTENTION — one row per kind of work waiting on the reader, each with
 * its count, counted on the server in one request (/api/attention). Home's
 * count, its sheet, the Office dashboard's card, the Bills hub and the lead /
 * field "Needs you" all read it (owner, 2026-12-09).
 *
 * Two kinds of row, one list, sorted money first (`order`):
 *   • work queues — `SOURCES` below, each counted from its own list;
 *   • warnings — the findings store (lib/findings), one row per source with
 *     its count. The plain names, gates and links are `WARNING_KINDS`
 *     (lib/attentionKinds). The items themselves are on the page a row opens.
 *
 * Reminders with a date (pay LSWDD, imports, the billing month, send day,
 * missing vendors) are not here: they are the reminder card (lib/reminders).
 *
 * Each row is gated by the view whose page it opens, checked here because no
 * middleware sits between this function and the reads. A source that fails or
 * runs past TIMEOUT_MS is left out: no row is the honest answer to "could not
 * check".
 */

export interface AttentionRow {
  key: string;
  label: string;
  href: string;
  count: number;
  detail: string;
  /** Requisitions only: the open ReqIDs, so the browser can count the ones
   *  this device has not seen (lib/requisitionsSeen keeps that per device). */
  ids?: string[];
  /** A warnings row, not a work queue: its items carry Later and ✕. */
  warning?: boolean;
  /** Warnings rows only, for lib/attentionTriage: the items by tier, how many
   *  were first seen in the last 24 hours, and the age in whole days of the
   *  oldest. A work queue has no first-seen date, so none of these. */
  split?: TierSplit;
  newToday?: number;
  oldestDays?: number;
}

const TIMEOUT_MS = 8_000;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Source = {
  key: string;
  view: string;
  /** Sort position, shared with WARNING_KINDS: money first. */
  order: number;
  /** Office and admin only: a count of everyone's items is office work. */
  officeOnly?: boolean;
  /** Admin only: work only an admin can do. */
  adminOnly?: boolean;
  label: string;
  href: string;
  load: (email: string) => Promise<Omit<AttentionRow, "key" | "label" | "href">>;
};

const SOURCES: Source[] = [
  {
    // Every ingested bill that is not in JobTread, counted once: the ones held
    // for a job decision (often a Sunset "Sold-To" with more than one job) and
    // the ones that never pushed. Both lists are on Inbox → Stuck. They used to
    // be a "Stuck" row plus one warning per bill (owner, 2026-12-09).
    key: "stuck",
    view: "needs-project",
    order: 20,
    label: "Bills that can't reach JobTread",
    href: "/email?section=stuck",
    load: async () => {
      type Items = { ok?: boolean; items?: { expId?: string }[]; error?: string };
      const [held, never] = await Promise.all([
        callAppsScript<Items>({ action: "listNeedsProject" }),
        callAppsScript<Items>({ action: "listUncaptured" }),
      ]);
      for (const [r, name] of [[held, "listNeedsProject"], [never, "listUncaptured"]] as const)
        if (r.error || !r.data?.ok) throw new Error(r.error || r.data?.error || `${name} failed`);
      const ids = new Set([...(held.data?.items ?? []), ...(never.data?.items ?? [])].map((b) => b.expId ?? ""));
      const n = ids.size;
      return { count: n, detail: `${plural(n, "bill")} not in JobTread` };
    },
  },
  {
    key: "time-off",
    view: "time-off-admin",
    order: 70,
    label: "Time off to approve",
    href: "/payroll?section=timeoff",
    load: async () => {
      const n = (await listRequests({})).filter((r) => r.status === "pending").length;
      return { count: n, detail: `${plural(n, "request")} waiting` };
    },
  },
  {
    key: "requisitions",
    view: "requisitions",
    order: 80,
    officeOnly: true,
    label: "Requisitions",
    href: "/requisitions?status=Requested",
    load: async (email) => {
      const r = await callAppsScript<{ requisitions?: Record<string, string>[]; error?: string }>({
        action: "listRequisitions",
        requesterEmail: email,
        status: "",
        job: "",
      });
      if (r.error || r.data?.error) throw new Error(r.error || r.data?.error);
      const open = (r.data?.requisitions ?? []).filter((x) => !x.Status || x.Status === "Requested");
      return { count: open.length, detail: `${plural(open.length, "request")} to order`, ids: open.map((x) => x.ReqID ?? "") };
    },
  },
  {
    // Bills office and lead marked for deletion; only an admin deletes them
    // (owner, 2026-12-01).
    key: "bill-deletions",
    view: "bill-deletions",
    order: 90,
    adminOnly: true,
    label: "Bills to delete",
    href: "/bill-deletions",
    load: async () => {
      const n = await countOpenMarks();
      return { count: n, detail: `${plural(n, "bill")} marked for deletion` };
    },
  },
];

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS))]);
}

/** One row per warnings source the reader may see, with its open count. */
async function warningRows(email: string, can: (v: string) => boolean, admin: boolean): Promise<(AttentionRow & { order: number })[]> {
  const anyKind = admin || Object.values(WARNING_KINDS).some((k) => can(k.view));
  if (!anyKind) return [];
  await refreshSources();
  const by = new Map<string, FindingRow[]>();
  for (const r of await listFindings({ reader: email })) {
    if (!canSeeKind(r.source, can, admin)) continue;
    by.set(r.source, [...(by.get(r.source) ?? []), r]);
  }
  // The Mac check's reading of each invoice problem, joined on (month, key) as
  // /api/findings does: "probably fine" ones stop counting as action today.
  const months = [...new Set((by.get("invoice-review") ?? []).map((r) => r.scope))];
  const [verdicts, tiers] = await Promise.all([
    Promise.all(months.map(async (ym) => [ym, await readDispositions(ym)] as const)).then((e) => new Map(e)),
    reviewTiers(months),
  ]);
  // Invoice problems sit in the Checks page's own lists: a set-aside one, or
  // one no longer in the month's latest check, is not counted.
  const review = by.get("invoice-review");
  if (review) {
    const kept = review.filter((r) => !tiers.has(r.scope) || tiers.get(r.scope)!.get(r.key));
    if (kept.length) by.set("invoice-review", kept);
    else by.delete("invoice-review");
  }
  const now = Date.now();
  return [...by].map(([source, items]) => {
    const k = WARNING_KINDS[source];
    const n = items.length;
    const facts = kindFacts(
      items.map((r) => ({
        ...r,
        verdict: verdicts.get(r.scope)?.get(r.key)?.verdict ?? null,
        tier: source === "invoice-review" ? tiers.get(r.scope)?.get(r.key) : undefined,
      })),
      now,
    );
    return {
      key: `w:${source}`,
      label: kindLabel(source),
      href: kindHref(source, [...new Set(items.map((r) => r.scope))]),
      count: n,
      detail: k ? plural(n, k.noun[0], k.noun[1]) : plural(n, "warning"),
      warning: true,
      ...facts,
      order: k?.order ?? 999,
    };
  });
}

/** The reader's waiting work, one row per kind, money first. */
export async function loadAttention(): Promise<AttentionRow[]> {
  const user = (await auth())?.user;
  if (!user || user.revoked) return [];
  const views = resolveAllowedViews(user.role, user.viewsAllow, user.viewsDeny, user.roleBase);
  const can = (v: string) => views.has(v);
  const admin = user.role === "admin";
  const office = admin || user.role === "office";
  const email = (user.email ?? "").toLowerCase();
  const mine = SOURCES.filter((s) => can(s.view) && (!s.officeOnly || office) && (!s.adminOnly || admin));
  const [settled, warnings] = await Promise.all([
    Promise.allSettled(mine.map((s) => withTimeout(s.load(email)))),
    withTimeout(warningRows(email, can, admin)).catch(() => []),
  ]);
  const queues = mine.flatMap((s, i) => {
    const r = settled[i];
    if (r.status !== "fulfilled" || r.value.count <= 0) return [];
    return [{ key: s.key, label: s.label, href: s.href, order: s.order, ...r.value }];
  });
  return [...queues, ...warnings].sort((a, b) => a.order - b.order).map(({ order: _order, ...row }) => row);
}
