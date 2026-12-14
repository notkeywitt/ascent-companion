"use client";

import { useEffect, useMemo, useState } from "react";

import {
  Banner,
  Button,
  Input,
  Loading,
  PageHeader,
  SectionLabel,
  Select,
  Tabs,
  Toggle,
} from "@/components/ui";
import {
  ROLE_VIEWS,
  ROLES,
  VIEWS,
  resolveAllowedViews,
  type Role,
} from "@/lib/views";
import {
  MENU_CHOICES,
  NO_MENU_CHANGE,
  menuKey,
  railFor,
  type RoleMenu,
} from "@/lib/workspaces";
import { ROLE_LABEL, PREVIEW_COOKIE, parsePreviewRole } from "@/lib/preview";
import { startPreview, stopPreview } from "@/lib/previewClient";
import { AdminBackLink } from "../AdminBackLink";
import { PageMapPanel } from "../PageMapPanel";
import { BottomBarRow } from "../BottomBarRow";
import { DigestSettingsPanel } from "../DigestSettingsPanel";
import { BuildFooter } from "../BuildFooter";
import { ChangeLogPanel } from "../ChangeLogPanel";

interface Member {
  email: string;
  addedBy: string;
  createdAt: string;
  role: Role;
  viewsAllow: string[];
  viewsDeny: string[];
}

type RoleOverride = { viewsAllow: string[]; viewsDeny: string[] };
type RoleOverrides = Partial<Record<Role, RoleOverride>>;
const NO_OVERRIDE: RoleOverride = { viewsAllow: [], viewsDeny: [] };
// Roles a role-default edit can touch. Admin always gets every view — editing
// it here isn't offered, so a bad edit can't lock every admin out of /admin.
const EDITABLE_ROLES: Role[] = ["office", "lead", "field"];

// Views grouped for the override editor, in a stable display order.
const GROUP_ORDER = ["Financials", "Field", "Assistant", "Office", "System"] as const;
const GROUPED = GROUP_ORDER.map((g) => ({
  group: g,
  views: VIEWS.filter((v) => v.group === g),
})).filter((g) => g.views.length > 0);

type AdminTab = "access" | "digest" | "map" | "changelog";

// The Access page's own sections. The other Admin pages are their own routes,
// listed on the Admin directory (/admin); Activity moved to Audit (2026-11-27).
// The directory opens a section with ?tab= (map, digest, changelog).
const ADMIN_SECTIONS: { id: AdminTab; label: string }[] = [
  { id: "access", label: "Access" },
  { id: "digest", label: "Digest" },
  { id: "map", label: "Page Map" },
  { id: "changelog", label: "Change Log" },
];

const isTab = (v: string | null): v is AdminTab => ADMIN_SECTIONS.some((t) => t.id === v);

export default function AccessPage() {
  // No Notices tab since 2026-09-29: /notices is the one place to post one.
  const [tab, setTabState] = useState<AdminTab>("access");
  // Read once on mount (not useSearchParams, which would need a Suspense
  // wrapper), and kept in the address so Back and a shared link reopen it.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (isTab(t)) setTabState(t);
  }, []);
  const setTab = (t: AdminTab) => {
    setTabState(t);
    const url = new URL(window.location.href);
    if (t === "access") url.searchParams.delete("tab");
    else url.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", url);
  };
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 pb-24 pt-6 lg:max-w-[1600px]">
      <AdminBackLink />
      <PageHeader title="Access" className="!mb-4" />
      <Tabs
        label="Access sections"
        items={ADMIN_SECTIONS.map((t) => ({ key: t.id, label: t.label, active: tab === t.id, onClick: () => setTab(t.id) }))}
      />
      {tab === "access" ? (
        <AccessPanel />
      ) : tab === "map" ? (
        <PageMapPanel />
      ) : tab === "changelog" ? (
        <ChangeLogPanel />
      ) : (
        <DigestSettingsPanel />
      )}
      <BuildFooter />
    </main>
  );
}

function AccessPanel() {
  const [envAdmins, setEnvAdmins] = useState<string[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [roleOverrides, setRoleOverrides] = useState<RoleOverrides>({});
  const [roleMenus, setRoleMenus] = useState<Partial<Record<Role, RoleMenu>>>({});
  const [roleBars, setRoleBars] = useState<Partial<Record<Role, string[]>>>({});
  const [me, setMe] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("field");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/team");
      if (!res.ok) {
        setErr(res.status === 403 ? "Only admins can manage team access." : "Failed to load team.");
        return;
      }
      const j = await res.json();
      setEnvAdmins(j.envAdmins ?? []);
      setMembers(j.members ?? []);
      setRoleOverrides(j.roleOverrides ?? {});
      setMe(j.me ?? null);
      setErr("");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    load();
    fetch("/api/team/menu")
      .then((res) => (res.ok ? res.json() : null))
      .then((j) => j && setRoleMenus(j.roleMenus ?? {}));
    fetch("/api/team/bar")
      .then((res) => (res.ok ? res.json() : null))
      .then((j) => j && setRoleBars(j.roleBars ?? {}));
  }, []);

  // Whether the admin is currently viewing the app as another role, read from
  // the preview cookie so the "Return to my view" link only shows when it's
  // actually doing something. (Set/cleared by startPreview/stopPreview, which
  // reload the page, so a one-time read on mount is enough.)
  const previewingAs = useMemo(() => {
    if (typeof document === "undefined") return null;
    const raw = document.cookie
      .split("; ")
      .find((c) => c.startsWith(`${PREVIEW_COOKIE}=`))
      ?.split("=")[1];
    return parsePreviewRole(raw);
  }, []);

  async function patchRole(r: Role, fields: RoleOverride) {
    const res = await fetch("/api/team/roles", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: r, ...fields }),
    });
    if (res.ok) setRoleOverrides((await res.json()).roleOverrides ?? {});
  }

  async function patchMenu(r: Role, menu: RoleMenu) {
    const res = await fetch("/api/team/menu", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: r, ...menu }),
    });
    if (res.ok) setRoleMenus((await res.json()).roleMenus ?? {});
  }

  async function patchBar(r: Role, bar: string[]) {
    const res = await fetch("/api/team/bar", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: r, bar }),
    });
    if (res.ok) setRoleBars((await res.json()).roleBars ?? {});
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!email.includes("@")) return;
    const res = await fetch("/api/team", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    if (res.ok) {
      setEmail("");
      setRole("field");
      setMembers((await res.json()).members ?? []);
    }
  }

  async function patch(memberEmail: string, fields: Partial<Pick<Member, "role" | "viewsAllow" | "viewsDeny">>) {
    const res = await fetch("/api/team", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: memberEmail, ...fields }),
    });
    if (res.ok) setMembers((await res.json()).members ?? []);
  }

  async function remove(em: string) {
    const res = await fetch(`/api/team?email=${encodeURIComponent(em)}`, { method: "DELETE" });
    if (res.ok) setMembers((await res.json()).members ?? []);
  }

  return (
    // Desktop: add form and members on the left, role defaults and side menu on
    // the right. DOM order is the phone order.
    <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-10">
      <div className="lg:col-start-1">
      {me && <p className="mb-3 text-xs text-neutral-500">You&rsquo;re signed in as {me}.</p>}

      {err && (
        <Banner tone="error" className="mb-4">
          {err}
        </Banner>
      )}

      <form onSubmit={add} className="mb-2 flex flex-col gap-2 sm:flex-row">
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teammate@gmail.com"
          className="min-w-0 flex-1"
        />
        <div className="flex gap-2">
          <Select
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            className="min-w-0 flex-1 sm:w-28 sm:flex-none"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <Button type="submit" className="shrink-0">
            Add
          </Button>
        </div>
      </form>
      <p className="mb-5 text-xs text-neutral-500">
        New people default to <strong>Field</strong>. Role or view changes take effect the next
        time that person signs in.
      </p>

      {loading && <Loading label="Loading team…" />}
      </div>

      <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
      <div className="mb-1 flex items-center justify-between gap-2">
        <SectionLabel className="mb-0">Role Defaults</SectionLabel>
        {previewingAs && (
          <button
            onClick={() => stopPreview()}
            className="shrink-0 text-xs font-semibold text-accent hover:underline dark:text-accent-soft"
          >
            Return to my view
          </button>
        )}
      </div>
      <p className="mb-2 text-xs text-neutral-500">
        What everyone in a role sees by default. A person&rsquo;s own overrides (below)
        still apply on top of this. Admin always has full access.{" "}
        <strong>Preview</strong> opens the app&rsquo;s home page as that role sees it;
        use <strong>Return to my view</strong> (here or in the banner) to come back.
      </p>
      <ul className="mb-5 space-y-2">
        {EDITABLE_ROLES.map((r) => (
          <RoleRow key={r} role={r} override={roleOverrides[r] ?? NO_OVERRIDE} patchRole={patchRole} />
        ))}
      </ul>

      <SectionLabel className="mb-1">Side Menu</SectionLabel>
      <p className="mb-2 text-xs text-neutral-500">
        What each role&rsquo;s side menu lists, on an iPad or a computer. Removing an item
        does not take away access: the page still opens from search or a link. An added
        item shows only if the role can open it. The arrows set the order. Changes show on
        the next page load.
      </p>
      <ul className="mb-5 space-y-2">
        {ROLES.map((r) => (
          <MenuRow
            key={r}
            role={r}
            menu={roleMenus[r] ?? NO_MENU_CHANGE}
            roleOverride={roleOverrides[r] ?? NO_OVERRIDE}
            patchMenu={patchMenu}
          />
        ))}
      </ul>

      <SectionLabel className="mb-1">Bottom Bar</SectionLabel>
      <p className="mb-2 text-xs text-neutral-500">
        The buttons along the bottom of a phone, for each role. Removing an item does not
        take away access: the page still opens from the menu or search. An item shows only
        if the role can open it. The arrows set the order. Changes show on the next page load.
      </p>
      <ul className="mb-5 space-y-2">
        {ROLES.map((r) => (
          <BottomBarRow
            key={r}
            role={r}
            bar={roleBars[r] ?? []}
            roleOverride={roleOverrides[r] ?? NO_OVERRIDE}
            patchBar={patchBar}
          />
        ))}
      </ul>
      </div>

      <div className="lg:col-start-1">
      {envAdmins.length > 0 && (
        <div className="mb-4">
          <SectionLabel className="mb-1">Founders (set in hosting config)</SectionLabel>
          <ul className="space-y-1">
            {envAdmins.map((e) => (
              <li
                key={e}
                className="flex items-center justify-between rounded-control border border-line px-3 py-2 text-sm "
              >
                <span>{e}</span>
                <span className="text-xs text-neutral-400">Admin · always allowed</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <SectionLabel className="mb-1">Members</SectionLabel>
      <ul className="space-y-2">
        {members.map((m) => (
          <MemberRow
            key={m.email}
            member={m}
            roleOverride={roleOverrides[m.role] ?? NO_OVERRIDE}
            patch={patch}
            remove={remove}
          />
        ))}
        {!loading && members.length === 0 && (
          <li className="rounded-control border border-dashed border-neutral-300 px-3 py-4 text-center text-sm text-neutral-500 dark:border-neutral-700">
            No added members yet — just the founders above.
          </li>
        )}
      </ul>
      </div>
    </div>
  );
}

function MemberRow({
  member,
  roleOverride,
  patch,
  remove,
}: {
  member: Member;
  roleOverride: RoleOverride;
  patch: (email: string, fields: Partial<Pick<Member, "role" | "viewsAllow" | "viewsDeny">>) => void;
  remove: (email: string) => void;
}) {
  const [open, setOpen] = useState(false);

  // The role's CURRENT default (hardcoded, adjusted by any Role Defaults edit
  // above) — a per-user override is a delta from this, same as what auth.ts
  // bakes into the JWT at sign-in.
  const base = useMemo(
    () => resolveAllowedViews(member.role, roleOverride.viewsAllow, roleOverride.viewsDeny),
    [member.role, roleOverride],
  );
  const effective = useMemo(
    () => resolveAllowedViews(member.role, member.viewsAllow, member.viewsDeny, base),
    [member.role, member.viewsAllow, member.viewsDeny, base],
  );
  const overrideCount = member.viewsAllow.length + member.viewsDeny.length;

  function toggle(viewId: string, on: boolean) {
    const eff = new Set(effective);
    if (on) eff.add(viewId);
    else eff.delete(viewId);
    // Store overrides as deltas from the role's base set.
    const viewsAllow = [...eff].filter((id) => !base.has(id));
    const viewsDeny = [...base].filter((id) => !eff.has(id));
    patch(member.email, { viewsAllow, viewsDeny });
  }

  return (
    <li className="rounded-control border border-line bg-white px-3 py-2 text-sm dark:bg-ink-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate">{member.email}</span>
        <div className="flex shrink-0 items-center gap-2">
          <Select
            value={member.role}
            onChange={(e) => patch(member.email, { role: e.target.value as Role })}
            className="w-24 !py-1 text-xs"
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <button
            onClick={() => setOpen((o) => !o)}
            className="text-xs font-semibold text-accent hover:underline dark:text-accent-soft"
          >
            Views{overrideCount > 0 ? ` (${overrideCount})` : ""}
          </button>
          <button
            onClick={() => remove(member.email)}
            className="text-xs font-semibold text-danger hover:underline"
          >
            Remove
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-3 border-t border-line-soft pt-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs text-neutral-500">
              Toggle what {member.email.split("@")[0]} can open. Defaults come from the{" "}
              <strong>{ROLE_LABEL[member.role]}</strong> role.
            </span>
            {overrideCount > 0 && (
              <button
                onClick={() => patch(member.email, { viewsAllow: [], viewsDeny: [] })}
                className="shrink-0 text-xs font-semibold text-neutral-500 hover:text-accent"
              >
                Reset to role
              </button>
            )}
          </div>
          <div className="space-y-3">
            {GROUPED.map((g) => (
              <div key={g.group}>
                <SectionLabel className="mb-1">{g.group}</SectionLabel>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {g.views.map((v) => {
                    const on = effective.has(v.id);
                    const overridden = on !== base.has(v.id);
                    return (
                      <div key={v.id} className="flex items-center gap-2">
                        <Toggle checked={on} onChange={(next) => toggle(v.id, next)} label={v.label} />
                        {overridden && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-accent">
                            override
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function RoleRow({
  role,
  override,
  patchRole,
}: {
  role: Role;
  override: RoleOverride;
  patchRole: (role: Role, fields: RoleOverride) => void;
}) {
  const [open, setOpen] = useState(false);

  // The hardcoded factory default (lib/views.ts) — what an edit here is a delta
  // from, and what "Reset to default" reverts to.
  const factoryDefault = useMemo(() => new Set(ROLE_VIEWS[role]), [role]);
  const effective = useMemo(
    () => resolveAllowedViews(role, override.viewsAllow, override.viewsDeny),
    [role, override],
  );
  const overrideCount = override.viewsAllow.length + override.viewsDeny.length;

  function toggle(viewId: string, on: boolean) {
    const eff = new Set(effective);
    if (on) eff.add(viewId);
    else eff.delete(viewId);
    const viewsAllow = [...eff].filter((id) => !factoryDefault.has(id));
    const viewsDeny = [...factoryDefault].filter((id) => !eff.has(id));
    patchRole(role, { viewsAllow, viewsDeny });
  }

  return (
    <li className="rounded-control border border-line bg-white px-3 py-2 text-sm dark:bg-ink-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{ROLE_LABEL[role]}</span>
        <div className="flex shrink-0 items-center gap-3">
          <button
            onClick={() => startPreview(role)}
            className="text-xs font-semibold text-accent hover:underline dark:text-accent-soft"
          >
            Preview
          </button>
          <button
            onClick={() => setOpen((o) => !o)}
            className="text-xs font-semibold text-accent hover:underline dark:text-accent-soft"
          >
            Views{overrideCount > 0 ? ` (${overrideCount})` : ""}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-3 border-t border-line-soft pt-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs text-neutral-500">
              Toggle what every <strong>{ROLE_LABEL[role]}</strong> gets by default.
            </span>
            {overrideCount > 0 && (
              <button
                onClick={() => patchRole(role, { viewsAllow: [], viewsDeny: [] })}
                className="shrink-0 text-xs font-semibold text-neutral-500 hover:text-accent"
              >
                Reset to default
              </button>
            )}
          </div>
          <div className="space-y-3">
            {GROUPED.map((g) => (
              <div key={g.group}>
                <SectionLabel className="mb-1">{g.group}</SectionLabel>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {g.views.map((v) => {
                    const on = effective.has(v.id);
                    const overridden = on !== factoryDefault.has(v.id);
                    return (
                      <div key={v.id} className="flex items-center gap-2">
                        <Toggle checked={on} onChange={(next) => toggle(v.id, next)} label={v.label} />
                        {overridden && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-accent">
                            override
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function MenuRow({
  role,
  menu,
  roleOverride,
  patchMenu,
}: {
  role: Role;
  menu: RoleMenu;
  roleOverride: RoleOverride;
  patchMenu: (role: Role, menu: RoleMenu) => void;
}) {
  const [open, setOpen] = useState(false);

  // What the role can open (its Role Defaults included), which decides what
  // its menu can list.
  const can = useMemo(() => {
    if (role === "admin") return () => true;
    const views = resolveAllowedViews(role, roleOverride.viewsAllow, roleOverride.viewsDeny);
    return (id: string) => views.has(id);
  }, [role, roleOverride]);
  const items = useMemo(() => railFor(role, can, "", menu), [role, can, menu]);
  const onMenu = new Set(items.map(menuKey));
  const choices = MENU_CHOICES.filter((c) => !onMenu.has(c.key) && (c.view === "" || can(c.view)));
  const ordered = (menu.order ?? []).length > 0;
  const changeCount = menu.add.length + menu.hide.length + (ordered ? 1 : 0);

  function remove(key: string) {
    if (menu.add.includes(key)) patchMenu(role, { ...menu, add: menu.add.filter((k) => k !== key) });
    else patchMenu(role, { ...menu, hide: [...menu.hide, key] });
  }

  function addItem(key: string) {
    // Un-hiding puts a shipped item back where it was; anything else joins the
    // top group.
    const next = { ...menu, hide: menu.hide.filter((k) => k !== key) };
    if (!railFor(role, can, "", next).some((i) => menuKey(i) === key)) next.add = [...next.add, key];
    patchMenu(role, next);
  }

  function move(index: number, by: -1 | 1) {
    const keys = items.map(menuKey);
    [keys[index], keys[index + by]] = [keys[index + by], keys[index]];
    patchMenu(role, { ...menu, order: keys });
  }

  return (
    <li className="rounded-control border border-line bg-white px-3 py-2 text-sm dark:bg-ink-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{ROLE_LABEL[role]}</span>
        <button
          onClick={() => setOpen((o) => !o)}
          className="shrink-0 text-xs font-semibold text-accent hover:underline dark:text-accent-soft"
        >
          Menu{changeCount > 0 ? ` (${changeCount})` : ""}
        </button>
      </div>

      {open && (
        <div className="mt-3 border-t border-line-soft pt-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs text-neutral-500">
              The <strong>{ROLE_LABEL[role]}</strong> side menu, top to bottom. Use the arrows to
              move an item.
            </span>
            {changeCount > 0 && (
              <button
                onClick={() => patchMenu(role, NO_MENU_CHANGE)}
                className="shrink-0 text-xs font-semibold text-neutral-500 hover:text-accent"
              >
                Reset to default
              </button>
            )}
          </div>
          <ul className="mb-3 divide-y divide-line-soft">
            {items.map((i, index) => {
              const key = menuKey(i);
              const locked = role === "admin" && key === "ws:admin";
              return (
                <li key={key} className={`flex items-center justify-between gap-2 py-1.5 ${i.gap ? "mt-2" : ""}`}>
                  <span className="min-w-0 truncate">
                    {i.label}
                    {menu.add.includes(key) && (
                      <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-accent">
                        added
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                      aria-label={`Move ${i.label} up`}
                      className="h-7 w-7 rounded-chip text-neutral-500 hover:text-accent disabled:opacity-30"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => move(index, 1)}
                      disabled={index === items.length - 1}
                      aria-label={`Move ${i.label} down`}
                      className="h-7 w-7 rounded-chip text-neutral-500 hover:text-accent disabled:opacity-30"
                    >
                      ↓
                    </button>
                    {locked ? (
                      <span className="ml-1 w-14 text-right text-xs text-neutral-400">Always</span>
                    ) : (
                      <button
                        onClick={() => remove(key)}
                        className="ml-1 w-14 text-right text-xs font-semibold text-danger hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
            {items.length === 0 && <li className="py-1.5 text-xs text-neutral-500">Nothing on this menu.</li>}
          </ul>
          {choices.length > 0 && (
            <Select
              value=""
              onChange={(e) => e.target.value && addItem(e.target.value)}
              className="w-full !py-1 text-xs"
              aria-label={`Add an item to the ${ROLE_LABEL[role]} menu`}
            >
              <option value="">Add an item…</option>
              {choices.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}
    </li>
  );
}
