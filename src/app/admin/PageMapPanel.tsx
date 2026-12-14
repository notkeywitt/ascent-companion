"use client";

import { useEffect, useMemo, useState } from "react";

import { Banner, Card, FilterChip, Input, SectionLabel, Segmented, Select } from "@/components/ui";
import { PageFlow } from "./PageFlow";
import { PageTemplatesPanel } from "./PageTemplatesPanel";
import { ROLES, type Role } from "@/lib/views";
import { NO_MENU_CHANGE, type RoleMenu } from "@/lib/workspaces";
import { MAP, OUTSIDE, build, type Device, type Link, type Row } from "./pageMapModel";

export type { Row } from "./pageMapModel";

/**
 * Admin → Page Map. Every page, grouped the way a person meets it: under the
 * side-menu entry (railFor, with the role's saved Side Menu edits) whose page
 * leads to it, following links and tab rows inside pages (owner, 2026-11-29:
 * the map must match what the user sees, not the code's workspace groups).
 *
 * Live (always current): side menu, view gate, roles, bar slots — read from
 * workspaces.ts and views.ts. Scanned (current at each build, see
 * scripts/gen-page-map.mjs): the links between pages, the pages one page draws
 * inside itself, and the redirects.
 */



const ROLE_LETTER: Record<Role, string> = { admin: "A", office: "O", lead: "L", field: "F" };
const ROLE_NAME: Record<Role, string> = { admin: "Admin", office: "Office", lead: "Lead", field: "Field" };

/** Eight chart colours, then they repeat; the name is always written beside the colour. */
const hue = (i: number) => (i < 0 ? "var(--viz-other)" : `var(--viz-${(i % 8) + 1})`);


const noWay = (r: Row) => !r.menu && r.bars.length === 0 && r.inn.length === 0 && r.embedsIn.length === 0;

export function PageMapPanel() {
  const [role, setRole] = useState<Role | null>(null);
  const [menus, setMenus] = useState<Partial<Record<Role, RoleMenu>>>({});
  // No role picked: the admin's side menu, the one that lists every page.
  const seen: Role = role ?? "admin";
  const [device, setDevice] = useState<Device>("computer");
  const { rows: base, wsIndex, entries } = useMemo(
    () => build(seen, menus[seen] ?? NO_MENU_CHANGE, device),
    [seen, menus, device],
  );
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [q, setQ] = useState("");
  const [wsOn, setWsOn] = useState<string | null>(null);
  const [lens, setLens] = useState<"" | "noway">("");
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setMode] = useState<"flow" | "cards" | "templates">("flow");

  // A phone opens on Cards (owner, 2026-12-14): the flow chart needs a wide
  // screen, and its zoom and legend only show with it.
  useEffect(() => {
    if (!window.matchMedia("(min-width: 744px)").matches) setMode("cards");
  }, []);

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

  const rows = useMemo(
    () => base.map((r) => ({ ...r, views30: counts && r.view ? counts[r.view] ?? 0 : null })),
    [base, counts],
  );
  const byRoute = useMemo(() => new Map(rows.map((r) => [r.route, r])), [rows]);
  const colorOf = (route: string) => {
    const r = byRoute.get(route);
    return hue(r && r.ws !== OUTSIDE ? wsIndex.get(r.ws) ?? -1 : -1);
  };
  const nameOf = (route: string) => byRoute.get(route)?.label ?? route;

  const keepNoWs = (r: Row) => {
    const needle = q.trim().toLowerCase();
    return (
      (!role || r.roles.includes(role)) &&
      (lens === "" || noWay(r)) &&
      (!needle || (r.label + " " + r.route).toLowerCase().includes(needle))
    );
  };
  // The flow chart draws Home as its root, so Home is not one of its branches.
  const wsList = useMemo(
    () => entries.map((e, i) => ({ id: e.id, title: e.title, color: hue(i) })).filter((e) => e.id !== "today"),
    [entries],
  );
  const groupList = useMemo(
    () => [...entries.map((e) => ({ id: e.id, title: e.title })), { id: OUTSIDE, title: "Search only" }],
    [entries],
  );
  const groups = useMemo(() => {
    const keep = (r: Row) => (!wsOn || r.ws === wsOn) && keepNoWs(r);
    return groupList
      .map((g) => ({ ...g, rows: rows.filter((r) => r.ws === g.id && keep(r)) }))
      .filter((g) => g.rows.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, groupList, q, wsOn, role, lens]);

  const picked = sel ? byRoute.get(sel) : undefined;
  const flagged = rows.filter(noWay).length;

  const jump = (route: string) => {
    setSel(route);
    if (mode === "cards") requestAnimationFrame(() => document.getElementById("pm-" + route)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };

  return (
    <div>
      {/* Phone: one quiet line, then find + two drop-downs, so the pages start
          above the fold. iPad and up keep the full note and the chips. */}
      <p className="text-xs text-neutral-500 pad:hidden dark:text-neutral-400">
        {rows.length} pages as {ROLE_NAME[seen]} sees the app. Tap a page to see how to get there.
      </p>
      <Input
        type="search"
        placeholder="Find a page"
        aria-label="Find a page"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mt-2 w-full pad:hidden"
      />
      <div className="mt-2 grid grid-cols-2 gap-2 pad:hidden">
        <Select
          aria-label="Section"
          value={lens === "noway" ? "__noway" : wsOn ?? ""}
          onChange={(e) => {
            const v = e.target.value;
            setLens(v === "__noway" ? "noway" : "");
            setWsOn(v === "" || v === "__noway" ? null : v);
          }}
          className="min-w-0"
        >
          <option value="">Section: All</option>
          {groupList.map((w) => (
            <option key={w.id} value={w.id}>
              {w.title}
            </option>
          ))}
          <option value="__noway">Not linked ({flagged})</option>
        </Select>
        <Select
          aria-label="Role"
          value={role ?? ""}
          onChange={(e) => setRole(e.target.value ? (e.target.value as Role) : null)}
          className="min-w-0"
        >
          <option value="">Role: All</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_NAME[r]} can view
            </option>
          ))}
        </Select>
      </div>

      <Banner tone="info" className="hidden pad:block">
        {rows.length} pages, grouped as {ROLE_NAME[seen]} sees the app{" "}
        {device === "phone"
          ? "on a phone: each bottom-bar button and ☰ menu row"
          : "on a computer or iPad: each side-menu entry"}
        , then the pages reached from it by links and tab rows. Pick a role below to see theirs. Click a page to see how to
        get there and what it links to. Links between pages were scanned during the last update.
      </Banner>

      <div className="mt-4 hidden flex-wrap items-center gap-2 pad:flex">
        <FilterChip on={wsOn === null && !lens} onClick={() => { setWsOn(null); setLens(""); }}>
          All
        </FilterChip>
        {groupList.map((w) => (
          <FilterChip key={w.id} on={wsOn === w.id} onClick={() => setWsOn(wsOn === w.id ? null : w.id)}>
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: hue(w.id === OUTSIDE ? -1 : wsIndex.get(w.id) ?? -1) }} />
            {w.title}
          </FilterChip>
        ))}
      </div>
      <div className="mt-2 hidden flex-wrap items-center gap-2 pad:flex">
        {ROLES.map((r) => (
          <FilterChip key={r} on={role === r} onClick={() => setRole(role === r ? null : r)} title={`Pages a ${ROLE_NAME[r]} can open`}>
            {ROLE_NAME[r]} can view
          </FilterChip>
        ))}
        <FilterChip on={lens === "noway"} onClick={() => setLens(lens === "noway" ? "" : "noway")} title="Not in the main menu, bottom bar, or linked from another page">
          Not linked ({flagged})
        </FilterChip>
        <Input placeholder="Find a page" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-[14rem]" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Segmented
          label="Device"
          value={device}
          onChange={setDevice}
          options={[
            { value: "computer", label: "Computer" },
            { value: "phone", label: "Phone" },
          ]}
        />
        <Segmented
          label="View"
          value={mode}
          onChange={setMode}
          options={[
            { value: "flow", label: "Flow chart" },
            { value: "cards", label: "Cards" },
            { value: "templates", label: "Templates" },
          ]}
        />
      </div>

      {mode === "flow" && (
        <div className="mt-4">
          <PageFlow
            rows={rows}
            workspaces={wsList}
            links={MAP.links}
            embeds={MAP.embeds}
            colorOf={colorOf}
            match={keepNoWs}
            sel={sel}
            setSel={setSel}
          />
          {picked && (
            <Card pad={false} className="mt-3">
              <div className="px-3 pt-2 text-sm font-semibold">
                {picked.label} <span className="font-mono text-[11px] font-normal text-neutral-500">{picked.route}</span>
              </div>
              <Detail r={picked} colorOf={colorOf} nameOf={nameOf} jump={jump} />
            </Card>
          )}
        </div>
      )}

      {mode === "templates" && (
        <div className="mt-4">
          <PageTemplatesPanel
            rows={rows}
            groups={groupList}
          />
        </div>
      )}

      <div className={mode === "cards" ? "mt-5 space-y-6" : "hidden"}>
        {groups.map((g) => {
          const c = hue(g.id === OUTSIDE ? -1 : wsIndex.get(g.id) ?? -1);
          return (
            <section key={g.id}>
              <div className="mb-2 flex items-center gap-2 border-l-4 pl-2" style={{ borderColor: c }}>
                <SectionLabel className="mb-0">{g.title}</SectionLabel>
                <span className="text-xs text-neutral-500">{g.rows.length}</span>
              </div>
              <div className="grid grid-cols-1 gap-2 pad:grid-cols-2 lg:grid-cols-3">
                {g.rows.map((r) => {
                  const open = sel === r.route;
                  return (
                    <div key={r.route} id={"pm-" + r.route} className={open ? "col-span-full" : ""}>
                      <Card pad={false} className="overflow-hidden" >
                        <button
                          type="button"
                          onClick={() => setSel(open ? null : r.route)}
                          aria-expanded={open}
                          className="block w-full border-l-4 px-3 py-2 text-left"
                          style={{ borderColor: c }}
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-sm font-semibold">{r.label}</span>
                            <span className="shrink-0 text-[11px] text-neutral-500">
                              {r.views30 !== null ? `${r.views30} views / 30d` : ""}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-neutral-500">{r.route}</div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                            <span title="Roles that can open it">
                              {ROLES.map((x) => (
                                <span
                                  key={x}
                                  className={`mr-0.5 inline-block w-4 rounded-chip text-center font-semibold ${
                                    r.roles.includes(x) ? "bg-ok/15 text-ok" : "text-neutral-400 line-through"
                                  }`}
                                >
                                  {ROLE_LETTER[x]}
                                </span>
                              ))}
                            </span>
                            <span>{r.menu ? "Main menu" : r.searchOnly ? "Search or in-page link" : "Not in menu"}</span>
                            {r.bars.length > 0 && <span>Bottom bar: {r.bars.map((x) => ROLE_LETTER[x]).join("")}</span>}
                            <span>
                              {r.inn.length + r.embedsIn.length} links in · {r.out.length} links out
                            </span>
                            {noWay(r) && <span className="font-semibold text-danger">Not linked</span>}
                          </div>
                        </button>
                        {open && picked && <Detail r={picked} colorOf={colorOf} nameOf={nameOf} jump={jump} />}
                      </Card>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        {groups.length === 0 && <p className="text-sm text-neutral-500">No matching pages.</p>}
      </div>

      <div className="mt-8">
        <SectionLabel>Old links (auto-redirect)</SectionLabel>
        <Card pad={false}>
          <ul className="divide-y divide-line-soft text-sm">
            {MAP.redirects.map((r) => (
              <li key={r.from} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                <span className="font-mono text-xs text-neutral-500">{r.from}</span>
                <span aria-hidden>→</span>
                <Chipish color={colorOf(r.to.split("?")[0])} label={nameOf(r.to.split("?")[0])} extra={r.to.includes("?") ? r.to.split("?")[1] : ""} onClick={() => jump(r.to.split("?")[0])} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Chipish({ color, label, extra, onClick, dashed }: { color: string; label: string; extra?: string; onClick: () => void; dashed?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-pill border px-2.5 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10"
      style={{ borderColor: color, borderStyle: dashed ? "dashed" : "solid" }}
    >
      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
      {extra ? <span className="text-neutral-500">?{extra}</span> : null}
    </button>
  );
}

function Detail({
  r,
  colorOf,
  nameOf,
  jump,
}: {
  r: Row;
  colorOf: (route: string) => string;
  nameOf: (route: string) => string;
  jump: (route: string) => void;
}) {
  const kindMark = (k: Link["kind"]) => (k === "redirect" ? " (redirects)" : k === "push" ? " (after saving)" : k === "strip" ? " (top tab)" : "");
  return (
    <div className="grid gap-4 border-t border-line-soft px-3 py-3 pad:grid-cols-2">
      <div>
        <SectionLabel>Links to ({r.out.length + r.embedsOut.length})</SectionLabel>
        <div className="flex flex-wrap gap-1.5">
          {r.out.map((l) => (
            <Chipish key={l.to} color={colorOf(l.to)} label={nameOf(l.to) + kindMark(l.kind)} extra={l.q?.join(", ")} onClick={() => jump(l.to)} />
          ))}
          {r.embedsOut.map((to) => (
            <Chipish key={"e" + to} dashed color={colorOf(to)} label={nameOf(to) + " (shown inside this page)"} onClick={() => jump(to)} />
          ))}
          {r.out.length + r.embedsOut.length === 0 && <span className="text-sm text-neutral-500">No links out. Use the menu or Back button to leave.</span>}
        </div>
      </div>
      <div>
        <SectionLabel>How to get here</SectionLabel>
        <ul className="mb-2 space-y-0.5 text-sm">
          <li>{r.menu ? `Main menu: ${r.wsTitle}` : "Not in the main menu"}</li>
          {r.bars.length > 0 && <li>Mobile bottom bar: {r.bars.map((x) => ROLE_NAME[x]).join(", ")}</li>}
          {r.searchOnly && <li className="text-neutral-500">{r.searchOnly}</li>}
          {r.redirectsIn.length > 0 && <li className="text-neutral-500">Old links that redirect here: {r.redirectsIn.join(", ")}</li>}
          <li className="text-neutral-500">
            Permission: {r.view ?? "none"} · File: {MAP.pages.find((p) => p.route === r.route)?.file}
          </li>
        </ul>
        <SectionLabel>Linked from ({r.inn.length + r.embedsIn.length})</SectionLabel>
        <div className="flex flex-wrap gap-1.5">
          {r.inn.map((l) => (
            <Chipish key={l.from} color={colorOf(l.from)} label={nameOf(l.from)} extra={l.q?.join(", ")} onClick={() => jump(l.from)} />
          ))}
          {r.embedsIn.map((from) => (
            <Chipish key={"e" + from} dashed color={colorOf(from)} label={nameOf(from) + " (displays this inside)"} onClick={() => jump(from)} />
          ))}
          {r.inn.length + r.embedsIn.length === 0 && <span className="text-sm text-neutral-500">No other page links here.</span>}
        </div>
      </div>
    </div>
  );
}
