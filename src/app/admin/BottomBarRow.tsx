"use client";

import { useMemo, useState } from "react";
import { Button, Select } from "@/components/ui";
import { resolveAllowedViews, type Role } from "@/lib/views";
import { MAX_BAR_SLOTS, MENU_CHOICES, barFor, menuKey } from "@/lib/workspaces";
import { ROLE_LABEL } from "@/lib/preview";

type RoleOverride = { viewsAllow?: string[]; viewsDeny?: string[] };

/**
 * One role's phone bottom bar in Admin → Access. Same controls as the Side
 * Menu rows: arrows to move, Remove, an Add picker and Reset. Saves the whole
 * bar (a list of menu keys) each time; an empty list means the shipped bar.
 */
export function BottomBarRow({
  role,
  bar,
  roleOverride,
  patchBar,
}: {
  role: Role;
  bar: string[];
  roleOverride: RoleOverride;
  patchBar: (role: Role, bar: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  const can = useMemo(() => {
    if (role === "admin") return () => true;
    const views = resolveAllowedViews(role, roleOverride.viewsAllow, roleOverride.viewsDeny);
    return (id: string) => views.has(id);
  }, [role, roleOverride]);

  const items = useMemo(() => barFor(role, can, "", bar), [role, can, bar]);
  const keys = items.map(menuKey);
  const choices = MENU_CHOICES.filter((c) => !keys.includes(c.key) && (c.view === "" || can(c.view)));
  const full = items.length >= MAX_BAR_SLOTS;
  const changed = bar.length > 0;

  function move(index: number, by: -1 | 1) {
    const next = keys.slice();
    [next[index], next[index + by]] = [next[index + by], next[index]];
    patchBar(role, next);
  }

  return (
    <li className="rounded-control border border-line bg-white px-3 py-2 text-sm dark:bg-ink-raised">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{ROLE_LABEL[role]}</span>
        <Button variant="ghost" size="xs" onClick={() => setOpen((o) => !o)} className="shrink-0 !text-accent">
          Bar{changed ? " (edited)" : ""}
        </Button>
      </div>

      {open && (
        <div className="mt-3 border-t border-line-soft pt-3 dark:border-white/10">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs text-neutral-500">
              The <strong>{ROLE_LABEL[role]}</strong> bottom bar, left to right. Use the arrows to
              move an item. It holds up to {MAX_BAR_SLOTS}.
            </span>
            {changed && (
              <Button variant="ghost" size="xs" onClick={() => patchBar(role, [])} className="shrink-0">
                Reset to default
              </Button>
            )}
          </div>
          <ul className="mb-3 divide-y divide-line-soft">
            {items.map((i, index) => (
              <li key={menuKey(i)} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 truncate">{i.label}</span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => move(index, -1)}
                    disabled={index === 0}
                    aria-label={`Move ${i.label} left`}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => move(index, 1)}
                    disabled={index === items.length - 1}
                    aria-label={`Move ${i.label} right`}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => patchBar(role, keys.filter((k) => k !== menuKey(i)))}
                    disabled={items.length <= 1}
                    className="!text-danger"
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {full ? (
            <p className="text-xs text-neutral-500">The bar is full. Remove an item to add another.</p>
          ) : (
            choices.length > 0 && (
              <Select
                value=""
                onChange={(e) => e.target.value && patchBar(role, [...keys, e.target.value])}
                className="w-full !py-1 text-xs"
                aria-label={`Add an item to the ${ROLE_LABEL[role]} bottom bar`}
              >
                <option value="">Add an item…</option>
                {choices.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </Select>
            )
          )}
        </div>
      )}
    </li>
  );
}
