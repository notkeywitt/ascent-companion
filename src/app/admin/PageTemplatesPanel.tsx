"use client";

import { useEffect, useMemo, useState } from "react";

import { toast } from "@/components/Toast";
import { Banner, Button, Chip, FilterChip, ListCard, SectionLabel, Select } from "@/components/ui";
import raw from "@/lib/pageMap.generated.json";
import {
  TEMPLATES,
  planBatches,
  planMarkdown,
  templateLabel,
  templateOfComponent,
  type Choice,
  type Choices,
  type PlanPage,
} from "@/lib/pageTemplates";
import type { Row } from "./PageMapPanel";

const SCAN = new Map(
  (raw as { pages: { route: string; file: string; template?: string; writes?: boolean }[] }).pages.map((p) => [p.route, p]),
);

/**
 * Page Map → Templates. Pick the layout each page should use; the plan below
 * turns the picks into batches to paste into Claude Code. "Now" comes from the
 * build's scan, so a page shows as done once its move ships.
 */
export function PageTemplatesPanel({ rows, groups }: { rows: Row[]; groups: { id: string; title: string }[] }) {
  const [choices, setChoices] = useState<Choices>({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [showPlan, setShowPlan] = useState(false);

  useEffect(() => {
    fetch("/api/admin/page-templates")
      .then((r) => r.json())
      .then((j) => (j.error ? setError(String(j.error)) : setChoices(j.choices ?? {})))
      .catch(() => setError("Could not load the saved choices."))
      .finally(() => setLoaded(true));
  }, []);

  const pages: PlanPage[] = useMemo(
    () =>
      rows.map((r) => {
        const s = SCAN.get(r.route);
        return {
          route: r.route,
          label: r.label,
          file: s?.file ?? "",
          workspace: r.wsTitle,
          current: templateOfComponent(s?.template),
          writes: !!s?.writes,
        };
      }),
    [rows],
  );
  const byRoute = useMemo(() => new Map(pages.map((p) => [p.route, p])), [pages]);
  const { batches } = useMemo(() => planBatches(pages, choices), [pages, choices]);
  const plan = useMemo(
    () => planMarkdown(pages, choices, new Date().toISOString().slice(0, 10)),
    [pages, choices],
  );
  const toMove = batches.reduce((n, b) => n + b.pages.length, 0);
  const undecided = pages.filter((p) => !choices[p.route] && !p.current).length;

  function pick(route: string, value: string) {
    const next = { ...choices };
    if (value) next[route] = value as Choice;
    else delete next[route];
    setChoices(next);
    fetch("/api/admin/page-templates", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ choices: next }),
    })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => toast("Not saved. Try again.", { tone: "error" }));
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(plan);
      toast("Plan copied. Paste it into Claude Code.");
    } catch {
      setShowPlan(true);
      toast("Could not copy. Select the plan below instead.", { tone: "error" });
    }
  }

  return (
    <div className="space-y-4">
      <Banner tone="info">
        Pick a layout for each page. {toMove} page{toMove === 1 ? "" : "s"} to move in {batches.length} batch
        {batches.length === 1 ? "" : "es"}; {undecided} not decided yet. Copy the plan and paste it into Claude Code, one batch
        per session.
      </Banner>
      {error && <Banner tone="error">{error}</Banner>}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={copy} disabled={!loaded || toMove === 0}>
          Copy plan for Claude
        </Button>
        <Button variant="secondary" onClick={() => setShowPlan((v) => !v)} disabled={!loaded}>
          {showPlan ? "Hide plan" : "Show plan"}
        </Button>
        <FilterChip on={onlyOpen} onClick={() => setOnlyOpen((v) => !v)}>
          Only not decided ({undecided})
        </FilterChip>
      </div>

      {showPlan && (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-card border border-line p-3 text-xs">{plan}</pre>
      )}

      {groups.map((g) => {
        const list = rows.filter(
          (r) => r.ws === g.id && (!onlyOpen || (!choices[r.route] && !byRoute.get(r.route)?.current)),
        );
        if (!list.length) return null;
        return (
          <section key={g.id}>
            <SectionLabel>{g.title}</SectionLabel>
            <ListCard>
              {list.map((r) => {
                const p = byRoute.get(r.route)!;
                const c = choices[r.route];
                return (
                  <div key={r.route} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{r.label}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
                        <span className="font-mono">{r.route}</span>
                        {p.current && (
                          <Chip tone={c && c !== "keep" && c !== p.current ? "warning" : "success"}>
                            Now: {templateLabel(p.current)}
                          </Chip>
                        )}
                        {p.writes && <Chip title="This page saves something. Check before shipping its move.">Saves data</Chip>}
                      </div>
                    </div>
                    <div className="w-44">
                      <Select
                        aria-label={`Layout for ${r.label}`}
                        value={c ?? ""}
                        disabled={!loaded}
                        onChange={(e) => pick(r.route, e.target.value)}
                      >
                        <option value="">Not decided</option>
                        {TEMPLATES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                        <option value="keep">Keep as is</option>
                      </Select>
                    </div>
                  </div>
                );
              })}
            </ListCard>
          </section>
        );
      })}
    </div>
  );
}
