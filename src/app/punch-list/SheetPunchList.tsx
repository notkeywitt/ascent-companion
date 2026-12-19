"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { Dialog } from "@/components/Dialog";
import { toast } from "@/components/Toast";
import {
  Banner,
  Button,
  Card,
  Chip,
  ChipScroller,
  EmptyState,
  FilterChip,
  Input,
  Label,
  Loading,
  MetaLine,
  QuietInput,
  SectionHeading,
  Select,
  btn,
} from "@/components/ui";
import {
  appChangeCount,
  applySheetOp,
  isDone,
  isPending,
  sheetCounts,
  sheetDate,
  type PunchSheetState,
  type SheetColumn,
  type SheetItem,
  type SheetOp,
  type SheetSetup,
} from "@/lib/punchSheet";

import { OwnerCompare } from "./OwnerCompare";
import { SheetItemEditor, type CrewMember } from "./SheetItemEditor";
import { SheetLayoutEditor } from "./SheetLayoutEditor";

/**
 * One imported punch list (src/lib/punchSheet.ts, /api/punch-list/sheets/[id]):
 * the office's copy of a customer's sheet, worked on a phone.
 *
 *   • The list, grouped by the sheet's section column. Each row's status is a
 *     dropdown right on the row; a tap anywhere else opens the item.
 *   • Every change saves to the app at once, then goes to the linked sheet a
 *     moment later (several taps go as one send).
 *   • "Get sheet changes" brings in edits made in the sheet by hand. The app
 *     checks the sheet on its own when the last check is 10 minutes old.
 *   • The list refreshes every 15 seconds, so the crew sees each other's taps.
 *   • Admin: "Compare with owner's sheet" (OwnerCompare.tsx) settles the list
 *     against the customer's own sheet, read from a mirror tab in our copy.
 */

type Meta = { id: string; title: string; jobId: string; jobName: string; sheetUrl: string; sheetTitle: string };
type Loaded = { meta: Meta; state: PunchSheetState; version: number };
type Filter = "open" | "all" | "mine" | "waiting" | "look";

const POLL_MS = 15_000;
const PUSH_DELAY_MS = 2_000;
const STALE_PULL_MS = 10 * 60_000;
const time = (iso: string) =>
  iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "never";

// ponytail: same as PageMapPanel's; move both to a shared file if a third page needs it.
function useMedia(q: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setOn(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [q]);
  return on;
}

async function post(id: string, body: unknown) {
  const r = await fetch(`/api/punch-list/sheets/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d.error || `Not saved (${r.status}).`);
  return d;
}

export function SheetPunchList({ id }: { id: string }) {
  const access = useAccess();
  const router = useRouter();
  // Admin and office run the sheet link: reading the sheet, settings, the sync
  // status. Leads also make JobTread to-dos. Field and leads just work the list.
  const canManage = access.role === "admin" || access.role === "office";
  const canTask = canManage || access.role === "lead";
  // Only an admin settles our list against the owner's own sheet.
  const canCompare = access.role === "admin";
  const [data, setData] = useState<Loaded | null>(null);
  const [me, setMe] = useState("");
  const [error, setError] = useState("");
  const [crew, setCrew] = useState<CrewMember[]>([]);
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<SheetItem | null>(null);
  // Desktop shows the item beside the list; below that it opens as a bottom sheet.
  const wide = useMedia("(min-width: 1024px)");
  const [settings, setSettings] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [pushing, setPushing] = useState(false);
  const busy = useRef(0);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkedPull = useRef(false);

  const take = useCallback((d: Loaded) => {
    setData((cur) => (cur && cur.version > d.version ? cur : { meta: d.meta, state: d.state, version: d.version }));
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/punch-list/sheets/${id}`);
      const d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || "Could not load the list.");
      if (busy.current === 0) take(d);
      setMe(d.me ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id, take]);

  const push = useCallback(async () => {
    setPushing(true);
    try {
      const d = await post(id, { action: "push" });
      take(d);
      if (d.busy) schedulePush(6_000);
    } catch (e) {
      setError(`Could not send to the sheet: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPushing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, take]);

  const schedulePush = useCallback(
    (ms = PUSH_DELAY_MS) => {
      if (pushTimer.current) clearTimeout(pushTimer.current);
      pushTimer.current = setTimeout(() => void push(), ms);
    },
    [push],
  );

  const pull = useCallback(
    async (quiet = false) => {
      setPulling(true);
      try {
        const d = await post(id, { action: "pull" });
        take(d);
        const s = d.summary ?? {};
        const bits = [
          s.updated && `${s.updated} changed`,
          s.added && `${s.added} new`,
          s.gone && `${s.gone} removed`,
          s.conflicts && `${s.conflicts} need a look`,
        ].filter(Boolean);
        if (!quiet || bits.length) toast(bits.length ? `From the sheet: ${bits.join(", ")}` : "The sheet has no new changes");
        if (d.state && d.state.items.some(isPending)) schedulePush();
      } catch (e) {
        if (!quiet) setError(`Could not read the sheet: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setPulling(false);
      }
    },
    [id, take, schedulePush],
  );

  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => {
      clearInterval(t);
      if (pushTimer.current) clearTimeout(pushTimer.current);
    };
  }, [load]);

  // First load: send anything left waiting, and check the sheet if it is stale.
  useEffect(() => {
    if (!data || checkedPull.current) return;
    checkedPull.current = true;
    if (data.state.items.some(isPending)) schedulePush(500);
    if (canManage && (!data.state.pulledAt || Date.now() - Date.parse(data.state.pulledAt) > STALE_PULL_MS)) void pull(true);
  }, [data, pull, schedulePush, canManage]);

  useEffect(() => {
    fetch("/api/jt-users")
      .then((r) => r.json())
      .then((d: { users?: { id: string; name: string; isInternal: boolean }[] }) =>
        setCrew((d.users ?? []).filter((u) => u.isInternal).map((u) => ({ id: u.id, name: u.name }))),
      )
      .catch(() => setCrew([]));
  }, []);

  const send = useCallback(
    async (op: SheetOp): Promise<boolean> => {
      if (!data) return false;
      const before = data;
      busy.current++;
      setData({ ...data, state: applySheetOp(data.state, op, "", new Date().toISOString(), sheetDate()) });
      setError("");
      try {
        const d = await post(id, { op });
        busy.current--;
        take(d);
        schedulePush();
        return true;
      } catch (e) {
        busy.current--;
        setData(before);
        setError(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },
    [data, id, take, schedulePush],
  );

  const makeTask = async (itemId: string, dueDate: string) => {
    try {
      const d = await post(id, { action: "task", itemId, dueDate });
      if (d.previewed) toast(d.message || "Not sent: JobTread writes are off here.", { tone: "error" });
      else {
        take(d);
        toast("To-do made in JobTread");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), { tone: "error" });
      void load();
    }
  };

  const crewName = useMemo(() => new Map(crew.map((c) => [c.id, c.name])), [crew]);

  const groups = useMemo(() => {
    if (!data) return [];
    const { state } = data;
    const { setup } = state;
    const q = query.trim().toLowerCase();
    const items = state.items.filter((i) => {
      if (q && !i.cells.join(" ").toLowerCase().includes(q)) return false;
      switch (filter) {
        case "open":
          return !i.gone && !isDone(state, i);
        case "mine":
          return !i.gone && Boolean(me) && i.crew.includes(me);
        case "waiting":
          return isPending(i);
        case "look":
          return Boolean(i.gone || (i.conflicts && Object.keys(i.conflicts).length));
        default:
          return true;
      }
    });
    const out = new Map<string, SheetItem[]>();
    for (const i of items) {
      const g = setup.groupCol >= 0 ? i.cells[setup.groupCol]?.trim() || "Other" : "";
      out.set(g, [...(out.get(g) ?? []), i]);
    }
    return [...out.entries()];
  }, [data, filter, query, me]);

  if (!data) return error ? <Banner tone="error">{error}</Banner> : <Loading />;
  const { state, meta } = data;
  const { setup, columns } = state;
  const counts = sheetCounts(state);
  // Changes made in the app that the owner's own sheet may not have yet.
  const appChanges = canCompare ? appChangeCount(state) : 0;
  const statusCol = setup.statusCol >= 0 ? columns[setup.statusCol] : null;
  const detailCols = columns.filter(
    (c) =>
      c.kind !== "hidden" &&
      c.kind !== "long" &&
      ![setup.titleCol, setup.keyCol, setup.groupCol, setup.statusCol, setup.closedDateCol].includes(c.index),
  );
  const open = openId ? state.items.find((i) => i.id === openId) : null;
  const look = state.items.filter((i) => i.gone || (i.conflicts && Object.keys(i.conflicts).length)).length;

  const newItem = () => {
    const cells = columns.map(() => "");
    // Start a new item in the section being looked at, when there is just one.
    if (setup.groupCol >= 0 && groups.length === 1 && groups[0][0]) cells[setup.groupCol] = groups[0][0];
    if (statusCol && statusCol.options.length) cells[statusCol.index] = statusCol.options[0];
    setDraft({ id: crypto.randomUUID(), key: "", row: 0, cells, base: cells.map(() => ""), crew: [], updatedAt: "", updatedBy: "" });
  };

  const syncLine = pushing
    ? "Sending to the sheet…"
    : counts.pending
      ? `${counts.pending} waiting for the sheet`
      : "Sheet up to date";

  const editing = open ?? draft;
  const closeEditor = () => {
    setOpenId(null);
    setDraft(null);
  };
  const editor = (inline: boolean) =>
    editing && (
      <SheetItemEditor
        key={editing.id}
        inline={inline}
        state={state}
        item={editing}
        crew={crew}
        canTask={canTask}
        canSheet={canManage}
        hasJob={Boolean(meta.jobId)}
        onOp={send}
        onTask={makeTask}
        onClose={closeEditor}
      />
    );

  return (
    <main className="w-full max-w-2xl space-y-4 px-4 pb-24 pt-4 pad:px-7 lg:max-w-none">
      {/* The app bar already names the list; the heading is for screen readers. */}
      <h1 className="sr-only">{meta.title}</h1>
      <div className="flex items-center justify-between gap-3">
        <Link href="/punch-list" className="text-sm text-accent">
          ← All punch lists
        </Link>
        {!canManage && (
          <span className="text-xl font-semibold tabular-nums" aria-label={`${counts.done} of ${counts.total} done`}>
            {counts.done}/{counts.total}
          </span>
        )}
      </div>
      {canManage && (
        <>
          <MetaLine
            items={[
              meta.jobName || "No job picked",
              `${counts.done} of ${counts.total} done`,
              syncLine,
              `Sheet checked ${time(state.pulledAt)}`,
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={pulling} onClick={() => pull(false)}>
              {pulling ? "Reading the sheet…" : "Get sheet changes"}
            </Button>
            {counts.pending > 0 && (
              <Button variant="outline" size="sm" disabled={pushing} onClick={() => push()}>
                Send to sheet now
              </Button>
            )}
            {canCompare && (
              <Button variant="outline" size="sm" onClick={() => setComparing(true)}>
                Compare with owner&apos;s sheet
                {appChanges > 0 && ` (${appChanges} to copy)`}
              </Button>
            )}
            <a href={meta.sheetUrl} target="_blank" rel="noreferrer" className={btn("ghost", "sm")}>
              Open the sheet
            </a>
            <Button variant="ghost" size="sm" onClick={() => setSettings(true)}>
              Settings
            </Button>
          </div>
        </>
      )}

      {canManage && state.pushError && <Banner tone="warning">The sheet did not take the last changes: {state.pushError}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}

      <div className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-6 lg:space-y-0 xl:grid-cols-[minmax(0,1fr)_30rem]">
      <div className="min-w-0 space-y-3">
      <div className="space-y-3 lg:flex lg:items-center lg:gap-3 lg:space-y-0">
      <QuietInput className="lg:max-w-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the list" aria-label="Search" />
      <ChipScroller>
        {(
          [
            ["open", "Open"],
            ["all", "All"],
            ["mine", "Mine"],
            ...(canManage
              ? [
                  ["waiting", `Waiting for sheet${counts.pending ? ` (${counts.pending})` : ""}`],
                  ["look", `Needs a look${look ? ` (${look})` : ""}`],
                ]
              : []),
          ] as [Filter, string][]
        ).map(([f, label]) => (
          <FilterChip key={f} on={filter === f} onClick={() => setFilter(f)}>
            {label}
          </FilterChip>
        ))}
      </ChipScroller>
      </div>

      {groups.length === 0 ? (
        <EmptyState>
          {filter === "mine" && !me ? "Your account is not matched to a JobTread user." : "Nothing here."}
        </EmptyState>
      ) : (
        groups.map(([group, items]) => (
          <section key={group || "all"} className="space-y-2">
            {group && <SectionHeading trailing={<span className="text-xs text-neutral-500">{items.length}</span>}>{group}</SectionHeading>}
            <Card pad={false} className="divide-y divide-line-soft">
              {items.map((i) => (
                <ItemRow
                  key={i.id}
                  state={state}
                  item={i}
                  statusCol={statusCol}
                  detailCols={detailCols}
                  crewName={crewName}
                  canManage={canManage}
                  selected={wide && i.id === openId}
                  onOpen={() => setOpenId(i.id)}
                  onStatus={(v) => statusCol && send({ op: "set", id: i.id, col: statusCol.index, value: v })}
                />
              ))}
            </Card>
          </section>
        ))
      )}

      <Button variant="outline" className="w-full lg:w-auto" onClick={newItem}>
        Add an item
      </Button>
      </div>

      <div className="hidden lg:sticky lg:top-[calc(var(--appheader-h,3.5rem)+0.75rem)] lg:block">
        {wide &&
          (editor(true) || (
            <Card className="text-sm text-neutral-500">
              Select an item to edit its details, crew, or JobTread to-do, or click Add an item.
            </Card>
          ))}
      </div>
      </div>

      {!wide && editor(false)}

      {comparing && (
        <OwnerCompare id={id} state={state} onOp={send} onLoaded={(d) => take({ meta, state: d.state, version: d.version })} onClose={() => setComparing(false)} />
      )}

      {settings && (
        <SettingsDialog
          id={id}
          meta={meta}
          columns={columns}
          setup={setup}
          onClose={() => setSettings(false)}
          onSaved={(d) => {
            take(d);
            setSettings(false);
          }}
          onRemoved={() => router.push("/punch-list")}
        />
      )}
    </main>
  );
}

function ItemRow({
  state,
  item,
  statusCol,
  detailCols,
  crewName,
  canManage,
  selected = false,
  onOpen,
  onStatus,
}: {
  state: PunchSheetState;
  item: SheetItem;
  statusCol: SheetColumn | null;
  detailCols: SheetColumn[];
  crewName: Map<string, string>;
  canManage: boolean;
  selected?: boolean;
  onOpen: () => void;
  onStatus: (value: string) => void;
}) {
  const { setup } = state;
  const key = setup.keyCol >= 0 ? item.cells[setup.keyCol] : "";
  const title = (setup.titleCol >= 0 ? item.cells[setup.titleCol] : "") || item.cells.find((v) => v.trim()) || "(blank)";
  const done = isDone(state, item);
  const status = statusCol ? (item.cells[statusCol.index] ?? "") : "";
  const statusOptions = statusCol
    ? statusCol.options.includes(status) || !status
      ? statusCol.options
      : [status, ...statusCol.options]
    : [];
  const people = item.crew.map((c) => crewName.get(c)).filter(Boolean) as string[];
  const conflicted = canManage && item.conflicts && Object.keys(item.conflicts).length > 0;
  const syncChip = canManage && (item.gone || conflicted || item.row === 0 || isPending(item));

  return (
    <div className={`flex items-start gap-3 p-3 ${selected ? "bg-accent/5" : ""}`}>
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
        className="min-h-11 min-w-0 flex-1 cursor-pointer"
      >
        <p className={`text-sm font-semibold ${done ? "text-neutral-500 line-through" : ""}`}>
          {key && <span className="mr-1.5 text-neutral-500">{key}</span>}
          {title}
        </p>
        <MetaLine
          className="mt-0.5"
          items={[
            ...detailCols.map((c) => item.cells[c.index]?.trim()).filter((v): v is string => Boolean(v)),
            ...(people.length ? [people.join(", ")] : []),
          ]}
        />
        {(syncChip || item.taskId) && (
          <div className="mt-1 flex flex-wrap gap-1">
            {canManage && item.gone && <Chip tone="danger">Removed from sheet</Chip>}
            {conflicted && <Chip tone="warning">Sheet differs</Chip>}
            {canManage && !item.gone && item.row === 0 && <Chip tone="info">New</Chip>}
            {canManage && !item.gone && item.row > 0 && isPending(item) && <Chip>Sending</Chip>}
            {item.taskId && !item.taskId.startsWith("pending-") && <Chip tone="success">To-do</Chip>}
          </div>
        )}
      </div>
      {statusCol && (
        <Select
          value={status}
          onChange={(e) => onStatus(e.target.value)}
          aria-label={`${statusCol.header} of ${title}`}
          className="!w-36 shrink-0"
        >
          <option value="">—</option>
          {statusOptions.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

type Job = { id: string; name: string; customer?: string | null };
export const jobLabel = (j: Job) => (j.customer ? `${j.customer} - ${j.name}` : j.name);

export function useJobs() {
  const [jobs, setJobs] = useState<Job[] | null>(null);
  useEffect(() => {
    fetch("/api/jobs")
      .then((r) => r.json())
      .then((d) => setJobs([...(d.jobs ?? [])].sort((a: Job, b: Job) => jobLabel(a).localeCompare(jobLabel(b)))))
      .catch(() => setJobs([]));
  }, []);
  return jobs;
}

function SettingsDialog({
  id,
  meta,
  columns: startColumns,
  setup: startSetup,
  onClose,
  onSaved,
  onRemoved,
}: {
  id: string;
  meta: Meta;
  columns: SheetColumn[];
  setup: SheetSetup;
  onClose: () => void;
  onSaved: (d: Loaded) => void;
  onRemoved: () => void;
}) {
  const jobs = useJobs();
  const [title, setTitle] = useState(meta.title);
  const [jobId, setJobId] = useState(meta.jobId);
  const [columns, setColumns] = useState(startColumns);
  const [setup, setSetup] = useState(startSetup);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      const job = jobs?.find((j) => j.id === jobId);
      await post(id, { action: "rename", title, jobId, jobName: job ? jobLabel(job) : jobId ? meta.jobName : "" });
      onSaved(await post(id, { op: { op: "setup", columns, setup } }));
      toast("Saved");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    const r = await fetch(`/api/punch-list/sheets/${id}`, { method: "DELETE" });
    setBusy(false);
    if (r.ok) onRemoved();
    else setErr("Could not remove it.");
  };

  return (
    <Dialog
      onClose={onClose}
      title="Punch list settings"
      size="lg"
      busy={busy}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {confirm ? (
            <Button variant="danger" onClick={remove} disabled={busy}>
              Yes, remove it from the app
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setConfirm(true)}>
              Remove list
            </Button>
          )}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            Save
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {confirm && <Banner tone="warning">Removing the list deletes the app&apos;s copy only. The Google Sheet stays as it is.</Banner>}
        {err && <Banner tone="error">{err}</Banner>}
        <div>
          <Label>Name</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <Label>Job</Label>
          <Select value={jobId} onChange={(e) => setJobId(e.target.value)} aria-label="Job">
            <option value="">No job</option>
            {meta.jobId && !jobs?.some((j) => j.id === meta.jobId) && <option value={meta.jobId}>{meta.jobName}</option>}
            {(jobs ?? []).map((j) => (
              <option key={j.id} value={j.id}>
                {jobLabel(j)}
              </option>
            ))}
          </Select>
          <p className="mt-1 text-xs text-neutral-500">JobTread to-dos made from this list go on this job.</p>
        </div>
        <SheetLayoutEditor
          columns={columns}
          setup={setup}
          onChange={(c, s) => {
            setColumns(c);
            setSetup(s);
          }}
        />
      </div>
    </Dialog>
  );
}
