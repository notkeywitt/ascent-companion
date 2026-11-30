"use client";

import { useEffect, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { InvoicingWidget } from "@/app/invoicing-summary/InvoicingWidget";
import { HubTemplate } from "@/components/templates";
import { CountBadge, ListCard, ListRow } from "@/components/ui";

/**
 * The Invoicing hub, on the Office Dashboard's shape (HubTemplate): the Menu
 * lists the close in order, then the cards. Counts are read-only: the drafts
 * queue (Tracking Sheets' gate) and open invoice findings (the Needs Attention
 * gate). A count the reader cannot see is not fetched.
 */
// Written as routes so the Page Map's scan sees the hub's links.
const MENU = ["/trackingsheet", "/invoice-review", "/invoicing-summary", "/client-budget", "/ar-aging", "/deposit-tracker"];

export function InvoicingHub({ saved }: { saved: unknown }) {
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

  const count = (n: number | null) => (n === null ? <span className="text-neutral-400">—</span> : <CountBadge n={n} />);

  return (
    <HubTemplate
      hub="invoicing"
      title="Invoicing"
      menu={MENU}
      saved={saved}
      columns={2}
      cards={[
        {
          id: "waiting",
          title: "Waiting",
          col: 0,
          children: (
            <ListCard>
              {can("recode") && <ListRow href="/trackingsheet" label="Bills to code" trailing={count(toCode)} />}
              {can("attention") && <ListRow href="/invoice-review" label="Open checks" trailing={count(checks)} />}
            </ListCard>
          ),
        },
        {
          id: "month",
          title: "Monthly invoicing",
          col: 1,
          view: "invoicing-summary",
          bare: true,
          children: <InvoicingWidget />,
        },
      ]}
    />
  );
}
