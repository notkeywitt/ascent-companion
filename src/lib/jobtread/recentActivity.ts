// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { pageEach, type PaveConfig } from "./core";
import { jtIsoToOrgLocal } from "./timeEntries";
import {
  aggregateRecent,
  recentWindow,
  RECENT_DAYS,
  type BillRow,
  type RecentJob,
  type TimeRow,
} from "../recentActivity";

interface TimeNode {
  minutes?: number | string | null;
  startedAt?: string | null;
  job?: { id?: string } | null;
}
interface BillNode {
  cost?: number | string | null;
  job?: { id?: string } | null;
  document?: { issueDate?: string | null } | null;
}

/**
 * Every job's hours and bill dollars over the last `days` days, for the island
 * heat map. Read-only: two FLAT org-wide walks (time entries, bill lines), each
 * cut to the window in the query, nothing nested, so they page at 100 and stay
 * clear of the 413 rule. Time counts by the day it started (org-local); a bill
 * line by its bill's issue date, draft and committed alike, as the month rings
 * do (monthCostByJob.ts).
 */
export async function getRecentActivityByJob(
  cfg: PaveConfig,
  days: number = RECENT_DAYS,
  now: Date = new Date(),
): Promise<{ since: string; until: string; jobs: RecentJob[] }> {
  const { since, until } = recentWindow(now, days);
  // A day of slack either side in the query; the exact days are cut in aggregateRecent.
  const slack = (d: string, by: number) =>
    new Date(Date.parse(`${d}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
  const time: TimeRow[] = [];
  const bills: BillRow[] = [];

  await Promise.all([
    pageEach<TimeNode>(
      cfg,
      {
        label: "organization.timeEntries (recent time, all jobs)",
        query: (args) => ({
          organization: {
            $: { id: cfg.orgId },
            id: {},
            timeEntries: {
              $: { where: { and: [["startedAt", ">=", slack(since, -1)]] }, ...args },
              nextPage: {},
              nodes: { minutes: {}, startedAt: {}, job: { id: {} } },
            },
          },
        }),
        pick: (r) => r?.organization?.timeEntries,
      },
      (rows) => {
        for (const n of rows) {
          time.push({
            jobId: n?.job?.id,
            day: jtIsoToOrgLocal(String(n?.startedAt ?? "")).slice(0, 10),
            minutes: Number(n?.minutes) || 0,
          });
        }
      },
    ),
    pageEach<BillNode>(
      cfg,
      {
        label: "organization.costItems (recent bill lines, all jobs)",
        query: (args) => ({
          organization: {
            $: { id: cfg.orgId },
            id: {},
            costItems: {
              $: {
                where: {
                  and: [
                    [["document", "type"], "=", "vendorBill"],
                    [["document", "status"], "in", ["draft", "pending", "approved"]],
                    [["document", "issueDate"], ">=", since],
                    [["document", "issueDate"], "<=", until],
                  ],
                },
                ...args,
              },
              nextPage: {},
              nodes: { cost: {}, job: { id: {} }, document: { issueDate: {} } },
            },
          },
        }),
        pick: (r) => r?.organization?.costItems,
      },
      (rows) => {
        for (const n of rows) {
          bills.push({ jobId: n?.job?.id, day: n?.document?.issueDate, cost: Number(n?.cost) || 0 });
        }
      },
    ),
  ]);

  return { since, until, jobs: aggregateRecent(time, bills, since, until) };
}
