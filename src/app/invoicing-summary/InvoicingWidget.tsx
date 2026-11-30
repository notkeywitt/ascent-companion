"use client";

import { useEffect } from "react";
import Link from "next/link";

import { Card, MetaLine, Skeleton } from "@/components/ui";
import { money0 } from "@/lib/money";
import { PaymentMark, liveTotals, useInvoicingSummary } from "./summary";

/** The billing month's invoicing: totals, then each job's payment state. */
export function InvoicingWidget() {
  const { data, loading, error, load } = useInvoicingSummary();
  useEffect(() => {
    void load("");
  }, [load]);
  const live = liveTotals(data?.jobs ?? []);
  const jobs = [...live.included].sort(
    (a, b) =>
      a.customerLabel.localeCompare(b.customerLabel) || a.jobLabel.localeCompare(b.jobLabel),
  );

  return (
    <Card className="flex h-full min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold tracking-tight">
          {data ? `${data.monthLabel} invoicing` : "Monthly invoicing"}
        </h2>
        <Link href="/invoicing-summary" className="text-[11px] font-semibold text-accent hover:underline">
          Invoice Status
        </Link>
      </div>
      <div className="min-h-0 flex-1">
      {error ? (
        <p className="text-[12px] text-neutral-500">{error}</p>
      ) : loading || !data ? (
        <Skeleton className="h-32 w-full rounded-control" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <span className="text-[26px] font-bold tabular-nums tracking-tight">
              {money0(live.total)}
            </span>
            <MetaLine
              items={[
                `${live.invoiced} of ${live.included.length} invoiced`,
                `${money0(live.paid)} paid`,
                `${money0(live.due)} due`,
              ]}
            />
          </div>
          <ul className="mt-2 grid gap-x-6 divide-y divide-line-soft">
            {jobs.map((j) => (
              <li key={j.jtJobId} className="flex items-baseline gap-3 py-1.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{j.jobLabel}</span>
                  <span className="text-neutral-500"> · {j.customerLabel}</span>
                </span>
                <span className="shrink-0 tabular-nums text-neutral-500">{money0(j.total)}</span>
                <span className="w-28 shrink-0 text-right text-[12px]">
                  <PaymentMark job={j} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      </div>
    </Card>
  );
}

