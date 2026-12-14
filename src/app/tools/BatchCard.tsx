"use client";

import { useCallback, useEffect, useState } from "react";

import { Banner, Button, Card, Checkbox, MetaLine, SectionHeading, inputCls } from "@/components/ui";
import { batchPrompt } from "@/lib/toolBatchRules";
import { subscribeQueue } from "./batchQueue";

/**
 * "Waiting for Claude" — office and admin only. Every tool queued for Claude:
 * new stickers photographed with the tool camera, tools saved from the Add tool
 * form with blanks, and "Ask Claude to update". Analyze (asks the office Mac),
 * Copy Claude prompt (pick waiting tools, or none = all; paste into any Claude
 * Code session on this repo, the phone app included), Remove, and Retry /
 * Discard for what Claude could not do. Hidden when nothing is waiting and
 * nothing happened this week.
 */

interface Summary {
  canAnalyze: boolean;
  counts: Record<string, number>;
  waiting: { id: string; toolId: string; mode: string; idSource: string; status: string; createdBy: string; createdAt: string; photos: number }[];
  problems: { id: string; toolId: string; mode: string; error: string; updatedAt: string }[];
  recentlyAdded: { id: string; toolId: string; mode: string; name: string; updatedAt: string }[];
  events: { kind: string; message: string; by: string; at: string }[];
  due: { due: boolean; reason: string; why: string };
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const EVENT_WORDS: Record<string, string> = {
  request: "Analysis asked for",
  started: "Office Mac started",
  done: "Office Mac finished",
  error: "Office Mac run failed",
};

/** What Claude will do with a waiting tool, in the office's words. */
function jobWords(w: { mode: string; idSource: string }): string {
  if (w.idSource === "form") return "fill in the blanks";
  return w.mode === "update" ? "update" : "new tool";
}

export function BatchCard({ reloadKey, names }: { reloadKey: number; names: Record<string, string> }) {
  const [s, setS] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState("");
  const [promptText, setPromptText] = useState(""); // shown when the clipboard is blocked

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/tools/batch");
      const json = await res.json();
      if (res.ok && json.ok) setS(json as Summary);
    } catch {
      /* the card stays hidden; the page works without it */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  // Photos still on this phone: show them, and reload once they have all gone up.
  const [onPhone, setOnPhone] = useState(0);
  useEffect(() => {
    let prev = 0;
    return subscribeQueue((q) => {
      setOnPhone(q.pending);
      if (prev > 0 && q.pending === 0) void load();
      prev = q.pending;
    });
  }, [load]);

  // Phone only: the idle card opened up from its one-line strip.
  const [expanded, setExpanded] = useState(false);

  if (!s) return null;
  const waiting = (s.counts.ready ?? 0) + (s.counts.capturing ?? 0);
  const analyzing = s.counts.analyzing ?? 0;
  const problems = s.problems.length;
  if (!waiting && !analyzing && !problems && !onPhone && !s.recentlyAdded.length) return null;

  async function post(url: string, body?: object) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || "That did not work.");
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That did not work.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function analyze() {
    if (await post("/api/tools/batch/analyze")) {
      setNote("Asked. The office Mac starts within 10 minutes.");
      void load();
    }
  }

  async function act(action: "retry" | "discard", id: string) {
    if (action === "discard" && !window.confirm("Remove this tool and its photos from the batch?")) return;
    if (await post("/api/tools/batch", { action, id })) void load();
  }

  async function copyPrompt() {
    const ids = s ? s.waiting.filter((w) => sel.has(w.id)) : [];
    const text = batchPrompt(
      ids.map((w) => w.id),
      ids.map((w) => w.toolId),
    );
    setPromptText("");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(
        `Copied${ids.length ? ` for ${ids.length} tool${ids.length === 1 ? "" : "s"}` : " for every waiting tool"}. ` +
          "Open the Claude app → Code, start a session on ascent-companion, and paste.",
      );
    } catch {
      setCopied("");
      setPromptText(text);
    }
  }

  function toggle(id: string) {
    setSel((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  const last = s.events[0];
  // Nothing waiting, nothing to fix: a phone shows one line (DESIGN.md), with
  // the rest a tap away. Anything waiting opens it again on its own.
  const idle = !waiting && !analyzing && !problems && !onPhone;
  return (
    <Card className="mb-4">
      {idle && (
        <div className="flex items-center justify-between gap-2 pad:hidden">
          <span className="min-w-0 truncate text-sm">
            <span className="font-semibold">Waiting for Claude</span>
            <span className="text-neutral-500 dark:text-neutral-400"> · none waiting</span>
          </span>
          <Button size="xs" variant="ghost" onClick={() => setExpanded((o) => !o)} aria-expanded={expanded}>
            {expanded ? "Hide" : "Show"}
          </Button>
        </div>
      )}
      <div className={idle ? (expanded ? "max-pad:mt-2" : "max-pad:hidden") : ""}>
      <SectionHeading className={idle ? "max-pad:hidden" : ""}>Waiting for Claude</SectionHeading>
      <MetaLine
        items={[
          onPhone ? `${onPhone} still uploading from this phone` : "",
          `${waiting} waiting`,
          analyzing ? `${analyzing} analyzing` : "",
          problems ? `${problems} need a look` : "",
        ].filter(Boolean)}
      />
      {last && (
        <p className="mt-1 text-xs text-neutral-500">
          {EVENT_WORDS[last.kind] ?? last.kind} · {when(last.at)}
          {last.message && last.kind !== "request" ? ` · ${last.message}` : ""}
        </p>
      )}

      {s.canAnalyze && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={analyze} disabled={busy || !waiting}>
            Analyze
          </Button>
          <Button size="sm" variant="secondary" onClick={copyPrompt} disabled={!s.waiting.some((w) => w.status === "ready")}>
            {sel.size ? `Copy Claude prompt (${sel.size})` : "Copy Claude prompt"}
          </Button>
          {note && <span className="text-xs text-ok">{note}</span>}
        </div>
      )}
      {copied && <p className="mt-2 text-xs text-ok">{copied}</p>}
      {promptText && (
        <div className="mt-2">
          <p className="mb-1 text-xs text-neutral-500">Copying is blocked here. Select this text and copy it:</p>
          <textarea readOnly value={promptText} rows={6} className={inputCls + " font-mono text-xs"} onFocus={(e) => e.target.select()} />
        </div>
      )}

      {s.waiting.length > 0 && (
        <div className="mt-3 text-sm">
          {s.canAnalyze && <p className="text-xs text-neutral-500">Tick tools to copy a prompt for just those, or none for all.</p>}
          <div className="mt-1 divide-y divide-line-soft">
            {s.waiting.map((w) => {
              const row = (
                <span className="min-w-0">
                  <span className="font-medium">{w.toolId}</span>
                  {names[w.toolId.toLowerCase()] ? <span> · {names[w.toolId.toLowerCase()]}</span> : null}
                  <span className="text-xs text-neutral-500">
                    {" "}
                    · {jobWords(w)}
                    {w.photos ? ` · ${w.photos} photo${w.photos === 1 ? "" : "s"}` : ""}
                    {w.status === "capturing" ? " · still taking photos" : ""} · {when(w.createdAt)}
                    {w.createdBy ? ` · ${w.createdBy.split("@")[0]}` : ""}
                  </span>
                </span>
              );
              return (
                <div key={w.id} className="flex min-h-11 items-center gap-2 py-1.5">
                  {s.canAnalyze && w.status === "ready" ? (
                    <Checkbox label={row} checked={sel.has(w.id)} onChange={() => toggle(w.id)} />
                  ) : (
                    row
                  )}
                  {s.canAnalyze && (
                    <Button size="xs" variant="secondary" className="ml-auto" disabled={busy || w.status !== "ready"} onClick={() => act("discard", w.id)}>
                      Remove
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {err && (
        <Banner tone="error" className="mt-3">
          {err}
        </Banner>
      )}

      {problems > 0 && (
        <div className="mt-3 divide-y divide-line-soft">
          {s.problems.map((p) => (
            <div key={p.id} className="flex items-start justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <div className="font-medium">{p.toolId}</div>
                <div className="text-xs text-danger">{p.error}</div>
              </div>
              {s.canAnalyze && (
                <div className="flex shrink-0 gap-1">
                  <Button size="xs" variant="secondary" disabled={busy} onClick={() => act("retry", p.id)}>
                    Retry
                  </Button>
                  <Button size="xs" variant="secondary" disabled={busy} onClick={() => act("discard", p.id)}>
                    Discard
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {s.recentlyAdded.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-xs text-neutral-500">
            Filled in by Claude this week ({s.recentlyAdded.length})
          </summary>
          <div className="mt-1 divide-y divide-line-soft">
            {s.recentlyAdded.map((a) => (
              <div key={a.id} className="py-1.5">
                <span className="font-medium">{a.toolId}</span> · {a.mode === "update" ? "updated" : "added"} · {a.name || "—"}
              </div>
            ))}
          </div>
        </details>
      )}
      </div>
    </Card>
  );
}
