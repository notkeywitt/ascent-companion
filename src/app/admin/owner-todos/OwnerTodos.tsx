"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { Banner, Button, Checkbox, EmptyState, Input, ListCard, Loading, MetaLine, SectionHeading } from "@/components/ui";
import { toast } from "@/components/Toast";
import { orgDay } from "@/lib/orgTime";
import {
  OWNER_GROUPS,
  OWNER_TODOS,
  mergeOwnerTodos,
  ownerStatusText,
  ownerTodoName,
  todoDescription,
  type OwnerJtTodo,
  type OwnerRow,
} from "@/lib/ownerTodos";

/**
 * Admin → Owner To-Dos. The repo's list (src/lib/ownerTodos.ts) joined with
 * the Office job's "Owner: " to-dos. A tick is the to-do's done state in
 * JobTread. Every write goes through the Office dashboard's route,
 * /api/office/todos: POST files a new to-do on the Office job, PATCH ticks it.
 * Nothing here keeps its own copy of a tick; after each write it reads again.
 */

type Result = { ok: boolean; id?: string; previewed?: boolean; error?: string };

async function officeTodos(method: "POST" | "PATCH", body: Record<string, unknown>): Promise<Result> {
  try {
    const res = await fetch("/api/office/todos", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: json.error || "JobTread did not take that change." };
    return { ok: true, id: json.id, previewed: Boolean(json.previewed) };
  } catch {
    return { ok: false, error: "JobTread did not take that change." };
  }
}

const isApp = (url: string) => url.startsWith("/");

export function OwnerTodos() {
  const [todos, setTodos] = useState<OwnerJtTodo[] | null>(null);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // a row key, "all" or "add"
  const [showDone, setShowDone] = useState(false);
  const [title, setTitle] = useState("");
  const [link, setLink] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/owner-todos", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not read the Office job's to-dos.");
      setTodos(json.todos ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read the Office job's to-dos.");
      setTodos((t) => t ?? []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = useMemo(() => mergeOwnerTodos(OWNER_TODOS, todos ?? []), [todos]);
  const open = rows.filter((r) => !r.archived);
  const archived = rows.filter((r) => r.archived);
  const missing = open.filter((r) => r.item && !r.todo && !r.checked);
  const doneCount = rows.filter((r) => r.checked).length;

  /** A write's outcome: false stops the caller. */
  const settle = (r: Result): boolean => {
    if (!r.ok) {
      setErr(r.error || "JobTread did not take that change.");
      return false;
    }
    if (r.previewed) {
      setNotice("Writes are off, so nothing was sent to JobTread.");
      return false;
    }
    return true;
  };

  /** Make the row's to-do on the Office job. Its id, or null. */
  const create = async (row: OwnerRow): Promise<string | null> => {
    const r = await officeTodos("POST", {
      name: ownerTodoName(row.title),
      description: todoDescription({ note: row.note, links: row.links }, window.location.origin),
    });
    return settle(r) && r.id ? r.id : null;
  };

  const toggle = async (row: OwnerRow) => {
    setBusy(row.key);
    setErr("");
    setNotice("");
    const done = !row.checked;
    let id = row.todo?.id ?? null;
    if (!id) id = await create(row);
    if (id && settle(await officeTodos("PATCH", { id, done }))) {
      toast(done ? "Marked done" : "Marked not done");
    }
    await load();
    setBusy(null);
  };

  const addAll = async () => {
    setBusy("all");
    setErr("");
    setNotice("");
    let made = 0;
    for (const row of missing) {
      if (!(await create(row))) break;
      made++;
    }
    if (made) toast(`Added ${made} to JobTread`);
    await load();
    setBusy(null);
  };

  const addOne = async () => {
    const t = title.trim();
    if (!t) return;
    setBusy("add");
    setErr("");
    setNotice("");
    const r = await officeTodos("POST", { name: ownerTodoName(t), description: link.trim() });
    if (settle(r)) {
      setTitle("");
      setLink("");
      toast("Added");
    }
    await load();
    setBusy(null);
  };

  const copy = async () => {
    const text = ownerStatusText(rows, orgDay(new Date().toISOString()));
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied. Paste it into a chat with Claude.");
    } catch {
      setErr("Could not copy. Your browser blocked it.");
    }
  };

  if (todos === null) return <Loading />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm font-semibold">
          {doneCount} of {rows.length} done
        </p>
        {missing.length > 0 && (
          <Button size="sm" variant="secondary" disabled={busy !== null} onClick={addAll}>
            {busy === "all" ? "Adding…" : `Add all missing (${missing.length})`}
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={copy}>
          Copy for Claude
        </Button>
      </div>

      {err && <Banner tone="error">{err}</Banner>}
      {notice && <Banner>{notice}</Banner>}

      {OWNER_GROUPS.map((g) => {
        const list = open.filter((r) => r.group === g);
        if (!list.length) return null;
        return (
          <section key={g} className="space-y-2">
            <SectionHeading trailing={<MetaLine items={[`${list.filter((r) => r.checked).length} of ${list.length}`]} />}>
              {g}
            </SectionHeading>
            <ListCard>
              {list.map((r) => (
                <Row key={r.key} row={r} busy={busy !== null} saving={busy === r.key} onToggle={() => toggle(r)} />
              ))}
            </ListCard>
          </section>
        );
      })}

      {open.length === 0 && <EmptyState>Nothing left to do.</EmptyState>}

      {archived.length > 0 && (
        <section className="space-y-2">
          <SectionHeading open={showDone} onToggle={() => setShowDone((s) => !s)} trailing={<MetaLine items={[String(archived.length)]} />}>
            Done
          </SectionHeading>
          {showDone && (
            <ListCard>
              {archived.map((r) => (
                <Row key={r.key} row={r} busy={busy !== null} saving={busy === r.key} onToggle={() => toggle(r)} />
              ))}
            </ListCard>
          )}
        </section>
      )}

      <section className="space-y-2">
        <SectionHeading>Add a to-do</SectionHeading>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            addOne();
          }}
        >
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing" aria-label="What needs doing" />
          <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link (optional)" aria-label="Link (optional)" inputMode="url" />
          <Button type="submit" disabled={busy !== null || !title.trim()}>
            {busy === "add" ? "Adding…" : "Add"}
          </Button>
        </form>
      </section>
    </div>
  );
}

function Row({ row, busy, saving, onToggle }: { row: OwnerRow; busy: boolean; saving: boolean; onToggle: () => void }) {
  return (
    <div className="border-b border-line-soft last:border-b-0">
      <label className="flex min-h-[56px] cursor-pointer items-start gap-3 px-3 py-3">
        <Checkbox checked={row.checked} disabled={busy} onChange={onToggle} className="mt-0.5 scale-125" aria-label={row.title} />
        <span className={`min-w-0 flex-1 text-sm font-semibold tracking-tight ${row.checked ? "text-neutral-500 line-through" : ""}`}>
          {row.title}
          {saving && <span className="ml-2 text-[12px] font-normal text-neutral-500">Saving…</span>}
        </span>
      </label>
      {(row.note || row.links.length > 0 || (row.item && !row.todo)) && (
        <div className="-mt-2 space-y-1 pb-3 pl-10 pr-3">
          {row.note && <p className="text-[12px] text-neutral-500 dark:text-neutral-400">{row.note}</p>}
          <MetaLine
            items={[
              ...row.links.map((l) => (
                <a
                  key={l.url}
                  href={l.url}
                  target="_blank"
                  rel={isApp(l.url) ? undefined : "noopener noreferrer"}
                  className="inline-flex min-h-8 items-center font-semibold text-accent dark:text-accent-soft"
                >
                  {l.label} ↗
                </a>
              )),
              row.item && !row.todo && !row.checked ? "Not in JobTread yet" : null,
            ]}
          />
        </div>
      )}
    </div>
  );
}
