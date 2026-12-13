"use client";

import { UnpaidBillsWidget } from "@/app/accounts-payable/UnpaidBillsWidget";
import { HubTemplate } from "@/components/templates";
import { AttentionList, useAttention } from "@/components/TodayQueue";

/**
 * The Bills hub (owner, 2026-11-30), on the Office Dashboard's shape
 * (HubTemplate): the Menu lists the bill pages, then the cards — what is
 * waiting (Home's Needs attention rows that belong to bills, each under its
 * own page's gate) and the unpaid bills.
 */
// Written as routes so the Page Map's scan sees the hub's links.
const MENU = ["/bills", "/email", "/accounts-payable", "/lien-waivers", "/payments", "/lswdd", "/amazon-import", "/bill-clone"];
const BILL_QUEUES = new Set(["to-log", "stuck", "w:flagged-bills", "w:draft-bills"]);

export function BillsHub({ saved }: { saved: unknown }) {
  const { rows, done } = useAttention();
  return (
    <HubTemplate
      hub="bills"
      title="Bills"
      menu={MENU}
      saved={saved}
      columns={2}
      cards={[
        {
          id: "waiting",
          title: "Waiting",
          col: 0,
          children: <AttentionList rows={rows.filter((r) => BILL_QUEUES.has(r.key))} done={done} />,
        },
        {
          id: "unpaid",
          title: "Unpaid bills",
          col: 1,
          view: "accounts-payable",
          bare: true,
          children: <UnpaidBillsWidget />,
        },
      ]}
    />
  );
}
