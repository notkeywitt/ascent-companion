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
  PageHeader,
  SectionHeading,
  SplitView,
  Textarea,
} from "@/components/ui";
import { sortSops, type Sop } from "@/lib/sops";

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
  const [draft, setDraft] = useState({ title: "", body: "" });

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
    setDraft({ title: s.title, body: s.body });
    setEditing(true);
  }
  async function add() {
    const s: Sop = { id: `s-${Date.now()}`, title: "New SOP", body: "" };
    if (await save([...list!, s])) {
      setOpenId(s.id);
      startEdit(s);
    }
  }
  async function saveEdit() {
    if (open && (await save(list!.map((s) => (s.id === open.id ? { ...s, ...draft } : s))))) setEditing(false);
  }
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
                    rows={18}
                    value={draft.body}
                    onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
                    aria-label="Steps"
                    placeholder="Write the steps…"
                  />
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
                      <span className="flex gap-3 text-xs font-semibold">
                        <button type="button" className="text-accent hover:underline" onClick={() => startEdit(open)}>
                          Edit
                        </button>
                        <button type="button" className="text-danger hover:underline" onClick={() => remove(open)}>
                          Delete
                        </button>
                      </span>
                    }
                  >
                    {open.title}
                  </SectionHeading>
                  {open.body ? (
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{open.body}</p>
                  ) : (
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
                  <ListRow key={s.id} label={s.title} selected={s.id === openId} onClick={() => pick(s)} />
                ))}
              </ListCard>
            )}
          </div>
        }
      />
    </>
  );
}
