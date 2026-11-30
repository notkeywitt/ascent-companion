"use client";

import { useEffect, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { HubTemplate, type HubCard, type Kpi } from "@/components/templates";
import { WORKSPACES } from "@/lib/workspaces";

/**
 * The Invoicing hub (pilot for the page templates, 2026-11-29). Cards come from
 * the workspace list, so a renamed page renames here too. Counts are read-only:
 * the drafts queue (Tracking Sheets' gate) and open invoice findings (the
 * Needs Attention gate). A count the reader cannot see is not fetched.
 */
const SECTIONS: { title: string; views: string[] }[] = [
  { title: "Close the month", views: ["recode", "invoice-review", "invoicing-summary"] },
  { title: "Send and collect", views: ["client-budget", "ar-aging", "deposit-tracker"] },
];

const allTabs = WORKSPACES.flatMap((w) => w.tabs);

export function InvoicingHub() {
  const { can } = useAccess();
  const [toCode, setToCode] = useState<number | null>(null);
  const [checks, setChecks] = useState<number | null>(null);

  useEffect(() => {
    if (can("recode"))
      fetch("/api/coding-queue")
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => b?.bills && setToCode(b.bills.length))
        .catch(() => {});
    if (can("attention"))
      fetch("/api/findings")
        .then((r) => (r.ok ? r.json() : null))
        .then(
          (b) =>
            b?.rows &&
            setChecks(
              b.rows.filter(
                (f: { hidden: boolean; source: string }) =>
                  !f.hidden && (f.source === "invoice-review" || f.source === "flagged-bills"),
              ).length,
            ),
        )
        .catch(() => {});
  }, [can]);

  const badge: Record<string, number | null> = { recode: toCode, "invoice-review": checks };
  const kpis: Kpi[] = [
    can("recode") && {
      label: "Bills to code",
      value: toCode ?? "—",
      tone: toCode ? "warn" : undefined,
      href: "/trackingsheet",
    },
    can("attention") && {
      label: "Open checks",
      value: checks ?? "—",
      tone: checks ? "warn" : undefined,
      href: "/invoice-review",
    },
  ].filter(Boolean) as Kpi[];

  return (
    <HubTemplate
      title="Invoicing"
      kpis={kpis}
      sections={SECTIONS.map((s) => ({
        title: s.title,
        cards: s.views
          .filter(can)
          .map((v) => allTabs.find((t) => t.view === v))
          .filter((t) => t !== undefined)
          .map((t): HubCard => ({
            href: t.href,
            title: t.label,
            desc: t.desc,
            badge: badge[t.view] ?? undefined,
          })),
      }))}
    />
  );
}
