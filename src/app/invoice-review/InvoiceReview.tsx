"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { hubHref } from "@/lib/hubUrl";
import { useSearchParams } from "next/navigation";
import { InvoicingTabs } from "@/components/InvoicingTabs";
import { useAccess } from "@/components/AccessProvider";
import { FlaggedBills } from "@/app/needs-review/FlaggedBills";
import { TaxableLinesBrowser } from "@/app/taxable-lines/TaxableLinesBrowser";
import { asYm, setUrlParam } from "@/lib/urlParam";

import {
  Banner,
  Button,
  Card,
  Chip,
  ChipScroller,
  CountBadge,
  EmptyState,
  FilterChip,
  Loading,
  PageHeader,
  SectionHeading,
  SectionLabel,
  Select,
  Textarea, Tabs } from "@/components/ui";
import { ReportText } from "@/components/ReportText";
import { buildBrief, buildFindingPrompt } from "@/lib/invoiceReview/brief";
import { findingPrint, money } from "@/lib/invoiceReview/types";
import type { Finding, ReviewPayload, RulingScope } from "@/lib/invoiceReview/types";

const driveAmountSearch = (amount: number) =>
  `https://drive.google.com/drive/search?q=${encodeURIComponent(
    `"${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}"`,
  )}`;

/** Ascent's own findings: the Office/Shop jobs, and mail from the office's own address. */
function isOfficeGroup(name: string): boolean {
  return name.trim().toLowerCase() === "ascent" || /@ascentbuildingco\.com$/i.test(name.trim());
}

/** One stored verdict, as GET /api/invoice-review/investigate hands it back. */
interface DispositionRow {
  key: string;
  verdict: string;
  why: string;
  suggestedAction: string;
  model: string;
  at: string;
  seen?: string;
}

/** The state of a month's investigation pass — see
 *  lib/invoiceReview/investigations.ts. */
interface InvestigationState {
  status: "running" | "done" | "error";
  model: string;
  note: string;
  error: string;
  startedAt: string;
  startedBy: string;
  finishedAt: string;
  report?: string;
}

/** One event of the scheduled monthly check on the office Mac. */
interface RunEvent {
  id: number;
  ym: string;
  status: "started" | "done" | "error";
  message: string;
  log: string;
  at: string;
}

/**
 * Pick a billing month, run the review, work the list.
 *
 * THE SHAPE OF THE SCREEN. One figure at the top (what's in question), one
 * paragraph saying what to look at first, then the findings worst-first. Each
 * row opens to the arithmetic behind it and a link to the thing it is about, so
 * the office can settle a finding without leaving the page — or record a ruling
 * that stops it coming back.
 *
 * WHY THERE IS A BUTTON. A month's review is a dozen jobs × six API calls and
 * can take a minute; running it on mount would spend that on every stray tap of
 * the launcher. The month is chosen first, then the review is asked for.
 *
 * READ-ONLY except for rulings. Nothing on this page can change an invoice, a
 * bill or a file — the one write is the note saying "we looked at this and it's
 * fine", which is why the button says that rather than "dismiss".
 */

/** The last 15 billing months, newest first. */
function monthChoices() {
  const out: { ym: string; label: string }[] = [];
  const now = new Date();
  for (let i = 0; i < 15; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({
      ym: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: d.toLocaleString("en-US", { month: "long", year: "numeric" }),
    });
  }
  return out;
}

/** The month the office is most likely reviewing right now: the billing month
 *  just closed. Matches the 10th-to-10th window the rest of the app uses — on
 *  or before the 10th we are still closing the month before last. */
function defaultYm(): string {
  const d = new Date();
  d.setMonth(d.getMonth() - (d.getDate() <= 10 ? 2 : 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

type Lens = "all" | "fix" | "look" | "fine" | "set-aside";

const LENSES: { id: Lens; label: string }[] = [
  { id: "fix", label: "To fix" },
  { id: "look", label: "To confirm" },
  { id: "fine", label: "False alarms" },
  { id: "set-aside", label: "Set aside" },
  { id: "all", label: "Everything" },
];

/**
 * Which list a finding is on. Claude's verdict decides when there is a current
 * one; the check's own severity decides when there is none, or when the
 * finding moved after the verdict.
 */
function lensOf(f: Finding): Exclude<Lens, "all"> {
  if (f.suppressedBy) return "set-aside";
  const v = f.disposition && !f.disposition.stale ? f.disposition.verdict : null;
  if (v === "confirmed") return "fix";
  if (v === "probably-fine") return "fine";
  if (v === "needs-human") return "look";
  return f.severity === "error" ? "fix" : "look";
}

const LENS_CHIP: Record<Exclude<Lens, "all">, { label: string; tone: "danger" | "warning" | "neutral" }> = {
  fix: { label: "Fix", tone: "danger" },
  look: { label: "Confirm", tone: "warning" },
  fine: { label: "Fine", tone: "neutral" },
  "set-aside": { label: "Set aside", tone: "neutral" },
};

function inLens(f: Finding, lens: Lens): boolean {
  return lens === "all" || lensOf(f) === lens;
}

/** How a verdict reads on screen. Wording matters here: "probably fine" must not
 *  sound like a dismissal, because the finding is still on the list. */
const VERDICT_LABEL: Record<NonNullable<Finding["disposition"]>["verdict"], string> = {
  confirmed: "Looks real",
  "probably-fine": "Probably fine",
  "needs-human": "Needs a look",
};

const VERDICT_TONE: Record<
  NonNullable<Finding["disposition"]>["verdict"],
  "danger" | "warning" | "neutral"
> = {
  confirmed: "danger",
  "probably-fine": "neutral",
  "needs-human": "warning",
};

/**
 * How long this finding has been showing up — "new", or "standing since 3 Aug".
 *
 * Empty when the review has no memory of it yet (a month reviewed for the first
 * time), because "we don't know" and "it's new" are different things and
 * printing the second for the first would be a lie the office would act on.
 */
function ageNote(f: Finding): string {
  const h = f.history;
  if (!h) return "";
  if (h.isNew) return "new";
  if (h.runsSeen < 3) return "seen before";
  const since = new Date(h.firstSeenAt);
  if (Number.isNaN(since.getTime())) return `on ${h.runsSeen} checks`;
  return `standing since ${since.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/**
 * "this morning" / "yesterday" / "on 12 Aug" for a filed run's timestamp.
 *
 * Deliberately coarse. The exact minute a sweep ran is never the question; the
 * question is only ever whether what's on screen is current enough to act on.
 */
/** A Claude cost: cents below a dollar ("4.2¢"), dollars above it. */
function usdCents(usd: number): string {
  return usd < 1 ? `${(usd * 100).toFixed(usd < 0.1 ? 2 : 1)}¢` : `$${usd.toFixed(2)}`;
}

function whenChecked(iso: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "earlier";
  const mins = Math.round((Date.now() - then.getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return `on ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

/** `embedYm`: the Jobs Hub draws this page under its own header — no tab strip
 *  or title, and the address bar is the hub's to keep. */
export function InvoiceReview({ embedYm, focusJobId }: { embedYm?: string; focusJobId?: string } = {}) {
  const months = useMemo(monthChoices, []);
  // A month the person picked on another close tab arrives as ?ym; with none,
  // this page keeps its own default.
  const search = useSearchParams();
  const asked = embedYm ?? asYm(search.get("ym"));
  // Checks has three sections (stage 2): the month's findings, the bills
  // flagged for a correction (was Bill Corrections) and the non-taxable lines
  // (was Taxable Flags). Each shows only to someone who holds its view.
  const { can } = useAccess();
  const sections = [
    { id: "findings", label: "Findings", show: true },
    { id: "flagged", label: "Flagged bills", show: can("bill-review") },
    { id: "taxable", label: "Taxable lines", show: can("taxable-lines") },
  ].filter((x) => x.show);
  const [section, setSection] = useState(() => {
    const want = search.get("section") ?? "";
    return sections.some((x) => x.id === want) ? want : "findings";
  });
  const [ym, setYm] = useState(() => (months.some((m) => m.ym === asked) ? asked : defaultYm()));
  const [data, setData] = useState<ReviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  /** True only while a LIVE sweep is running. Reading a filed run is instant,
   *  and telling someone it "takes a minute" while it doesn't is its own bug. */
  const [sweeping, setSweeping] = useState(false);
  const [error, setError] = useState("");
  const [lens, setLens] = useState<Lens>("fix");
  const [open, setOpen] = useState<Set<string>>(new Set());

  // The ruling being written, if any: which finding, the note, and how wide it
  // reaches. Wider is not better — see rulings.ts — so it always opens narrow.
  const [ruling, setRuling] = useState<
    { finding: Finding; reason: string; scope: RulingScope } | null
  >(null);
  const [saving, setSaving] = useState(false);

  // "Copied" / "Couldn't copy" on the hand-to-Claude button.
  const [copied, setCopied] = useState("");

  // The investigation pass — Claude Code on the office Mac chasing each
  // finding. This page only reads it; the Mac runs it on review days.
  const [investigating, setInvestigating] = useState(false);
  const [investigatedAt, setInvestigatedAt] = useState("");
  const [report, setReport] = useState("");
  const [runs, setRuns] = useState<RunEvent[]>([]);
  const [investigateError, setInvestigateError] = useState("");

  /**
   * Load a month. `stored` reads the last FILED run — instant, because it is
   * that run rather than a fresh sweep of JobTread, Drive and Gmail — and
   * answers nothing at all when the month has never been reviewed. A live run
   * is the explicit "Run review" action, and files itself on the way out.
   */
  const load = useCallback(
    async (stored: boolean) => {
      setLoading(true);
      setSweeping(!stored);
      setError("");
      setData(null);
      try {
        const q = stored ? "&stored=only" : "";
        const res = await fetch(`/api/invoice-review?ym=${encodeURIComponent(ym)}${q}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error ?? `Review failed (${res.status})`);
        // stored=only answers `{ stored: null }` for a month nobody has checked.
        // That is not an error and not an empty review — it is "no run on file",
        // and the page falls back to prompting for one.
        if (stored && json && json.stored === null) return;
        setData(json as ReviewPayload);
        setOpen(new Set());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Review failed.");
      } finally {
        setLoading(false);
        setSweeping(false);
      }
    },
    [ym],
  );

  /** The explicit action: sweep everything again, now. */
  const run = useCallback(() => load(false), [load]);

  // Opening a month shows what was last found for it straight away — the
  // scheduled run means that is usually this morning's. Nothing is fetched from
  // JobTread here, so this costs a single row read.
  useEffect(() => {
    void load(true);
  }, [load]);

  /**
   * Stamp verdicts onto what is already on screen, rather than re-running a
   * minute-long review just to see them.
   */
  const applyDispositions = useCallback(
    (list: DispositionRow[], model: string) => {
      if (!list.length) return;
      const byKey = new Map(list.map((d) => [d.key, d]));
      setData((prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((f) => {
                const d = byKey.get(f.key);
                return d
                  ? {
                      ...f,
                      disposition: {
                        verdict: d.verdict as NonNullable<Finding["disposition"]>["verdict"],
                        why: d.why,
                        suggestedAction: d.suggestedAction,
                        model: d.model || model,
                        at: d.at || new Date().toISOString(),
                        stale: !!d.seen && d.seen !== findingPrint(f),
                      },
                    }
                  : f;
              }),
            }
          : prev,
      );
    },
    [],
  );

  /**
   * Read the month's investigation state once, and pick up a pass that is
   * already running — one started on the office desktop, or one this browser
   * started before it was closed. Returns whether a run is still going.
   */
  const readInvestigation = useCallback(
    async (watching: boolean): Promise<boolean> => {
      try {
        const res = await fetch(`/api/invoice-review/investigate?ym=${encodeURIComponent(ym)}`);
        if (!res.ok) return watching; // says nothing about the run; keep watching
        const json = (await res.json()) as {
          investigation: InvestigationState | null;
          dispositions?: DispositionRow[];
          runs?: RunEvent[];
        };
        setRuns(json.runs ?? []);
        const st = json.investigation;
        if (!st) {
          // No status row at all. On open that just means the month has never
          // been investigated. While WATCHING one it means the row we were
          // promised has gone — which must be said, not fallen quiet over.
          if (watching) {
            setInvestigateError(
              "Lost track of the investigation — its status is no longer on file. It may still be running; reload in a minute.",
            );
          }
          return false;
        }
        if (st.status === "running") return true;
        applyDispositions(json.dispositions ?? [], st.model);
        setInvestigatedAt(st.status === "done" ? st.finishedAt ?? "" : "");
        setReport(st.status === "done" ? st.report ?? "" : "");
        // A failure is announced only to whoever is waiting on the run. Opening
        // the month a week later should not raise a red banner about a pass
        // somebody has long since given up on.
        if (st.status === "error" && watching) setInvestigateError(st.error);
        return false;
      } catch {
        // A poll that cannot reach the server says nothing about the run, which
        // is still going on the server either way. Keep watching.
        return watching;
      }
    },
    [ym, applyDispositions],
  );

  // Opening a month also asks whether a pass is running on it, and shows the
  // last pass's reading of the month.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const running = await readInvestigation(false);
      if (!cancelled && running) setInvestigating(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [readInvestigation]);

  // While a pass is running, poll for its outcome. One indexed row read.
  useEffect(() => {
    if (!investigating) return;
    let stop = false;
    const tick = async () => {
      const running = await readInvestigation(true);
      if (!stop && !running) setInvestigating(false);
    };
    const id = setInterval(() => void tick(), 15000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [investigating, readInvestigation]);

  const saveRuling = useCallback(async () => {
    if (!ruling || !ruling.reason.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/invoice-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ym,
          key: ruling.finding.key,
          kind: ruling.finding.kind,
          jobId: ruling.finding.jobId,
          customerName: ruling.finding.customerName,
          scope: ruling.scope,
          reason: ruling.reason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "Could not save that.");
      // Reflect it immediately rather than re-running a minute-long review.
      setData((d) =>
        d
          ? {
              ...d,
              findings: d.findings.map((f) =>
                f.key === ruling.finding.key ||
                (ruling.scope === "job-kind" &&
                  f.kind === ruling.finding.kind &&
                  f.jobId === ruling.finding.jobId) ||
                (ruling.scope === "customer-kind" &&
                  f.kind === ruling.finding.kind &&
                  f.customerName === ruling.finding.customerName)
                  ? {
                      ...f,
                      suppressedBy: {
                        reason: ruling.reason.trim(),
                        by: "you",
                        at: new Date().toISOString(),
                        scope: ruling.scope,
                      },
                    }
                  : f,
              ),
            }
          : d,
      );
      setRuling(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save that.");
    } finally {
      setSaving(false);
    }
  }, [ruling]);

  /**
   * Hand the whole review to Claude without an API key.
   *
   * The app's own paragraph needs ANTHROPIC_API_KEY; this needs nothing. It puts
   * a self-contained briefing on the clipboard — the findings, the gaps, and an
   * instruction not to redo the arithmetic — to paste into Claude wherever the
   * office already has it. Clipboard rather than a share sheet or a download,
   * because pasting into a chat is the one gesture that works identically on a
   * phone and a laptop.
   */
  const copyForClaude = useCallback(async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(buildBrief(data));
      setCopied("Copied — paste it into Claude");
    } catch {
      setCopied("Couldn't copy. Long-press to select instead.");
    }
    setTimeout(() => setCopied(""), 4000);
  }, [data]);

  /**
   * The same briefing, through the OS share sheet — one tap to the Claude app on
   * a phone, instead of copy, switch app, paste. Offered only where the browser
   * actually has it (so: not desktop Chrome), which is why it is state rather
   * than a render-time check — reading navigator during render would disagree
   * between the server and the first client paint.
   */
  // One finding as a Claude Code prompt: find the source, name the cure.
  const [copiedKey, setCopiedKey] = useState("");
  const copyFinding = useCallback(
    async (f: Finding) => {
      try {
        await navigator.clipboard.writeText(buildFindingPrompt(f, ym));
        setCopiedKey(f.key);
        setTimeout(() => setCopiedKey(""), 3000);
      } catch {
        setCopied("Couldn't copy.");
      }
    },
    [ym],
  );

  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  const shareForClaude = useCallback(async () => {
    if (!data) return;
    try {
      await navigator.share({
        title: `Invoice review — ${data.evidence.monthLabel}`,
        text: buildBrief(data),
      });
    } catch {
      // A cancelled share sheet lands here too, so say nothing.
    }
  }, [data]);

  // Memoized, not inline: both feed useMemo dependency lists below, and a fresh
  // array identity on every render would re-group the whole list each keystroke
  // in the ruling box.
  const live = useMemo(
    () => data?.findings.filter((f) => !f.suppressedBy) ?? [],
    [data],
  );
  const shown = useMemo(
    () => data?.findings.filter((f) => inLens(f, lens)) ?? [],
    [data, lens],
  );
  const counts = useMemo(
    () => ({
      fix: live.filter((f) => lensOf(f) === "fix").length,
      look: live.filter((f) => lensOf(f) === "look").length,
      fine: live.filter((f) => lensOf(f) === "fine").length,
      "set-aside": data?.findings.filter((f) => f.suppressedBy).length ?? 0,
      all: data?.findings.length ?? 0,
    }),
    [data, live],
  );

  // Findings read best grouped the way the office works: one customer at a time.
  // Ascent's own groups (Office/Shop, and mail from the office's own address)
  // go last and start folded — they are never billed to anyone (owner,
  // 2026-11-10).
  const groups = useMemo(() => {
    const by = new Map<string, Finding[]>();
    for (const f of shown) {
      const k = f.customerName || f.jobName || "Unassigned";
      by.set(k, [...(by.get(k) ?? []), f]);
    }
    const all = Array.from(by.entries());
    for (const [, list] of all) list.sort((a, b) => Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0));
    return [...all.filter(([k]) => !isOfficeGroup(k)), ...all.filter(([k]) => isOfficeGroup(k))];
  }, [shown]);

  // The hub opens Checks on a job: scroll to its first finding once the list is drawn.
  useEffect(() => {
    if (!focusJobId || loading) return;
    const t = setTimeout(
      () => document.querySelector(`[data-job="${CSS.escape(focusJobId)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }),
      150,
    );
    return () => clearTimeout(t);
  }, [focusJobId, loading, data]);

  // Groups whose fold the viewer has flipped from its default.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const isFolded = (name: string) => isOfficeGroup(name) !== flipped.has(name);
  const flipGroup = (name: string) =>
    setFlipped((s) => {
      const next = new Set(s);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const monthLabel = months.find((m) => m.ym === ym)?.label ?? ym;

  return (
    <div className={embedYm ? "w-full" : "w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6"}>
      {!embedYm && <InvoicingTabs ym={ym} />}
      {!embedYm && <PageHeader title="Checks" />}
      <Tabs
        label="Checks sections"
        items={sections.map((x) => ({
          key: x.id,
          label: x.label,
          active: section === x.id,
          onClick: () => {
            setSection(x.id);
                if (!embedYm) setUrlParam("section", x.id === "findings" ? "" : x.id);
          },
        }))}
      />
      {section === "flagged" && (
        <div className="mt-4">
          <FlaggedBills />
        </div>
      )}
      {section === "taxable" && (
        <div className="mt-4">
          <TaxableLinesBrowser embedded />
        </div>
      )}
      {section === "findings" && (
      <>

      <Card className="mt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex-1">
            <span className="mb-1 block text-xs uppercase tracking-wide opacity-70">
              Billing month
            </span>
            <Select
              value={ym}
              onChange={(e) => {
                setYm(e.target.value);
                if (!embedYm) setUrlParam("ym", e.target.value);
              }}
              disabled={loading}
            >
              {months.map((m) => (
                <option key={m.ym} value={m.ym}>
                  {m.label}
                </option>
              ))}
            </Select>
          </label>
          <Button onClick={run} disabled={loading}>
            {loading ? "Reviewing…" : data ? "Check again" : "Run review"}
          </Button>
          {data ? (
            <Button variant="ghost" onClick={copyForClaude}>
              Copy for Claude
            </Button>
          ) : null}
          {data && canShare ? (
            <Button variant="ghost" onClick={shareForClaude}>
              Share…
            </Button>
          ) : null}
        </div>
        {copied ? <p className="mt-2 text-xs opacity-70">{copied}</p> : null}
        {investigating ? (
          <p className="mt-2 text-xs opacity-70">
            Claude Code on the office Mac is chasing each finding now. Its verdicts appear here
            when it finishes.
          </p>
        ) : data ? (
          <p className="mt-2 text-xs opacity-60">
            Claude Code on the office Mac chases each finding on review days (the 5th, the 8th,
            and daily from the 11th to send day).
            {investigatedAt ? ` Last pass ${whenChecked(investigatedAt)}.` : " No pass on this month yet."}
          </p>
        ) : null}
        {data ? (
          <p className="mt-3 text-xs opacity-60">
            {/* A filed run must never be mistaken for a fresh one. */}
            {data.storedAt
              ? `Last checked ${whenChecked(data.storedAt)} — press “Check again” to sweep it now. `
              : "Checked just now. "}
            {data.aiCost?.usd != null ? `Claude cost ${usdCents(data.aiCost.usd)} for this run. ` : ""}
            Backup is filed in {data.evidence.folderRoot}
          </p>
        ) : null}
      </Card>

      {error ? (
        <Banner tone="error" className="mt-4">
          {error}
        </Banner>
      ) : null}

      {loading ? (
        <Loading
          label={
            sweeping
              ? `Reviewing ${monthLabel} — this takes a minute`
              : `Opening ${monthLabel}…`
          }
        />
      ) : null}

      {data ? (
        <>
          {investigateError ? (
            <Banner tone="error" className="mt-3">
              {investigateError}
            </Banner>
          ) : null}

          {runs[0]?.status === "error" ? (
            <Banner tone="error" className="mt-3">
              <span className="font-medium">The scheduled check failed {whenChecked(runs[0].at)}.</span>{" "}
              {runs[0].message}
              {runs[0].log ? " Its log is under Scheduled runs, below." : null}
            </Banner>
          ) : null}

          {/* ONE account of the month: Claude Code's report, then the findings
              line by line. The headline figure, the built-in summary and the
              short reading were three more summaries of the same list, and
              the owner asked for them gone (2026-11-10). */}
          {report ? (
            <section className="mt-6 rounded-card border border-line px-4 py-4">
              <ReportText markdown={report} />
            </section>
          ) : null}

          {runs.length ? (
            <details className="mt-3 rounded-control border border-line px-4 py-3">
              <summary className="cursor-pointer text-sm font-medium">Scheduled runs</summary>
              <ul className="mt-2 divide-y divide-line-soft text-xs">
                {runs.map((r) => (
                  <li key={r.id} className="py-2">
                    <span className="font-medium">
                      {r.status === "error" ? "Failed" : r.status === "done" ? "Finished" : "Started"}
                    </span>{" "}
                    {whenChecked(r.at)}
                    {r.ym ? ` · ${r.ym}` : ""}
                    {r.message ? <span className="opacity-70"> — {r.message}</span> : null}
                    {r.log ? (
                      <details className="mt-1">
                        <summary className="cursor-pointer opacity-70">Log</summary>
                        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap text-[11px] opacity-80">
                          {r.log}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {data.evidence.warnings.length ? (
            <Banner tone="error" className="mt-3">
              <span className="font-medium">This review is incomplete.</span>{" "}
              {data.evidence.warnings.join(" · ")}
            </Banner>
          ) : null}

          {/* A skipped check must never read as a passed one. */}
          {!data.evidence.emailChecked && !data.evidence.warnings.length ? (
            <Banner tone="neutral" className="mt-3">
              The office mailbox wasn&apos;t searched, so nothing here says whether every
              vendor invoice that arrived this period actually reached JobTread.
            </Banner>
          ) : null}

          <ChipScroller className="mt-5">
            {LENSES.map((l) => (
              <FilterChip key={l.id} on={lens === l.id} onClick={() => setLens(l.id)}>
                {l.label} <CountBadge n={counts[l.id]} />
              </FilterChip>
            ))}
          </ChipScroller>

          {!shown.length ? (
            <EmptyState className="mt-6">
              {lens === "fix"
                ? `Nothing to fix in ${data.evidence.monthLabel}.`
                : "Nothing here."}
            </EmptyState>
          ) : null}

          {groups.map(([customer, findings]) => (
            <section key={customer} className="mt-6">
              <SectionHeading
                trailing={<CountBadge n={findings.length} />}
                onToggle={() => flipGroup(customer)}
                open={!isFolded(customer)}
              >
                {customer}
              </SectionHeading>
              {isFolded(customer) ? null : (
              <div className="mt-2 overflow-hidden rounded-card border border-line">
                {findings.map((f, i) => {
                  const isOpen = open.has(f.key);
                  return (
                    <div
                      key={f.key}
                      data-job={f.jobId}
                      className={`${i ? "border-t border-line-soft" : ""} ${focusJobId && f.jobId === focusJobId ? "bg-accent/10" : ""}`}
                    >
                      <button
                        type="button"
                        onClick={() => toggle(f.key)}
                        className="flex w-full items-start gap-3 px-4 py-3 text-left"
                      >
                        <Chip tone={LENS_CHIP[lensOf(f)].tone}>{LENS_CHIP[lensOf(f)].label}</Chip>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{f.title}</span>
                          <span className="block text-xs opacity-60">
                            {f.jobName}
                            {f.invoiceNumber ? ` · invoice #${f.invoiceNumber}` : ""}
                            {/* A fresh problem and a nine-month-old one must not
                                look identical, or the list gets skimmed. */}
                            {ageNote(f) ? ` · ${ageNote(f)}` : ""}
                          </span>
                          {/* Claude's read, when it has one. Deliberately below
                              the title and quiet: it orders the work, it does
                              not overrule the check. */}
                          {f.disposition ? (
                            <span className="mt-1 flex items-center gap-1.5">
                              <Chip tone={VERDICT_TONE[f.disposition.verdict]}>
                                {VERDICT_LABEL[f.disposition.verdict]}
                              </Chip>
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-sm tabular-nums opacity-70">
                          {f.amount == null ? "" : money(f.amount)}
                        </span>
                      </button>

                      {isOpen ? (
                        <div className="border-t border-line-soft px-4 py-3">
                          <p className="text-sm leading-relaxed opacity-80">{f.detail}</p>

                          {f.disposition ? (
                            <div className="mt-3 border-l-2 border-line-strong pl-3">
                              <SectionLabel>
                                Claude looked into this — {VERDICT_LABEL[f.disposition.verdict]}
                              </SectionLabel>
                              <p className="mt-1 text-sm leading-relaxed opacity-80">
                                {f.disposition.why}
                              </p>
                              {f.disposition.suggestedAction ? (
                                <p className="mt-1 text-sm leading-relaxed opacity-80">
                                  <span className="font-medium">Suggested:</span>{" "}
                                  {f.disposition.suggestedAction}
                                </p>
                              ) : null}
                              {f.disposition.stale ? (
                                <p className="mt-1 text-xs font-medium">
                                  The finding changed after this reading. The next pass reads it again.
                                </p>
                              ) : null}
                              <p className="mt-1 text-xs opacity-50">
                                {/* Say plainly that this is a reading, not a ruling —
                                    it is the difference between triage and a decision. */}
                                A reading, not a decision. The finding stays until you set it
                                aside yourself.
                              </p>
                            </div>
                          ) : null}

                          {f.suppressedBy ? (
                            <p className="mt-3 text-xs opacity-60">
                              Set aside by {f.suppressedBy.by}
                              {f.suppressedBy.scope === "job-kind"
                                ? " for every finding like it on this job"
                                : ""}
                              : “{f.suppressedBy.reason}”
                            </p>
                          ) : null}

                          <div className="mt-3 flex flex-wrap gap-2">
                            {!embedYm && f.jobId ? (
                              <a href={hubHref(f.jobId, ym, { tab: "checks" })}>
                                <Button variant="outline" size="sm">
                                  Open in Jobs Hub
                                </Button>
                              </a>
                            ) : null}
                            {f.sourceLink ? (
                              <a
                                href={f.sourceLink}
                                target={f.sourceLink.startsWith("http") ? "_blank" : undefined}
                                rel="noreferrer"
                              >
                                <Button variant="outline" size="sm">
                                  {f.sourceLabel ?? "Open source"}
                                </Button>
                              </a>
                            ) : null}
                            {f.kind === "backup-unmatched" && f.amount ? (
                              // Drive reads PDF text, so the amount finds the same invoice filed
                              // under another job or month.
                              <a href={driveAmountSearch(f.amount)} target="_blank" rel="noreferrer">
                                <Button variant="outline" size="sm">
                                  Find in Drive
                                </Button>
                              </a>
                            ) : null}
                            {f.suppressedBy ? null : (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setRuling({ finding: f, reason: "", scope: "finding" })
                                }
                              >
                                Not an issue…
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => copyFinding(f)}
                            >
                              {copiedKey === f.key ? "Copied" : "Copy Claude prompt"}
                            </Button>
                          </div>

                          {ruling?.finding.key === f.key ? (
                            <div className="mt-3 rounded-control border border-line-strong p-3">
                              <p className="text-xs opacity-70">
                                Say why this is fine. It is recorded, and this finding won&apos;t
                                be raised again.
                              </p>
                              <Textarea
                                className="mt-2"
                                rows={3}
                                autoFocus
                                value={ruling.reason}
                                placeholder="e.g. the client is billed monthly for this allowance — there is no vendor invoice"
                                onChange={(e) =>
                                  setRuling({ ...ruling, reason: e.target.value })
                                }
                              />
                              {/* How far it reaches. Always opens at the
                                  narrowest — a ruling that reaches past what
                                  was meant is how a real finding gets silenced
                                  years later by a note nobody remembers. */}
                              <div className="mt-3">
                                <SectionLabel>How far does this go?</SectionLabel>
                                <div className="mt-1 flex flex-col gap-1">
                                  {(
                                    [
                                      { id: "finding", label: "Just this one" },
                                      {
                                        id: "job-kind",
                                        label: `Everything like this on ${f.jobName || "this job"}`,
                                      },
                                      {
                                        id: "customer-kind",
                                        label: `Everything like this for ${f.customerName || "this customer"}, on every job`,
                                      },
                                    ] as { id: RulingScope; label: string }[]
                                  )
                                    // No job or no customer: that wider scope
                                    // has nothing to key on (the route refuses it).
                                    .filter(
                                      (opt) =>
                                        (opt.id !== "job-kind" || f.jobId) &&
                                        (opt.id !== "customer-kind" || f.customerName),
                                    )
                                    .map((opt) => (
                                    <label
                                      key={opt.id}
                                      className="flex items-start gap-2 text-sm"
                                    >
                                      <input
                                        type="radio"
                                        name={`scope-${f.key}`}
                                        className="mt-1"
                                        checked={ruling.scope === opt.id}
                                        onChange={() => setRuling({ ...ruling, scope: opt.id })}
                                      />
                                      <span>{opt.label}</span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                              <div className="mt-3 flex gap-2">
                                <Button
                                  size="sm"
                                  onClick={saveRuling}
                                  disabled={saving || !ruling.reason.trim()}
                                >
                                  {saving ? "Saving…" : "Record it"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setRuling(null)}
                                  disabled={saving}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              )}
            </section>
          ))}

          <MissBox ym={ym} />
        </>
      ) : null}
      </>
      )}
    </div>
  );
}

/**
 * "We found something this didn't."
 *
 * The most valuable thing the office can give the review, and the only input a
 * genuinely new check can come from — every other memory here can only make it
 * quieter (see misses.ts).
 *
 * So it is deliberately the easiest thing on the page to fill in. One box is
 * required. A form that demands a job, an invoice number and a dollar figure at
 * the exact moment somebody is annoyed about a billing error is a form that
 * stays empty, and an empty log teaches the review nothing.
 *
 * It lives at the BOTTOM, after the findings: the moment you realise something
 * is missing is the moment you finish reading the list and it isn't there.
 */
function MissBox({ ym }: { ym: string }) {
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [howCaught, setHowCaught] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");

  const save = useCallback(async () => {
    if (!description.trim()) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/invoice-review/misses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ym, description: description.trim(), howCaught: howCaught.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? "Couldn't record that.");
      setDescription("");
      setHowCaught("");
      setOpen(false);
      setDone("Recorded. It'll be used to work out what check would have caught it.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't record that.");
    } finally {
      setSaving(false);
    }
  }, [description, howCaught, ym]);

  return (
    <Card className="mt-8">
      <SectionLabel>Something this missed?</SectionLabel>
      <p className="mt-1 text-sm opacity-70">
        If you found a billing mistake this review didn&apos;t catch, say so here. It gets
        used to work out what check would have caught it — it&apos;s the only way the
        review learns to look somewhere new.
      </p>

      {done ? <Banner tone="success" className="mt-3">{done}</Banner> : null}
      {error ? <Banner tone="error" className="mt-3">{error}</Banner> : null}

      {open ? (
        <div className="mt-3">
          <Textarea
            rows={3}
            autoFocus
            value={description}
            placeholder="e.g. billed Ferron twice for the same dumpster — two bills, same ticket number"
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="mt-2">
            <SectionLabel>How did it come to light? (optional)</SectionLabel>
            <Textarea
              className="mt-1"
              rows={2}
              value={howCaught}
              placeholder="e.g. the client queried it / spotted it reading the PDF"
              onChange={(e) => setHowCaught(e.target.value)}
            />
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={save} disabled={saving || !description.trim()}>
              {saving ? "Recording…" : "Record it"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          className="mt-3"
          size="sm"
          variant="outline"
          onClick={() => {
            setOpen(true);
            setDone("");
          }}
        >
          Tell it what it missed
        </Button>
      )}
    </Card>
  );
}
