"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";

import { Dialog } from "@/components/Dialog";
import { Card, Chip, MetaLine, Skeleton } from "@/components/ui";
import { fmtDate } from "@/lib/leadBoard";
import { money, money0 } from "@/lib/money";
import type { UnpaidBills } from "@/lib/unpaidBills";

const BillView = dynamic(() => import("@/app/bill/[docId]/BillView").then((m) => m.BillView), {
  ssr: false,
});

/** "Nov 18" — the year is plain from the list's start date. */
const shortDate = (d: string) =>
  d
    ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : "—";

/**
 * Every unpaid or part-paid Bill from November 2026 on, newest first
 * (rules in `src/lib/unpaidBills.ts`). A tap opens the bill in a pop-up.
 */
export function UnpaidBillsWidget() {
  const [data, setData] = useState<UnpaidBills | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    fetch("/api/accounts-payable/unpaid", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not read the bills.");
        setData(j);
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not read the bills."));
  }, [reload]);

  return (
    <Card className="flex h-full min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight">Unpaid bills</h2>
        <Link href="/accounts-payable" className="text-[11px] font-semibold text-accent hover:underline">
          Accounts Payable
        </Link>
      </div>
      {error ? (
        <p className="text-[12px] text-neutral-500">{error}</p>
      ) : !data ? (
        <Skeleton className="h-32 w-full rounded-control" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="text-[26px] font-bold tabular-nums tracking-tight">
              {money0(data.owed)}
            </span>
            <MetaLine
              items={[
                `${data.bills.length} ${data.bills.length === 1 ? "bill" : "bills"} owed`,
                `from ${fmtDate(data.from)}`,
              ]}
            />
          </div>
          {data.bills.length === 0 ? (
            <p className="text-[12px] text-neutral-500">Every bill is paid.</p>
          ) : (
            <ul className="mt-2 max-h-[360px] divide-y divide-line-soft overflow-y-auto">
              {data.bills.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => setOpenId(b.id)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-inner px-1 py-1.5 text-left text-[13px] hover:bg-line-soft"
                  >
                    <span className="w-16 shrink-0 tabular-nums text-neutral-500">
                      <span className="block">{shortDate(b.issueDate)}</span>
                      <span className="block text-[11px]">
                        Due {b.dueDate ? shortDate(b.dueDate) : "—"}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{b.vendor}</span>
                      <span className="block truncate text-[12px] text-neutral-500">
                        {[b.jobName, b.customerName].filter(Boolean).join(" · ") || "No job"}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                      <span className="tabular-nums">{money(b.owed)}</span>
                      {(b.paid === "partial" || b.status === "draft") && (
                        <span className="flex gap-1">
                          {b.status === "draft" && <Chip>Draft</Chip>}
                          {b.paid === "partial" && <Chip tone="warning">Part paid</Chip>}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {openId && (
        <Dialog
          size="xl"
          pad={false}
          label="Bill"
          onClose={() => {
            setOpenId("");
            setReload((n) => n + 1);
          }}
        >
          <BillView key={openId} docId={openId} embedded inset />
        </Dialog>
      )}
    </Card>
  );
}
