/**
 * TWO LIVE INVOICES ON ONE JOB BILLING THE SAME LINES.
 *
 * Berger Bunkhouse, November 2026: #520 (pending) and #523 (draft) carry the
 * same 160 lines. #523 was made two hours after the month's review ran, with
 * its deposit at $0, so sending it would have billed Kevin the month twice and
 * $18,282 too much. Nothing else in the review compares one invoice with
 * another: every invoice check reads a single invoice, and each copy foots.
 *
 * A line is matched by cost code, name and cost. A split month (labor on one
 * invoice, materials at cost on another) shares no lines, so it stays silent;
 * a denied invoice and its re-issue are skipped because denied is not live.
 */
import { defineJobCheck } from "../checkTypes";
import { cents, findingKey, money, type Finding, type InvoiceEvidence } from "../types";
import { isDepositLine } from "./shared";

export interface DuplicateInvoiceConfig {
  /** At least this many shared lines. */
  minSharedLines: number;
  /** And at least this share of the smaller invoice's lines. */
  minSharedShare: number;
}

const keyed = (inv: InvoiceEvidence) =>
  inv.lines
    .filter((l) => !isDepositLine(l) && Math.abs(l.cost) >= 1)
    .map((l) => ({ key: `${l.code}|${l.name}|${cents(l.cost)}`, cost: l.cost }));

export const duplicateInvoiceCheck = defineJobCheck<DuplicateInvoiceConfig>({
  id: "duplicate-invoice",
  title: "Same lines on two invoices",
  description: "No two live client invoices on a job bill the same bills and time.",
  kinds: ["invoice-duplicate"],
  scope: "job",
  run({ config, job }) {
    const live = job.invoices.filter((i) => i.status !== "denied");
    const out: Finding[] = [];
    for (let a = 0; a < live.length; a++) {
      for (let b = a + 1; b < live.length; b++) {
        const A = keyed(live[a]);
        const B = keyed(live[b]);
        if (!A.length || !B.length) continue;
        const left = new Map<string, number>();
        for (const l of A) left.set(l.key, (left.get(l.key) ?? 0) + 1);
        let shared = 0;
        let cost = 0;
        for (const l of B) {
          const n = left.get(l.key) ?? 0;
          if (!n) continue;
          left.set(l.key, n - 1);
          shared++;
          cost += l.cost;
        }
        if (shared < config.minSharedLines) continue;
        if (shared < config.minSharedShare * Math.min(A.length, B.length)) continue;
        const [x, y] = [live[a], live[b]];
        const name = (i: InvoiceEvidence) => `#${i.number || i.id} (${i.status})`;
        // The draft is the likelier copy; name it so the office deletes the right one.
        const copy = [x, y].find((i) => i.status === "draft");
        out.push({
          jobId: job.jobId,
          jobName: job.jobName,
          customerName: job.customerName,
          invoiceId: (copy ?? y).id,
          invoiceNumber: (copy ?? y).number,
          key: findingKey("invoice-duplicate", job.jobId, [x.id, y.id].sort().join("+")),
          kind: "invoice-duplicate",
          severity: "error",
          title: `Invoices ${name(x)} and ${name(y)} bill the same ${shared} lines`,
          detail:
            `${shared} lines, ${money(cents(cost))} of cost, are on both invoices. Sending both bills the ` +
            `client twice for the same work. ` +
            (copy
              ? `Delete the copy (likely draft #${copy.number || copy.id}) in JobTread, after checking which one was sent.`
              : `Check which one was sent, and void or delete the other in JobTread.`),
          amount: cents(cost),
          sourceLink: (copy ?? y).jtUrl,
          sourceLabel: "Open in JobTread",
        });
      }
    }
    return out;
  },
});
