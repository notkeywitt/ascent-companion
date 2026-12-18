// Part of the JobTread Pave client. Import from "@/lib/jobtread", not from this
// file: jobtread.ts re-exports the public names of every part.

import { checkPno, pnoFromFields, type PnoLine, type PnoResult } from "@/lib/invoicePno";
import { pageEach, pave, type PaveConfig } from "./core";

/**
 * READ — each client invoice checked against its job's P&O (src/lib/invoicePno.ts).
 * Two phases per invoice (PAVE_GOTCHAS: no heavy connection inside a paged one):
 * the job's custom fields, then the invoice's lines, paged.
 */
export async function getInvoicePno(cfg: PaveConfig, invoiceIds: string[]): Promise<Record<string, PnoResult>> {
  const out: Record<string, PnoResult> = {};
  await Promise.all(
    invoiceIds.map(async (id) => {
      const h = await pave(cfg, {
        document: {
          $: { id },
          job: {
            customFieldValues: { $: { size: 25 }, nodes: { value: {}, customField: { name: {} } } },
          },
        },
      });
      const fields = ((h?.document?.job?.customFieldValues?.nodes ?? []) as any[]).map((n) => ({
        name: String(n?.customField?.name ?? ""),
        value: n?.value,
      }));
      const lines: PnoLine[] = [];
      await pageEach<any>(
        cfg,
        {
          label: "document.costItems (invoice P&O)",
          query: (args) => ({
            document: {
              $: { id },
              costItems: {
                $: args,
                nextPage: {},
                nodes: {
                  name: {},
                  quantity: {},
                  unitCost: {},
                  unitPrice: {},
                  cost: {},
                  price: {},
                  costCode: { number: {} },
                },
              },
            },
          }),
          pick: (r) => r?.document?.costItems,
        },
        (rows) => {
          for (const l of rows) {
            lines.push({
              name: String(l.name ?? ""),
              code: String(l.costCode?.number ?? ""),
              quantity: Number(l.quantity) || 0,
              unitCost: Number(l.unitCost) || 0,
              unitPrice: Number(l.unitPrice) || 0,
              cost: Number(l.cost) || 0,
              price: Number(l.price) || 0,
            });
          }
        },
      );
      out[id] = checkPno(lines, pnoFromFields(fields));
    }),
  );
  return out;
}
