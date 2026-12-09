"use client";

import { useEffect, useMemo, useState } from "react";

import {
  Banner,
  Button,
  EmptyState,
  Input,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  PageHeader,
  SectionHeading,
  SplitView,
  Textarea,
} from "@/components/ui";
import { isStale, sortSops, type Sop, type SopSection, type SopStep } from "@/lib/sops";

type Draft = Omit<Sop, "id">;

/** Today as YYYY-MM-DD in local time. */
const today = () => new Date().toLocaleDateString("en-CA");

/**
 * SOPs — the list on the left, the open SOP on the right (the Vendors layout).
 * The whole list saves as one PUT to /api/sops, like Renewals. Gated by "sops".
 */
export function SopsBrowser() {
  const [list, setList] = useState<Sop[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>({ title: "", body: "", before: "", owner: "", reviewed: "", sections: [] });

  useEffect(() => {
    fetch("/api/sops")
      .then((r) => r.json())
      .then((j) => setList(j.sops))
      .catch(() => setError("Could not load SOPs."));
  }, []);

  async function save(next: Sop[]) {
    const before = list;
    setList(next);
    setError("");
    const r = await fetch("/api/sops", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sops: next }),
    });
    if (!r.ok) {
      setList(before);
      setError("Save failed. Try again.");
      return false;
    }
    return true;
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortSops(list ?? []).filter((s) => !q || `${s.title} ${s.body}`.toLowerCase().includes(q));
  }, [list, query]);

  if (!list) return error ? <Banner tone="error">{error}</Banner> : <Loading />;
  const open = list.find((s) => s.id === openId) ?? null;

  function pick(s: Sop) {
    setOpenId(s.id);
    setEditing(false);
  }
  function startEdit(s: Sop) {
    setDraft({ title: s.title, body: s.body, before: s.before, owner: s.owner, reviewed: s.reviewed, sections: s.sections });
    setEditing(true);
  }
  async function add() {
    const s: Sop = { id: `s-${Date.now()}`, title: "New SOP", body: "", before: "", owner: "", reviewed: "", sections: [] };
    if (await save([...list!, s])) {
      setOpenId(s.id);
      startEdit(s);
    }
  }
  async function saveEdit() {
    if (open && (await save(list!.map((s) => (s.id === open.id ? { ...s, ...draft } : s))))) setEditing(false);
  }
  const patchSection = (id: string, p: Partial<SopSection>) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const setSteps = (id: string, fn: (steps: SopStep[]) => SopStep[]) =>
    setDraft((d) => ({ ...d, sections: d.sections.map((x) => (x.id === id ? { ...x, steps: fn(x.steps) } : x)) }));
  const moveStep = (id: string, i: number, by: -1 | 1) =>
    setSteps(id, (steps) => {
      const next = [...steps];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  const moveSection = (i: number, by: -1 | 1) =>
    setDraft((d) => {
      const next = [...d.sections];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return { ...d, sections: next };
    });

  async function remove(s: Sop) {
    if (!confirm(`Delete ${s.title}?`)) return;
    if (await save(list!.filter((x) => x.id !== s.id))) setOpenId(null);
  }

  return (
    <>
      <PageHeader title="SOPs" actions={<Button size="sm" onClick={add}>Add SOP</Button>} />
      {error && <Banner tone="error">{error}</Banner>}
      <SplitView
        onClose={() => setOpenId(null)}
        backLabel="Back to the list"
        cols="lg:grid-cols-[22rem_minmax(0,1fr)]"
        empty="Pick an SOP to read it here."
        detail={
          open && (
            <div className="space-y-4">
              {editing ? (
                <>
                  <Input
                    value={draft.title}
                    onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                    aria-label="Title"
                  />
                  <Textarea
                    rows={4}
                    value={draft.body}
                    onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
                    aria-label="Intro"
                    placeholder="Intro (optional)"
                  />
                  <Textarea
                    rows={4}
                    value={draft.before}
                    onChange={(e) => setDraft((d) => ({ ...d, before: e.target.value }))}
                    aria-label="Before you start"
                    placeholder="Before you start (optional): who does this, what starts it, the tools you use (JobTread, QuickBooks, Gmail), and what to have on hand"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      className="min-w-48 flex-1"
                      value={draft.owner}
                      onChange={(e) => setDraft((d) => ({ ...d, owner: e.target.value }))}
                      aria-label="Owner"
                      placeholder="Owner (who keeps this right)"
                    />
                    <Input
                      type="date"
                      className="w-40"
                      value={draft.reviewed}
                      onChange={(e) => setDraft((d) => ({ ...d, reviewed: e.target.value }))}
                      aria-label="Last reviewed"
                    />
                    <Button size="xs" variant="secondary" onClick={() => setDraft((d) => ({ ...d, reviewed: today() }))}>
                      Reviewed today
                    </Button>
                  </div>
                  {draft.sections.map((sec, i) => (
                    <div key={sec.id} className="space-y-2 rounded-card border border-line p-3">
                      <Input
                        value={sec.title}
                        onChange={(e) => patchSection(sec.id, { title: e.target.value })}
                        aria-label="Section title"
                        placeholder="Section title"
                      />
                      {sec.steps.map((step, k) => (
                        <div key={k} className="flex items-start gap-2">
                          <span className="w-6 shrink-0 pt-2 text-right text-sm text-neutral-500">{k + 1}.</span>
                          <div className="min-w-0 flex-1 space-y-1">
                            <Input
                              value={step.warning}
                              onChange={(e) => setSteps(sec.id, (s) => s.map((v, n) => (n === k ? { ...v, warning: e.target.value } : v)))}
                              aria-label={`Warning before step ${k + 1}`}
                              placeholder="Warning before this step (optional)"
                            />
                            <Textarea
                              rows={2}
                              value={step.text}
                              onChange={(e) => setSteps(sec.id, (s) => s.map((v, n) => (n === k ? { ...v, text: e.target.value } : v)))}
                              aria-label={`Step ${k + 1}`}
                              placeholder="Start with an action word: Open, Enter, Send…"
                            />
                          </div>
                          <div className="flex shrink-0 flex-col gap-1">
                            <Button size="xs" variant="secondary" disabled={k === 0} onClick={() => moveStep(sec.id, k, -1)}>
                              Up
                            </Button>
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={k === sec.steps.length - 1}
                              onClick={() => moveStep(sec.id, k, 1)}
                            >
                              Down
                            </Button>
                            <Button size="xs" variant="ghost" onClick={() => setSteps(sec.id, (s) => s.filter((_, n) => n !== k))}>
                              Remove
                            </Button>
                          </div>
                        </div>
                      ))}
                      <Button size="xs" variant="secondary" onClick={() => setSteps(sec.id, (s) => [...s, { text: "", warning: "" }])}>
                        Add step
                      </Button>
                      <div className="flex gap-2">
                        <Button size="xs" variant="secondary" disabled={i === 0} onClick={() => moveSection(i, -1)}>
                          Up
                        </Button>
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={i === draft.sections.length - 1}
                          onClick={() => moveSection(i, 1)}
                        >
                          Down
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setDraft((d) => ({ ...d, sections: d.sections.filter((x) => x.id !== sec.id) }))}
                        >
                          Remove section
                        </Button>
                      </div>
                    </div>
                  ))}
                  <Button
                    variant="secondary"
                    onClick={() =>
                      setDraft((d) => ({ ...d, sections: [...d.sections, { id: `x-${Date.now()}`, title: "", steps: [{ text: "", warning: "" }] }] }))
                    }
                  >
                    Add section
                  </Button>
                  <div className="flex gap-2">
                    <Button onClick={saveEdit}>Save</Button>
                    <Button variant="secondary" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <SectionHeading
                    trailing={
                      <span className="flex gap-2">
                        <Button size="xs" variant="secondary" onClick={() => startEdit(open)}>
                          Edit
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => remove(open)}>
                          Delete
                        </Button>
                      </span>
                    }
                  >
                    {open.title}
                  </SectionHeading>
                  <MetaLine
                    items={[
                      open.owner ? `Owner: ${open.owner}` : "No owner yet",
                      open.reviewed ? `Last reviewed ${open.reviewed}` : "Never reviewed",
                    ]}
                  />
                  {isStale(open) && <Banner tone="warning">Not checked in over a year. Make sure the steps still match how we work, then tap Edit and Reviewed today.</Banner>}
                  {open.before && (
                    <div className="space-y-1 rounded-card border border-line p-3">
                      <h3 className="text-sm font-semibold tracking-tight">Before you start</h3>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{open.before}</p>
                    </div>
                  )}
                  {open.body && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{open.body}</p>}
                  {open.sections.map((sec) => (
                    <section key={sec.id} className="space-y-2">
                      <h3 className="text-sm font-semibold tracking-tight">{sec.title}</h3>
                      <ol className="list-decimal space-y-1 pl-6 text-sm leading-relaxed">
                        {sec.steps.map((step, k) => (
                          <li key={k} className="whitespace-pre-wrap break-words">
                            {step.warning && (
                              <Banner tone="warning" className="mb-1">
                                <strong>Warning:</strong> {step.warning}
                              </Banner>
                            )}
                            {step.text}
                          </li>
                        ))}
                      </ol>
                    </section>
                  ))}
                  {!open.body && open.sections.length === 0 && (
                    <EmptyState>This SOP has no steps yet. Tap Edit.</EmptyState>
                  )}
                </>
              )}
            </div>
          )
        }
        list={
          <div className="space-y-4">
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${list.length} SOPs`}
              aria-label="Filter SOPs"
            />
            {shown.length === 0 ? (
              <EmptyState>{query ? "Nothing matches." : "No SOPs yet. Tap Add SOP."}</EmptyState>
            ) : (
              <ListCard>
                {shown.map((s) => (
                  <ListRow
                    key={s.id}
                    label={s.title}
                    desc={s.sections.length ? s.sections.map((x) => x.title).join(" · ") : undefined}
                    selected={s.id === openId} onClick={() => pick(s)} />
                ))}
              </ListCard>
            )}
          </div>
        }
      />
    </>
  );
}
