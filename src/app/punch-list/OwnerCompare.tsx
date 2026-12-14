"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { Dialog } from "@/components/Dialog";
import { toast } from "@/components/Toast";
import { Banner, Button, Card, EmptyState, Label, Loading, MetaLine, SectionHeading, Select } from "@/components/ui";
import type { PunchSheetState, SheetOp, SheetRead } from "@/lib/punchSheet";
import {
  compareOwner,
  openCount,
  ownerTodo,
  type OwnerChanged,
  type OwnerDiff,
  type OwnerOnly,
  type OursOnly,
} from "@/lib/punchSheetOwner";

/**
 * Admin: our list against the owner's own sheet (src/lib/punchSheetOwner.ts).
 * The owner's sheet is read from the tab in our copy that mirrors it. Each
 * difference: take the owner's value into our list, or say ours is right, which
 * lists it under "Update the owner's sheet" for typing in by hand.
 */

type Tab = { gid: string; title: string };
type Answer = { tabs: Tab[]; gid: string; tabTitle?: string; missing?: boolean; read?: SheetRead };

const shown = (v: string) => (v.trim() ? v : "(blank)");

/** "Ty, Dec 14" for an app change: the name part of the email and the day. */
function whoWhen(e: { by: string; at: string }): string {
  const name = e.by.split("@")[0] ?? "";
  const who = name ? name[0].toUpperCase() + name.slice(1) : "someone";
  const day = e.at ? new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
  return day ? `${who}, ${day}` : who;
}

export function OwnerCompare({
  id,
  state,
  onOp,
  onLoaded,
  onClose,
}: {
  id: string;
  state: PunchSheetState;
  onOp: (op: SheetOp) => Promise<boolean>;
  /** The list as saved after the read (app changes the owner's sheet now shows are forgotten). */
  onLoaded: (d: { state: PunchSheetState; version: number }) => void;
  onClose: () => void;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [readAt, setReadAt] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await fetch(`/api/punch-list/sheets/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "owner" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) throw new Error(d.error || `Could not read the owner's sheet (${r.status}).`);
      setAnswer(d);
      if (d.state) onLoaded(d);
      setReadAt(new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));
      const owner = (d.tabs as Tab[]).find((t) => /owner/i.test(t.title));
      setPick(d.gid && !d.missing ? d.gid : (owner ?? d.tabs[0])?.gid ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    void read();
  }, [read]);

  const keep = state.owner?.keep;
  const compare = useMemo(() => (answer?.read ? compareOwner(state, answer.read, keep) : null), [answer, state, keep]);

  const run = async (op: SheetOp, done?: string) => {
    setBusy(true);
    const ok = await onOp(op);
    setBusy(false);
    if (ok && done) toast(done);
    return ok;
  };

  const useTab = async () => {
    if (!pick) return;
    if (await run({ op: "owner-tab", gid: pick })) {
      setPicking(false);
      await read();
    }
  };

  const takeOwner = (ch: OwnerChanged, diffs: OwnerDiff[]) =>
    run({ op: "adopt", id: ch.itemId, values: Object.fromEntries(diffs.map((d) => [String(d.col), d.theirs])) }, "Our list now matches");
  const keepOurs = (d: { keepKey: string }, theirs: string, ours: string) =>
    run({ op: "owner-keep", key: d.keepKey, theirs, ours }, "Added to the owner's sheet to-do");
  const addOwnerItem = (o: OwnerOnly) => run({ op: "add", id: crypto.randomUUID(), cells: o.cells, owner: true }, "Added to our list");
  const undo = (keepKey: string) => run({ op: "owner-unkeep", key: keepKey });

  const needTab = answer && (!answer.gid || answer.missing || picking);
  const todo = compare ? ownerTodo(compare) : null;
  const open = compare ? openCount(compare) : 0;

  return (
    <Dialog onClose={onClose} title="Compare with the owner's sheet" size="lg" busy={busy}>
      <div className="space-y-4">
        {error && <Banner tone="error">{error}</Banner>}
        {!answer && loading && <Loading />}

        {answer && needTab && (
          <div className="space-y-2">
            {answer.missing && <Banner tone="warning">The tab picked before is no longer in the sheet. Pick it again.</Banner>}
            <Label>Which tab in our sheet is the owner&apos;s copy?</Label>
            <Select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Owner's copy tab">
              {answer.tabs.map((t) => (
                <option key={t.gid} value={t.gid}>
                  {t.title}
                </option>
              ))}
            </Select>
            <p className="text-xs text-neutral-500">
              It is a tab that copies the owner&apos;s sheet on its own. The app only reads it.
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={useTab} disabled={!pick || busy}>
                Use this tab
              </Button>
              {picking && (
                <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
                  Cancel
                </Button>
              )}
            </div>
          </div>
        )}

        {answer && !needTab && (
          <>
            <MetaLine items={[`Owner's copy: ${answer.tabTitle ?? ""}`, `Read at ${readAt}`, compare && !compare.problem ? `${open} to settle` : ""].filter(Boolean)} />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={read} disabled={loading}>
                {loading ? "Reading…" : "Read it again"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
                Change tab
              </Button>
            </div>
            {compare?.problem && <Banner tone="warning">{compare.problem}</Banner>}
            {compare && !compare.problem && open === 0 && !todo?.cells.length && !todo?.ownerOnly.length && !todo?.oursOnly.length && (
              <EmptyState>Our list matches the owner&apos;s sheet.</EmptyState>
            )}
            {compare && !compare.problem && (
              <>
                <Changed items={compare.changed} busy={busy} onOwner={takeOwner} onOurs={(d) => keepOurs(d, d.theirs, d.ours)} />
                <OnlyOwner items={compare.ownerOnly.filter((o) => !o.kept)} busy={busy} onAdd={addOwnerItem} onLeave={(o) => keepOurs(o, o.cells.join("\t"), "")} />
                <OnlyOurs items={compare.oursOnly.filter((o) => !o.kept && !o.added)} busy={busy} onOurs={(o) => keepOurs(o, "", o.title)} />
                {todo && (todo.cells.length > 0 || todo.ownerOnly.length > 0 || todo.oursOnly.length > 0) && (
                  <section className="space-y-2">
                    <SectionHeading
                      trailing={
                        <span className="text-xs text-neutral-500">
                          {todo.cells.length + todo.oursOnly.length + todo.ownerOnly.length}
                        </span>
                      }
                    >
                      Copy to the owner&apos;s sheet
                    </SectionHeading>
                    <p className="text-xs text-neutral-500">
                      Changes made in the app, and differences you said ours is right on. Make them in the owner&apos;s sheet; each one
                      leaves this list once the owner&apos;s sheet matches.
                    </p>
                    <Card pad={false} className="divide-y divide-line-soft">
                      {todo.cells.map((d) =>
                        d.fromApp && !d.kept ? (
                          <TodoRow
                            key={d.keepKey}
                            action="Use the owner's"
                            onAction={() => takeOwner(d.item, [d])}
                            busy={busy}
                            note={`Changed in the app by ${whoWhen(d.app!)}`}
                          >
                            Row {d.item.ownerRow}
                            {d.item.key ? `, #${d.item.key}` : ""} {d.item.title}: set {d.header} to &ldquo;{shown(d.ours)}&rdquo; (now
                            &ldquo;{shown(d.theirs)}&rdquo;)
                          </TodoRow>
                        ) : (
                          <TodoRow key={d.keepKey} action="Undo" onAction={() => undo(d.keepKey)} busy={busy}>
                            Row {d.item.ownerRow}
                            {d.item.key ? `, #${d.item.key}` : ""} {d.item.title}: set {d.header} to &ldquo;{shown(d.ours)}&rdquo; (now
                            &ldquo;{shown(d.theirs)}&rdquo;)
                          </TodoRow>
                        ),
                      )}
                      {todo.oursOnly.map((o) =>
                        o.added && !o.kept ? (
                          <TodoRow key={o.keepKey} busy={busy} note={`Added in the app by ${whoWhen(o.added)}`}>
                            Add {o.key ? `#${o.key} ` : ""}
                            {o.title}
                          </TodoRow>
                        ) : (
                          <TodoRow key={o.keepKey} action="Undo" onAction={() => undo(o.keepKey)} busy={busy}>
                            Add {o.key ? `#${o.key} ` : ""}
                            {o.title}
                          </TodoRow>
                        ),
                      )}
                      {todo.ownerOnly.map((o) => (
                        <TodoRow key={o.keepKey} action="Undo" onAction={() => undo(o.keepKey)} busy={busy}>
                          Remove row {o.ownerRow}
                          {o.key ? `, #${o.key}` : ""} {o.title}
                        </TodoRow>
                      ))}
                    </Card>
                  </section>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Changed({
  items,
  busy,
  onOwner,
  onOurs,
}: {
  items: OwnerChanged[];
  busy: boolean;
  onOwner: (ch: OwnerChanged, diffs: OwnerDiff[]) => void;
  onOurs: (d: OwnerDiff) => void;
}) {
  const live = items.map((ch) => ({ ch, diffs: ch.diffs.filter((d) => !d.kept && !d.fromApp) })).filter((x) => x.diffs.length);
  if (!live.length) return null;
  return (
    <section className="space-y-2">
      <SectionHeading trailing={<span className="text-xs text-neutral-500">{live.length}</span>}>Different</SectionHeading>
      <Card pad={false} className="divide-y divide-line-soft">
        {live.map(({ ch, diffs }) => (
          <div key={ch.itemId} className="space-y-2 p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-semibold">
                {ch.key && <span className="mr-1.5 text-neutral-500">{ch.key}</span>}
                {ch.title}
              </p>
              {diffs.length > 1 && (
                <Button size="xs" variant="outline" disabled={busy} onClick={() => onOwner(ch, diffs)}>
                  Use all of the owner&apos;s
                </Button>
              )}
            </div>
            {diffs.map((d) => (
              <div key={d.col} className="rounded-control border border-line-soft p-2 text-sm">
                <p className="text-xs font-semibold text-neutral-500">{d.header}</p>
                <p>
                  <span className="text-neutral-500">Ours: </span>
                  {shown(d.ours)}
                </p>
                <p>
                  <span className="text-neutral-500">Owner&apos;s: </span>
                  {shown(d.theirs)}
                </p>
                {d.app && (
                  <p className="mt-1 text-xs text-neutral-500">
                    Ours was changed in the app by {whoWhen(d.app)} (it was &ldquo;{shown(d.app.from)}&rdquo;). The owner&apos;s sheet
                    changed too.
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="xs" variant="outline" disabled={busy} onClick={() => onOwner(ch, [d])}>
                    Use the owner&apos;s
                  </Button>
                  <Button size="xs" variant="ghost" disabled={busy} onClick={() => onOurs(d)}>
                    Ours is right
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </Card>
    </section>
  );
}

function OnlyOwner({
  items,
  busy,
  onAdd,
  onLeave,
}: {
  items: OwnerOnly[];
  busy: boolean;
  onAdd: (o: OwnerOnly) => void;
  onLeave: (o: OwnerOnly) => void;
}) {
  if (!items.length) return null;
  return (
    <section className="space-y-2">
      <SectionHeading trailing={<span className="text-xs text-neutral-500">{items.length}</span>}>
        Only on the owner&apos;s sheet
      </SectionHeading>
      <Card pad={false} className="divide-y divide-line-soft">
        {items.map((o) => (
          <div key={o.keepKey + o.ownerRow} className="space-y-2 p-3">
            <p className="text-sm font-semibold">
              {o.key && <span className="mr-1.5 text-neutral-500">{o.key}</span>}
              {o.title}
            </p>
            <MetaLine items={o.cells.filter((v) => v.trim() && v.trim() !== o.title && v.trim() !== o.key)} />
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="outline" disabled={busy} onClick={() => onAdd(o)}>
                Add to our list
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => onLeave(o)}>
                Leave it off
              </Button>
            </div>
          </div>
        ))}
      </Card>
    </section>
  );
}

function OnlyOurs({ items, busy, onOurs }: { items: OursOnly[]; busy: boolean; onOurs: (o: OursOnly) => void }) {
  if (!items.length) return null;
  return (
    <section className="space-y-2">
      <SectionHeading trailing={<span className="text-xs text-neutral-500">{items.length}</span>}>Only on our list</SectionHeading>
      <Card pad={false} className="divide-y divide-line-soft">
        {items.map((o) => (
          <div key={o.itemId} className="flex items-center justify-between gap-2 p-3">
            <p className="text-sm font-semibold">
              {o.key && <span className="mr-1.5 text-neutral-500">{o.key}</span>}
              {o.title}
            </p>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => onOurs(o)}>
              Ours is right
            </Button>
          </div>
        ))}
      </Card>
    </section>
  );
}

function TodoRow({
  children,
  note,
  action,
  onAction,
  busy,
}: {
  children: React.ReactNode;
  note?: string;
  action?: string;
  onAction?: () => void;
  busy: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-2 p-3 text-sm">
      <div className="min-w-0 flex-1">
        <p>{children}</p>
        {note && <p className="mt-0.5 text-xs text-neutral-500">{note}</p>}
      </div>
      {action && onAction && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={onAction}>
          {action}
        </Button>
      )}
    </div>
  );
}
