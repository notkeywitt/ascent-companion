"use client";

import Link from "next/link";
import { useAccess } from "@/components/AccessProvider";

/**
 * "‹ Admin" above the title of every Admin page (owner, 2026-12-14): it took
 * the place of the nine-tab Admin row. It opens the Admin directory (/admin),
 * so it shows only to someone who can open that page; a person given one
 * admin page on its own (Page Text, say) sees no dead link.
 */
export function AdminBackLink() {
  const { can } = useAccess();
  if (!can("admin")) return null;
  return (
    <Link
      href="/admin"
      className="-ml-2 mb-1 inline-flex min-h-11 items-center rounded-control px-2 text-sm font-semibold text-accent transition hover:bg-accent/10 dark:text-accent-soft"
    >
      ‹ Admin
    </Link>
  );
}
