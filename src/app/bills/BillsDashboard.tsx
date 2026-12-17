"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAccess } from "@/components/AccessProvider";
import { Tabs } from "@/components/ui";

/**
 * BILLS DASHBOARD. One tab row over the bill list, the inbox, Add Bill, accounts
 * payable and the monthly statement / import pages (the Bills hub, 2026-11-27). Each tab is its own route (so each keeps its own
 * view gate and saved links) and loads only its own component: the page passes
 * the section's component as `children`. A tab shows only to someone who holds
 * its view.
 */
const SECTIONS = [
  { id: "bills", label: "Bills", href: "/bills", view: "bills" },
  { id: "inbox", label: "Inbox", href: "/email", view: "email" },
  { id: "add", label: "Add doc", href: "/add-bill", view: "bill-manage" },
  { id: "payable", label: "Accounts Payable", href: "/accounts-payable", view: "accounts-payable" },
  { id: "waivers", label: "Lien Waivers", href: "/lien-waivers", view: "lien-waivers" },
  { id: "sunset", label: "Sunset Statements", href: "/payments", view: "payments" },
  { id: "lswdd", label: "LSWDD Statements", href: "/lswdd", view: "lswdd" },
  { id: "amazon", label: "Amazon Import", href: "/amazon-import", view: "amazon-import" },
  { id: "clones", label: "Bill Clones", href: "/bill-clone", view: "bill-clone" },
  { id: "deletions", label: "Deletions", href: "/bill-deletions", view: "bill-deletions" },
] as const;

export type BillsSection = (typeof SECTIONS)[number]["id"];

/** The tab row. On a phone it steps aside while one bill is open: a single
 *  bill is a detail page, and ten tabs above it only push the bill down. */
function SectionTabs({ section }: { section: BillsSection }) {
  const { can } = useAccess();
  const billOpen = section === "bills" && Boolean(useSearchParams().get("docId"));
  return (
    <div className={billOpen ? "hidden pad:block" : ""}>
      <Tabs
        label="Bills sections"
        className="mb-4"
        items={SECTIONS.filter((x) => x.id === section || can(x.view)).map((x) => ({
          key: x.id,
          label: x.label,
          href: x.href,
          active: x.id === section,
        }))}
      />
    </div>
  );
}

export function BillsDashboard({ section, children }: { section: BillsSection; children: React.ReactNode }) {
  const wide = section === "bills" || section === "inbox" || section === "sunset" || section === "clones";
  return (
    <main className="w-full max-w-2xl px-4 pad:px-7 lg:max-w-[96rem] pb-24 pt-3 pad:pt-6">
      <h1 className="sr-only">Bills</h1>
      <Suspense fallback={null}>
        <SectionTabs section={section} />
      </Suspense>
      <div className={wide ? "" : "max-w-5xl"}>{children}</div>
    </main>
  );
}
