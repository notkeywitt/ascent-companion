"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import {
  Banner,
  btn,
  Button,
  Chip,
  EmptyState,
  FilterChip,
  Input,
  ListCard,
  ListRow,
  Label,
  Loading,
  MetaLine,
  PageHeader,
  SectionHeading,
  Segmented,
  Select,
  SplitView,
  Textarea,
} from "@/components/ui";
import { useAccess } from "@/components/AccessProvider";
import { Sheet } from "@/components/Sheet";
import {
  appliesTo,
  groupSops,
  isStale,
  SOP_CATEGORIES,
  SOP_PAGES,
  SOP_ROLE_LABEL,
  SOP_ROLES,
  sopCategory,
  sopRoles,
  sopText,
  type Sop,
  type SopDraft,
  type SopRole,
  type SopSection,
  type SopStep,
} from "@/lib/sops";

type Draft = SopDraft;
const BLANK: Draft = { title: "", body: "", before: "", owner: "", reviewed: "", sections: [] };
/** The role filter on a wide screen. */
const ROLE_FILTER = [
  { value: "all", label: "All" },
  { value: "office", label: "Office" },
  { value: "lead", label: "Lead" },
  { value: "field", label: "Field" },
] as const;
const pageLabel = (path: string) => SOP_PAGES.find((x) => x.path === path)?.label ?? path;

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
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [category, setCategory] = useState("");
  const [role, setRole] = useState<"all" | SopRole>("all");
  const [reviewOnly, setReviewOnly] = useState(false);
  /** An imported SOP the office is still checking: it is in the editor but not in the list until Save. */
  const [fresh, setFresh] = useState<Sop | null>(null);
  const [importing, setImporting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  /** Plain-English note when the Google Doc could not be updated. The SOP itself is always saved first. */
  const [notice, setNotice] = useState("");
  /** What the Drive sync is doing right now, like "Updating Google Docs: 3 of 40". Empty when idle. */
  const [syncing, setSyncing] = useState("");
  const [synced, setSynced] = useState("");
  /** SOPs whose Google Doc was edited in Drive since the last push or pull. */
  const [edited, setEdited] = useState<string[]>([]);
  /** An SOP whose save was not pushed because its Doc changed in Drive: the office picks pull or overwrite. */
  const [conflictId, setConflictId] = useState<string | null>(null);
  /** An SOP read back from its Google Doc and open in the editor, not saved yet. */
  const [pulled, setPulled] = useState<{ id: string; ai: boolean } | null>(null);
  const [pulling, setPulling] = useState(false);
  const { role: myRole } = useAccess();
  const canSync = myRole === "admin" || myRole === "office";

  useEffect(() => {
    fetch("/api/sops")
      .then((r) => r.json())
      .then((j) => setList(j.sops))
      .catch(() => setError("Could not load SOPs."));
  }, []);

  useEffect(() => {
    if (!canSync || !list?.some((s) => s.googleDocId) || edited.length) return;
    // Which Docs were changed in Drive. A failed check just shows no marks.
    fetch("/api/sops/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && Array.isArray(j.edited) && setEdited(j.edited))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canSync, list === null]);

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

  /**
   * Push one SOP to its Google Doc and keep the link and sync time that come back. Never throws.
   * "conflict" means the Doc was edited in Drive since the last sync, so nothing was overwritten.
   */
  async function syncDoc(id: string, opts: { force?: boolean; quiet?: boolean } = {}): Promise<"ok" | "conflict" | "failed"> {
    if (!canSync) return "ok";
    const failed = (msg?: string) => {
      setNotice(msg || "Saved, but the Google Doc could not be updated. Your edits are safe in the app.");
      return "failed" as const;
    };
    try {
      const r = await fetch("/api/sops/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, force: !!opts.force }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok) {
        setList((cur) =>
          cur && cur.map((x) => (x.id === id ? { ...x, googleDocId: j.googleDocId, googleDocUrl: j.googleDocUrl, googleDocSyncedAt: j.googleDocSyncedAt || undefined } : x)),
        );
        setEdited((e) => e.filter((x) => x !== id));
        setConflictId((c) => (c === id ? null : c));
        return "ok";
      }
      if (r.ok && j.conflict) {
        setEdited((e) => (e.includes(id) ? e : [...e, id]));
        if (!opts.quiet) setConflictId(id);
        return "conflict";
      }
      return failed(j.notice || j.error);
    } catch {
      return failed();
    }
  }
  async function syncAll() {
    setNotice("");
    setSynced("");
    const all = list ?? [];
    const skipped: string[] = [];
    let done = 0;
    for (let i = 0; i < all.length; i++) {
      setSyncing(`Updating Google Docs: ${i + 1} of ${all.length}`);
      const r = await syncDoc(all[i].id, { quiet: true });
      if (r === "failed") {
        setSyncing("");
        setNotice((n) => `Stopped after ${done} of ${all.length} SOPs. ${n}`);
        return;
      }
      if (r === "conflict") skipped.push(all[i].title);
      else done++;
    }
    setSyncing("");
    setSynced(`${done} of ${all.length} SOPs are up to date in Drive, in "0) Operations" → "SOPs".`);
    if (skipped.length) {
      setNotice(
        `Skipped ${skipped.length} SOP${skipped.length === 1 ? "" : "s"} edited in Drive since the last sync: ${skipped.join(", ")}. Open each one and tap Pull from Google Doc to bring those edits in.`,
      );
    }
  }
  /** Read the Google Doc back and open it in the editor. Nothing is saved until the office taps Save. */
  async function pull(id: string) {
    setNotice("");
    setSynced("");
    setPulling(true);
    try {
      const r = await fetch("/api/sops/pull-doc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.draft) throw new Error(j.error || "Could not read the Google Doc.");
      setConflictId(null);
      setFresh(null);
      setOpenId(id);
      setDraft({ ...j.draft, googleDocSyncedAt: j.googleDocSyncedAt || undefined });
      setPulled({ id, ai: !!j.ai });
      setEditing(true);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Could not read the Google Doc.");
    } finally {
      setPulling(false);
    }
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list ?? []).filter(
      (s) =>
        (!q || sopText(s).includes(q)) &&
        (!category || sopCategory(s) === category) &&
        appliesTo(s, role) &&
        (!reviewOnly || isStale(s)),
    );
  }, [list, query, category, role, reviewOnly]);
  const groups = useMemo(() => groupSops(shown), [shown]);
  const filtered = !!(query || category || role !== "all" || reviewOnly);

  if (!list) return error ? <Banner tone="error">{error}</Banner> : <Loading />;
  const open = (fresh && fresh.id === openId ? fresh : list.find((s) => s.id === openId)) ?? null;
  const tagged = (d: Draft) => ({ ...d, category: d.category || undefined, roles: d.roles?.length ? d.roles : undefined, relatedPage: d.relatedPage || undefined });

  function pick(s: Sop) {
    setFresh(null);
    setOpenId(s.id);
    setEditing(false);
  }
  function startEdit(s: Sop) {
    setDraft({
      title: s.title,
      body: s.body,
      before: s.before,
      owner: s.owner,
      reviewed: s.reviewed,
      sections: s.sections,
      category: s.category,
      roles: s.roles,
      relatedPage: s.relatedPage,
    });
    setEditing(true);
  }
  async function markReviewed(s: Sop) {
    setNotice("");
    setConflictId(null);
    if (await save(list!.map((x) => (x.id === s.id ? { ...x, reviewed: today() } : x)))) await syncDoc(s.id);
  }
  async function runImport(useAi: boolean) {
    setBusy(true);
    setImportMsg("");
    try {
      const r = await fetch("/api/sops/format", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: pasted, plain: !useAi }),
      });
      const j = await r.json();
      if (!r.ok || !j.draft) throw new Error(j.error || "Could not read that.");
      const s: Sop = { id: `s-${Date.now()}`, ...BLANK, ...j.draft, reviewed: "" };
      setFresh(s);
      setOpenId(s.id);
      startEdit(s);
      setImporting(false);
      setPasted("");
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : "Could not read that.");
    } finally {
      setBusy(false);
    }
  }
  async function add() {
    const s: Sop = { id: `s-${Date.now()}`, title: "New SOP", body: "", before: "", owner: "", reviewed: "", sections: [] };
    if (await save([...list!, s])) {
      setOpenId(s.id);
      startEdit(s);
    }
  }
  async function saveEdit() {
    if (!open) return;
    const next = { ...open, ...tagged(draft) };
    const ok = await save(fresh ? [...list!, next] : list!.map((s) => (s.id === open.id ? next : s)));
    if (ok) {
      setFresh(null);
      setEditing(false);
      setPulled(null);
      setNotice("");
      setConflictId(null);
      await syncDoc(next.id);
    }
  }
  function cancelEdit() {
    setPulled(null);
    if (fresh) {
      setFresh(null);
      setOpenId(null);
    }
    setEditing(false);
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

  const row = (s: Sop) => (
    <ListRow
      key={s.id}
      label={s.title}
      desc={s.sections.length ? s.sections.map((x) => x.title).join(" · ") : undefined}
      badge={isStale(s) ? <Chip tone="warning">Needs review</Chip> : undefined}
      selected={s.id === openId}
      onClick={() => pick(s)}
    />
  );

  return (
    <>
      <Sheet
        open={importing}
        onClose={() => setImporting(false)}
        title="Import an SOP"
        footer={
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !pasted.trim()} onClick={() => runImport(true)}>
              {busy ? "Formatting…" : "Format with AI"}
            </Button>
            <Button variant="secondary" disabled={busy || !pasted.trim()} onClick={() => runImport(false)}>
              Use as pasted
            </Button>
            <Button variant="ghost" onClick={() => setImporting(false)}>
              Cancel
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Paste the text of an SOP from Basecamp or anywhere else. Old names are updated as it comes in: Smart Contractor becomes JobTread, TSheets becomes
            Time Clock / Labor, and CCB becomes WA Contractor Registration. You check it in the editor before anything is saved.
          </p>
          <Textarea rows={14} value={pasted} onChange={(e) => setPasted(e.target.value)} aria-label="Pasted SOP" placeholder="Paste the SOP here" />
          {importMsg && <Banner tone="error">{importMsg}</Banner>}
        </div>
      </Sheet>
      <PageHeader
        title="SOPs"
        actions={
          <>
            {canSync && (
              <span className="hidden pad:inline-flex">
                <Button size="sm" variant="secondary" disabled={!!syncing || list.length === 0} onClick={syncAll}>
                  {syncing || "Sync all to Drive"}
                </Button>
              </span>
            )}
            <span className="hidden pad:inline-flex">
              <Button size="sm" variant="secondary" onClick={() => setImporting(true)}>
                Import SOP
              </Button>
            </span>
            <Button size="sm" onClick={add}>Add SOP</Button>
          </>
        }
      />
      {error && <Banner tone="error">{error}</Banner>}
      {notice && <Banner tone="warning">{notice}</Banner>}
      {synced && <Banner tone="success">{synced}</Banner>}
      {conflictId && (
        <Banner tone="warning">
          <p>This SOP&apos;s Google Doc was edited in Drive since the last sync. Pull Drive changes to compare, or overwrite the Google Doc? Your changes in the app are saved either way.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="xs" variant="secondary" disabled={pulling} onClick={() => pull(conflictId)}>
              Pull from Google Doc
            </Button>
            <Button size="xs" variant="secondary" onClick={() => syncDoc(conflictId, { force: true })}>
              Overwrite Google Doc
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConflictId(null)}>
              Decide later
            </Button>
          </div>
        </Banner>
      )}
      <SplitView
        onClose={() => {
          setFresh(null);
          setEditing(false);
          setOpenId(null);
        }}
        backLabel="Back to the list"
        cols="lg:grid-cols-[22rem_minmax(0,1fr)]"
        empty="Pick an SOP to read it here."
        detail={
          open && (
            <div className="space-y-4">
              {editing ? (
                <>
                  {pulled?.id === open.id && (
                    <Banner tone="info">
                      Pulled from Google Doc — review changes and click Save to update.
                      {pulled.ai && " The Doc was free-form text, so it was tidied with AI. Check the steps carefully."}
                    </Banner>
                  )}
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
                  <div className="grid gap-3 pad:grid-cols-2">
                    <div>
                      <Label>Category</Label>
                      <Select
                        value={draft.category ?? ""}
                        onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                        aria-label="Category"
                      >
                        <option value="">Operations (default)</option>
                        {SOP_CATEGORIES.filter((c) => c !== "Operations").map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                        {draft.category && !(SOP_CATEGORIES as readonly string[]).includes(draft.category) && <option>{draft.category}</option>}
                      </Select>
                    </div>
                    <div>
                      <Label>Opens in the app</Label>
                      <Select
                        value={draft.relatedPage ?? ""}
                        onChange={(e) => setDraft((d) => ({ ...d, relatedPage: e.target.value }))}
                        aria-label="Related page"
                      >
                        <option value="">No page</option>
                        {SOP_PAGES.map((x) => (
                          <option key={x.path} value={x.path}>
                            {x.label}
                          </option>
                        ))}
                        {draft.relatedPage && !SOP_PAGES.some((x) => x.path === draft.relatedPage) && <option>{draft.relatedPage}</option>}
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label>Applies to (none picked means everyone)</Label>
                    <div className="flex flex-wrap gap-2">
                      {SOP_ROLES.map((r) => (
                        <FilterChip
                          key={r}
                          on={!!draft.roles?.includes(r)}
                          onClick={() =>
                            setDraft((d) => ({ ...d, roles: d.roles?.includes(r) ? d.roles.filter((x) => x !== r) : [...(d.roles ?? []), r] }))
                          }
                        >
                          {SOP_ROLE_LABEL[r]}
                        </FilterChip>
                      ))}
                    </div>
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
                    <Button variant="secondary" onClick={cancelEdit}>
                      Cancel
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <SectionHeading
                    trailing={
                      <span className="flex gap-2 print:hidden">
                        <Button size="xs" variant="secondary" className="hidden pad:inline-flex" onClick={() => window.print()}>
                          Print
                        </Button>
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
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-neutral-500 dark:text-neutral-400">{sopCategory(open)}</span>
                    <span className="text-neutral-500 dark:text-neutral-400">· Applies to</span>
                    {sopRoles(open).length ? sopRoles(open).map((r) => <Chip key={r}>{SOP_ROLE_LABEL[r]}</Chip>) : <Chip>All roles</Chip>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 print:hidden">
                    <Button size="xs" variant="secondary" onClick={() => markReviewed(open)} disabled={open.reviewed === today()}>
                      {open.reviewed === today() ? "Reviewed today ✓" : "Mark reviewed today"}
                    </Button>
                    {open.googleDocUrl && (
                      <a href={open.googleDocUrl} target="_blank" rel="noopener noreferrer" className={btn("secondary", "xs")}>
                        Open in Drive ↗
                      </a>
                    )}
                    {open.googleDocId && canSync && (
                      <Button size="xs" variant="secondary" disabled={pulling} onClick={() => pull(open.id)}>
                        {pulling ? "Reading the Doc…" : "Pull from Google Doc"}
                        {edited.includes(open.id) && <span aria-hidden className="ml-1.5 inline-block h-2 w-2 rounded-full bg-accent" />}
                      </Button>
                    )}
                    {edited.includes(open.id) && <Chip tone="warning">Edited in Drive</Chip>}
                    {open.relatedPage && (
                      <Link href={open.relatedPage} className={btn("secondary", "xs")}>
                        Open {pageLabel(open.relatedPage)}
                      </Link>
                    )}
                  </div>
                  {isStale(open) && <Banner tone="warning">Not checked in over a year. Make sure the steps still match how we work, then tap Mark reviewed today.</Banner>}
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
                                <strong>Watch out:</strong> {step.warning}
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
              placeholder={`Search ${list.length} SOPs (titles and steps)`}
              aria-label="Search SOPs"
            />
            <div className="hidden space-y-2 pad:block">
              <div className="flex flex-wrap items-center gap-2">
                <Select className="min-w-0 flex-1" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
                  <option value="">All categories</option>
                  {SOP_CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
                <FilterChip on={reviewOnly} onClick={() => setReviewOnly((v) => !v)}>
                  Needs review
                </FilterChip>
              </div>
              <Segmented fill label="Applies to" size="sm" value={role} onChange={setRole} options={ROLE_FILTER} />
            </div>
            {shown.length === 0 ? (
              <EmptyState>{filtered ? "Nothing matches." : "No SOPs yet. Tap Add SOP."}</EmptyState>
            ) : (
              <>
                <ListCard className="pad:hidden">
                  {shown.map((s) => row(s))}
                </ListCard>
                <div className="hidden space-y-4 pad:block">
                  {groups.map((g) => (
                    <div key={g.category} className="space-y-2">
                      <SectionHeading trailing={<span className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">{g.sops.length}</span>}>
                        {g.category}
                      </SectionHeading>
                      <ListCard>{g.sops.map((s) => row(s))}</ListCard>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        }
      />
    </>
  );
}
