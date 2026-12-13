// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { invoiceDateWindow } from "@/lib/monthClose";
import { pageAll, type PaveConfig } from "./core";

/**
 * The jobs with a client invoice for billing month `ym` (any status but
 * denied, which is the void), dated by `invoiceDateWindow`. The tracking-sheet
 * month close waits only on these jobs. Org-wide, scalars only: about a dozen
 * invoices a month. Probed live 2026-12-11: October 2026 returned 12 invoices
 * on 10 jobs, one page.
 */
export async function getInvoicedJobIds(cfg: PaveConfig, ym: string): Promise<Set<string>> {
  const { from, before } = invoiceDateWindow(ym);
  const nodes = await pageAll<{ job: { id: string } | null }>(cfg, {
    label: "organization.documents (invoiced jobs)",
    query: (args) => ({
      organization: {
        $: { id: cfg.orgId },
        documents: {
          $: {
            ...args,
            where: {
              and: [
                { "=": [{ field: "type" }, { value: "customerInvoice" }] },
                { "!=": [{ field: "status" }, { value: "denied" }] },
                { ">=": [{ field: "issueDate" }, { value: from }] },
                { "<": [{ field: "issueDate" }, { value: before }] },
              ],
            },
          },
          nextPage: {},
          nodes: { job: { id: {} } },
        },
      },
    }),
    pick: (r) => r?.organization?.documents,
  });
  return new Set(nodes.map((n) => n.job?.id ?? "").filter(Boolean));
}
