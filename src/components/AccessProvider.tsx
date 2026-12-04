"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Role } from "@/lib/views";
import { NO_MENU_CHANGE, type RoleMenu } from "@/lib/workspaces";

const NO_BAR: string[] = [];

interface Access {
  role: Role;
  views: Set<string>;
  /** True if the current user may see the given view id. */
  can: (viewId: string) => boolean;
  /** The role's side-menu edit from Admin → Access (lib/workspaces.ts railFor). */
  menu: RoleMenu;
  /** The role's saved bottom bar (menu keys); empty = the shipped bar (barFor). */
  bar: string[];
}

const AccessContext = createContext<Access>({
  role: "field",
  views: new Set<string>(),
  can: () => false,
  menu: NO_MENU_CHANGE,
  bar: NO_BAR,
});

/**
 * Provides the signed-in user's role + resolved view set to client nav. Fed by
 * the server layout (which reads the session), so the nav filters without an
 * extra client round-trip. See src/app/layout.tsx and src/lib/views.ts.
 */
export function AccessProvider({
  role,
  views,
  menu = NO_MENU_CHANGE,
  bar = NO_BAR,
  children,
}: {
  role: Role;
  views: string[];
  menu?: RoleMenu;
  bar?: string[];
  children: ReactNode;
}) {
  const key = views.join("|");
  const value = useMemo<Access>(() => {
    const set = new Set(views);
    return { role, views: set, can: (id) => set.has(id), menu, bar };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, key, menu, bar]);
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess(): Access {
  return useContext(AccessContext);
}
