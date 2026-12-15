"use client";

import { useEffect, useMemo, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { Dialog } from "@/components/Dialog";
import { openFeatureRequest } from "@/components/FeatureRequestFab";
import { StickyActionBar } from "@/components/StickyActionBar";
import { toast } from "@/components/Toast";
import {
  Button,
  Chip,
  ChipScroller,
  CountBadge,
  FilterChip,
  IconButton,
  Input,
  ListCard,
  ListRow,
  SectionHeading,
  Segmented,
  Select,
} from "@/components/ui";
import {
  DRAFT_KEY,
  EMPTY_DRAFT,
  ROLE_NAME,
  changeCount,
  cleanDraft,
  planMarkdown,
  type Draft,
  type NewPlacement,
  type PageDraft,
  type PlannedPage,
} from "@/lib/pageMapDraft";
import { ROLES, type Role } from "@/lib/views";
import { NO_MENU_CHANGE, type RoleMenu } from "@/lib/workspaces";
import { PageFlow } from "./PageFlow";
import { PageSheet, PlanSheet } from "./PageMapEditor";
import { MAP, OUTSIDE, build, treeFor, type Device, type Row, type TreeGroup, type TreeNode } from "./pageMapModel";
import { PageTemplatesPanel } from "./PageTemplatesPanel";

export type { Row } from "./pageMapModel";

/**
 * Admin → Page Map: the Role Flow & Layout Builder (owner, 2026-12-15). The
 * default view is the navigation a chosen role meets on a phone (bottom bar,
 * ☰ menu, search only) or a computer (side menu, search only), each entry
 * opening to its top tabs and the pages linked from it. Tapping a page opens a
 * sheet that stages a move, a role change, retirement or a layout note; new
 * pages can be planned into any slot. All of it is a draft kept in this
 * browser (localStorage) and copied out as a Markdown plan for Claude. Nothing
 * here changes the menus, pages or permissions.
 *
 * Live: side menu, gate, roles, bar slots (workspaces.ts, views.ts). Scanned
 * at each build (scripts/gen-page-map.mjs): links, embeds, redirects. The
 * grouping and the tree: pageMapModel.ts. The draft and its plan text:
 * src/lib/pageMapDraft.ts.
 */

const ROLE_LETTER: Record<Role, string> = { admin: "A", office: "O", lead: "L", field: "F", bookkeeper: "B" };
const hue = (i: number) => (i < 0 ? "var(--viz-other)" : `var(--viz-${(i % 8) + 1})`);
const noWay = (r: Row) => !r.menu && r.bars.length === 0 && r.inn.length === 0 && r.embedsIn.length === 0;

type Lens = "all" | "unused" | "unlinked" | "draft";
type Mode = "tree" | "flow" | "templates";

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

export function PageMapPanel() {
  const access = useAccess();
  const pad = useMedia("(min-width: 744px)");
  const wide = useMedia("(min-width: 1024px)");
  const [role, setRole] = useState<Role>("office");
  const [device, setDevice] = useState<Device>("phone");
  const [menus, setMenus] = useState<Partial<Record<Role, RoleMenu>>>({});
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [q, setQ] = useState("");
  const [lens, setLens] = useState<Lens>("all");
  const [mode, setMode] = useState<Mode>("tree");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [planning, setPlanning] = useState<PlannedPage | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [flowSel, setFlowSel] = useState<string | null>(null);
  const [draft, setDraftState] = useState<Draft>(EMPTY_DRAFT);

  // The draft survives a refresh: read once, written on every change.
  useEffect(() => {
    try {
      const s = localStorage.getItem(DRAFT_KEY);
      if (s) setDraftState(cleanDraft(JSON.parse(s)));
    } catch {
      /* a bad stored draft starts empty */
    }
  }, []);
  const setDraft = (next: Draft) => {
    setDraftState(next);
    try {
      if (changeCount(next) === 0) localStorage.removeItem(DRAFT_KEY);
      else localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    } catch {
      toast("The draft could not be saved on this device", { tone: "error" });
    }
  };

  useEffect(() => {
    fetch("/api/team/menu")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.roleMenus && setMenus(j.roleMenus))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/usage?days=30")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { routes?: { key: string; views: number }[] } | null) => {
        if (!live || !d?.routes) return;
        const m: Record<string, number> = {};
        for (const r of d.routes) m[r.key] = r.views;
        setCounts(m);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // The flow chart needs a wide screen; a phone never shows it.
  useEffect(() => {
    if (!wide && mode === "flow") setMode("tree");
  }, [wide, mode]);

  const { rows: base, wsIndex, entries } = useMemo(
    () => build(role, menus[role] ?? NO_MENU_CHANGE, device),
    [role, menus, device],
  );
  const rows = useMemo(
    () => base.map((r) => ({ ...r, views30: counts && r.view ? counts[r.view] ?? 0 : null })),
    [base, counts],
  );
  const byRoute = useMemo(() => new Map(rows.map((r) => [r.route, r])), [rows]);
  const { groups, where } = useMemo(() => treeFor(rows, entries, role, device), [rows, entries, role, device]);
  const visible = useMemo(() => rows.filter((r) => r.roles.includes(role)).sort((a, b) => a.label.localeCompare(b.label)), [rows, role]);

  const staged = (route: string) => !!draft.pages[route];
  const needle = q.trim().toLowerCase();
  const match = (r: Row) =>
    (!needle || (r.label + " " + r.route).toLowerCase().includes(needle)) &&
    (lens === "all" ||
      (lens === "unused" && r.views30 === 0) ||
      (lens === "unlinked" && noWay(r)) ||
      (lens === "draft" && staged(r.route)));
  const filtering = needle !== "" || lens !== "all";
  const plannedHere = draft.planned.filter((p) => p.roles.includes(role));
  const plannedMatch = (p: PlannedPage) =>
    (!needle || p.title.toLowerCase().includes(needle)) && (lens === "all" || lens === "draft");

  const unusedN = visible.filter((r) => r.views30 === 0).length;
  const unlinkedN = visible.filter(noWay).length;
  const n = changeCount(draft);
  const lenses: { id: Lens; label: string; chip: React.ReactNode; title?: string }[] = [
    { id: "all", label: `All (${visible.length})`, chip: `All (${visible.length})` },
    { id: "unused", label: `Unused (${counts ? unusedN : "…"})`, chip: `Unused (${counts ? unusedN : "…"})`, title: "No visits in the last 30 days" },
    { id: "unlinked", label: `Not linked (${unlinkedN})`, chip: `Not linked (${unlinkedN})`, title: "Not in a menu or the bottom bar, and no page links to it" },
    { id: "draft", label: `Draft changes (${n})`, chip: <>Draft changes {n > 0 && <CountBadge n={n} />}</> },
  ];

  const nameOf = (route: string) => byRoute.get(route)?.label ?? route;
  const facts = (route: string) => {
    const r = byRoute.get(route);
    return r ? { label: r.label, views30: r.views30, roles: r.roles, where: where.get(route) ?? "Not open to this role" } : undefined;
  };

  const setPage = (route: string, next: PageDraft | null) => {
    const pages = { ...draft.pages };
    if (next) pages[route] = next;
    else delete pages[route];
    setDraft({ ...draft, pages });
  };
  const newPlan = (to: NewPlacement, parent?: string) =>
    setPlanning({ id: `p${Date.now().toString(36)}`, title: "", to, parent, roles: [role], note: "", role, device });
  const savePlan = (p: PlannedPage) => {
    const has = draft.planned.some((x) => x.id === p.id);
    setDraft({ ...draft, planned: has ? draft.planned.map((x) => (x.id === p.id ? p : x)) : [...draft.planned, p] });
    setPlanning(null);
    toast(has ? "Planned page saved" : "Planned page added to the draft");
  };

  const copyPlan = async () => {
    const md = planMarkdown(draft, facts, new Date().toISOString().slice(0, 10));
    try {
      await navigator.clipboard.writeText(md);
      toast("Plan copied for Claude");
    } catch {
      toast("Could not copy. Your browser blocked the clipboard.", { tone: "error" });
    }
  };
  const canRequest = access.role === "admin" && access.can("requests");
  const sendPlan = () =>
    openFeatureRequest({
      title: `Page Map plan: ${n} staged change${n === 1 ? "" : "s"}`,
      detail: planMarkdown(draft, facts, new Date().toISOString().slice(0, 10)),
    });

  const toggle = (k: string) => {
    const next = new Set(open);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setOpen(next);
  };

  const editRow = editing ? byRoute.get(editing) ?? null : null;

  return (
    <div className={n > 0 ? "pb-4" : ""}>
      {/* Row 1: who and which device. Row 2: find + quick filters. */}
      <div className="flex items-center gap-2">
        {pad ? (
          <Segmented label="Role" value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: ROLE_NAME[r] }))} />
        ) : (
          <Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)} className="min-w-0 flex-1">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAME[r]}
              </option>
            ))}
          </Select>
        )}
        <Segmented
          label="Device"
          value={device}
          onChange={setDevice}
          options={[
            { value: "phone", label: "Phone" },
            { value: "computer", label: "Computer" },
          ]}
        />
        <Button size="sm" variant="secondary" className="shrink-0 pad:hidden" onClick={() => newPlan("primary")}>
          + Plan
        </Button>
        <div className="ml-auto hidden items-center gap-2 pad:flex">
          <Segmented
            label="View"
            value={mode}
            onChange={setMode}
            options={[
              { value: "tree", label: "Tree" },
              ...(wide ? [{ value: "flow" as const, label: "Flow chart" }] : []),
              { value: "templates", label: "Templates" },
            ]}
          />
          <Button size="sm" variant="secondary" onClick={() => newPlan("primary")}>
            + Plan new page
          </Button>
        </div>
      </div>

      {mode === "tree" && (
        <>
          <div className="mt-2 flex items-center gap-2">
            <Input
              type="search"
              placeholder="Find a page…"
              aria-label="Find a page"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="min-w-0 flex-1 pad:max-w-xs"
            />
            {/* A phone gets one drop-down; from pad up the chips sit beside the find box. */}
            <Select aria-label="Show" value={lens} onChange={(e) => setLens(e.target.value as Lens)} className="w-36 shrink-0 pad:hidden">
              {lenses.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
            <ChipScroller className="hidden min-w-0 flex-1 pad:flex">
              {lenses.map((l) => (
                <FilterChip key={l.id} on={lens === l.id} onClick={() => setLens(lens === l.id ? "all" : l.id)} title={l.title}>
                  {l.chip}
                </FilterChip>
              ))}
            </ChipScroller>
          </div>

          <div className="mt-3 space-y-5">
            {groups.map((g) => (
              <Group
                key={g.id}
                g={g}
                role={role}
                device={device}
                open={open}
                filtering={filtering}
                match={match}
                draft={draft}
                planned={plannedHere.filter((p) => plannedMatch(p) && slotOf(p, device) === g.id)}
                plannedUnder={(route) => plannedHere.filter((p) => plannedMatch(p) && p.to === "tab" && p.parent === route)}
                wsIndex={wsIndex}
                toggle={toggle}
                edit={setEditing}
                editPlan={setPlanning}
                planTab={(route) => newPlan("tab", route)}
                planHere={g.id === "search" ? undefined : () => newPlan(g.id === "menu" ? "menu" : "primary")}
              />
            ))}
            <Orphans
              planned={plannedHere.filter((p) => plannedMatch(p) && p.to === "tab" && (!p.parent || !where.has(p.parent)))}
              nameOf={nameOf}
              editPlan={setPlanning}
            />
            {filtering && groups.every((g) => !g.nodes.some((x) => nodeShows(x, match)) && !g.loose.some(match)) && plannedHere.filter(plannedMatch).length === 0 && (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">No matching pages.</p>
            )}
          </div>

          <SectionHeading className="mt-8">Old links (auto-redirect)</SectionHeading>
          <ListCard className="mt-1">
            {MAP.redirects.map((r) => {
              const to = r.to.split("?")[0];
              return <ListRow key={r.from} label={nameOf(to)} desc={`${r.from} → ${r.to}`} onClick={byRoute.has(to) ? () => setEditing(to) : undefined} />;
            })}
          </ListCard>
        </>
      )}

      {mode === "flow" && wide && (
        <div className="mt-4">
          <PageFlow
            rows={rows}
            workspaces={entries.map((e, i) => ({ id: e.id, title: e.title, color: hue(i) })).filter((e) => e.id !== "today")}
            links={MAP.links}
            embeds={MAP.embeds}
            colorOf={(route) => {
              const r = byRoute.get(route);
              return hue(r && r.ws !== OUTSIDE ? wsIndex.get(r.ws) ?? -1 : -1);
            }}
            match={(r) => r.roles.includes(role) && match(r)}
            sel={flowSel}
            setSel={(route) => {
              setFlowSel(route);
              if (route) setEditing(route);
            }}
          />
        </div>
      )}

      {mode === "templates" && (
        <div className="mt-4">
          <PageTemplatesPanel
            rows={rows}
            groups={[...entries.map((e) => ({ id: e.id, title: e.title })), { id: OUTSIDE, title: "Search only" }]}
          />
        </div>
      )}

      {n > 0 && (
        <StickyActionBar className="mt-4 flex-wrap">
          <span className="text-sm font-semibold tabular-nums">
            {n} staged change{n === 1 ? "" : "s"}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)}>
            Clear draft
          </Button>
          <div className="ml-auto flex items-center gap-2">
            {canRequest && (
              <Button variant="secondary" size="sm" onClick={sendPlan}>
                Send to Feature Requests
              </Button>
            )}
            <Button size="sm" onClick={copyPlan}>
              Copy Plan for Claude
            </Button>
          </div>
        </StickyActionBar>
      )}

      <PageSheet
        row={editRow}
        where={editing ? where.get(editing) ?? `Not open to ${ROLE_NAME[role]}` : ""}
        linkedFrom={editRow ? [...new Set([...editRow.inn.map((l) => l.from), ...editRow.embedsIn])].map(nameOf) : []}
        draft={editing ? draft.pages[editing] : undefined}
        role={role}
        device={device}
        parents={visible}
        onChange={setPage}
        onClose={() => setEditing(null)}
      />
      <PlanSheet
        start={planning}
        parents={visible}
        onSave={savePlan}
        onRemove={(id) => {
          setDraft({ ...draft, planned: draft.planned.filter((p) => p.id !== id) });
          setPlanning(null);
        }}
        onClose={() => setPlanning(null)}
      />
      {confirmClear && (
        <Dialog
          role="alertdialog"
          title="Clear the whole draft?"
          description={`This removes all ${n} staged change${n === 1 ? "" : "s"} from this device. Copy the plan first if you want to keep it.`}
          onClose={() => setConfirmClear(false)}
          size="sm"
          footer={
            <>
              <Button variant="secondary" size="sm" onClick={() => setConfirmClear(false)}>
                Keep it
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setDraft({ pages: {}, planned: [] });
                  setConfirmClear(false);
                  toast("Draft cleared");
                }}
              >
                Clear draft
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}

/** Which group a planned page draws in on this device. Tabs draw under their parent. */
function slotOf(p: PlannedPage, device: Device): TreeGroup["id"] | null {
  if (p.to === "tab") return null;
  if (device === "computer") return "rail";
  return p.to === "menu" ? "menu" : "bar";
}

const nodeShows = (x: TreeNode, match: (r: Row) => boolean) =>
  match(x.row) || x.tabs.some(match) || x.subs.some(match);

function Group({
  g,
  role,
  device,
  open,
  filtering,
  match,
  draft,
  planned,
  plannedUnder,
  wsIndex,
  toggle,
  edit,
  editPlan,
  planTab,
  planHere,
}: {
  g: TreeGroup;
  role: Role;
  device: Device;
  open: Set<string>;
  filtering: boolean;
  match: (r: Row) => boolean;
  draft: Draft;
  planned: PlannedPage[];
  plannedUnder: (route: string) => PlannedPage[];
  wsIndex: Map<string, number>;
  toggle: (k: string) => void;
  edit: (route: string) => void;
  editPlan: (p: PlannedPage) => void;
  planTab: (route: string) => void;
  planHere?: () => void;
}) {
  const nodes = filtering ? g.nodes.filter((x) => nodeShows(x, match) || plannedUnder(x.row.route).length > 0) : g.nodes;
  const loose = filtering ? g.loose.filter(match) : g.loose;
  if (!nodes.length && !loose.length && !planned.length) return null;
  const count = g.nodes.length + g.loose.length;
  return (
    <section>
      <SectionHeading
        trailing={
          planHere ? (
            <Button variant="ghost" size="xs" onClick={planHere}>
              + Plan a page here
            </Button>
          ) : undefined
        }
      >
        {g.title} · {count}
      </SectionHeading>
      {g.id === "search" && (
        <p className="mb-1 text-[12px] text-neutral-500 dark:text-neutral-400">
          {ROLE_NAME[role]} can open these, but no {device === "phone" ? "bottom-bar button or menu row" : "side-menu entry"} leads to them.
        </p>
      )}
      <ListCard className="mt-1">
        {nodes.map((x, i) => {
          const k = `${g.id}:${x.row.route}`;
          const kids = x.tabs.length + x.subs.length + plannedUnder(x.row.route).length;
          const isOpen = open.has(k) || (filtering && kids > 0);
          const tabs = filtering ? x.tabs.filter(match) : x.tabs;
          const subs = filtering ? x.subs.filter(match) : x.subs;
          return (
            <div key={k} className="border-b border-line-soft last:border-b-0">
              <div className="flex items-center">
                <div className="min-w-0 flex-1">
                  <PageRow
                    r={x.row}
                    lead={g.id === "bar" ? `${i + 1}` : undefined}
                    dot={hue(wsIndex.get(x.row.ws) ?? -1)}
                    d={draft.pages[x.row.route]}
                    edit={edit}
                    dim={filtering && !match(x.row)}
                  />
                </div>
                {kids > 0 && (
                  <IconButton label={isOpen ? `Collapse ${x.row.label}` : `Show the ${kids} pages under ${x.row.label}`} onClick={() => toggle(k)}>
                    <span aria-hidden className={`text-[10px] transition-transform ${isOpen ? "rotate-90" : ""}`}>
                      ▶
                    </span>
                    <span className="sr-only">{kids}</span>
                  </IconButton>
                )}
              </div>
              {isOpen && (
                <div className="border-t border-line-soft bg-page/60 pb-2 pl-4 dark:bg-ink/40">
                  {tabs.length > 0 && <SubHead>Top tabs</SubHead>}
                  {tabs.map((r) => (
                    <PageRow key={r.route} r={r} d={draft.pages[r.route]} edit={edit} />
                  ))}
                  {plannedUnder(x.row.route).map((p) => (
                    <PlannedRow key={p.id} p={p} edit={editPlan} />
                  ))}
                  {subs.length > 0 && <SubHead>Linked pages</SubHead>}
                  {subs.map((r) => (
                    <PageRow key={r.route} r={r} d={draft.pages[r.route]} edit={edit} />
                  ))}
                  <Button variant="ghost" size="xs" className="mt-1" onClick={() => planTab(x.row.route)}>
                    + Plan a tab under {x.row.label}
                  </Button>
                </div>
              )}
            </div>
          );
        })}
        {loose.map((r) => (
          <div key={r.route} className="border-b border-line-soft last:border-b-0">
            <PageRow r={r} d={draft.pages[r.route]} edit={edit} />
          </div>
        ))}
        {planned.map((p) => (
          <PlannedRow key={p.id} p={p} edit={editPlan} />
        ))}
      </ListCard>
    </section>
  );
}

function SubHead({ children }: { children: React.ReactNode }) {
  return (
    <div className="ui-caption px-3 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-[var(--caption-tracking)] text-neutral-500 dark:text-neutral-400">
      {children}
    </div>
  );
}

function RoleDots({ roles }: { roles: Role[] }) {
  if (roles.length === ROLES.length) return null;
  return (
    <span className="inline-flex gap-0.5" title={`Can open: ${roles.map((r) => ROLE_NAME[r]).join(", ")}`}>
      {ROLES.map((x) => (
        <span
          key={x}
          className={`w-3.5 text-center text-[10px] font-semibold ${roles.includes(x) ? "text-ok" : "text-neutral-300 line-through dark:text-neutral-600"}`}
        >
          {ROLE_LETTER[x]}
        </span>
      ))}
    </span>
  );
}

function PageRow({
  r,
  d,
  edit,
  lead,
  dot,
  dim = false,
}: {
  r: Row;
  d: PageDraft | undefined;
  edit: (route: string) => void;
  lead?: string;
  dot?: string;
  dim?: boolean;
}) {
  const marks: React.ReactNode[] = [];
  if (d?.move?.to === "retire") marks.push(<Chip key="r" tone="danger">Retire</Chip>);
  else if (d?.move) marks.push(<Chip key="m" tone="accent">Moved</Chip>);
  if (d?.roles) marks.push(<Chip key="o" tone="info">Roles</Chip>);
  if (d?.note?.trim()) marks.push(<Chip key="n" tone="neutral" title={d.note}>✎ Note</Chip>);
  return (
    <ListRow
      onClick={() => edit(r.route)}
      className={`${d ? "outline-dashed outline-1 -outline-offset-4 outline-accent" : ""} ${dim ? "opacity-60" : ""}`}
      icon={
        lead ? (
          <span className="w-4 text-center text-xs font-semibold tabular-nums">{lead}</span>
        ) : dot ? (
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: dot }} />
        ) : undefined
      }
      label={r.label}
      desc={<span className="font-mono">{r.route}</span>}
      badge={
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="flex items-center gap-1">{marks}</span>
          <span className="flex items-center gap-2">
            <RoleDots roles={r.roles} />
            {r.views30 !== null && (
              <span
                className={`text-[11px] tabular-nums ${r.views30 === 0 ? "font-semibold text-warn" : "text-neutral-500 dark:text-neutral-400"}`}
                title="Visits in the last 30 days"
              >
                {r.views30 === 0 ? "0 views" : `${r.views30} views`}
              </span>
            )}
          </span>
        </span>
      }
      chevron={false}
    />
  );
}

function PlannedRow({ p, edit }: { p: PlannedPage; edit: (p: PlannedPage) => void }) {
  return (
    <ListRow
      onClick={() => edit(p)}
      className="outline-dashed outline-1 -outline-offset-4 outline-accent"
      icon={<span className="w-4 text-center text-sm font-semibold text-accent">+</span>}
      label={p.title}
      desc={p.note || "Planned page"}
      badge={
        <span className="flex shrink-0 flex-col items-end gap-1">
          <Chip tone="accent">New</Chip>
          <RoleDots roles={p.roles} />
        </span>
      }
      chevron={false}
    />
  );
}

/** Planned tabs whose parent page this role cannot see. */
function Orphans({ planned, nameOf, editPlan }: { planned: PlannedPage[]; nameOf: (route: string) => string; editPlan: (p: PlannedPage) => void }) {
  if (!planned.length) return null;
  return (
    <section>
      <SectionHeading>Planned tabs under other pages</SectionHeading>
      <ListCard className="mt-1">
        {planned.map((p) => (
          <PlannedRow key={p.id} p={{ ...p, note: p.parent ? `Under ${nameOf(p.parent)}` : "No parent page picked" }} edit={() => editPlan(p)} />
        ))}
      </ListCard>
    </section>
  );
}
