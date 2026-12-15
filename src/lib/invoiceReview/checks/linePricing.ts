/**
 * P&O APPLIED AS A MARGIN INSTEAD OF A MARKUP.
 *
 * Ferron #506, Bunkhouse #523 and Sheds #9 (November 2026) price every line at
 * exactly cost ÷ 0.8475: a 15.25% margin where the job's P&O is an 18% markup.
 * Each line comes out a cent or a few short ($210.00 of cost at $247.79, not
 * $247.80), the invoice a few dollars under, and every rate goes to QuickBooks
 * as an odd decimal ($123.894 an hour, not $123.90).
 *
 * The signature is exact. JobTread prices a markup line at round(cost × markup)
 * and writes back the rate that rounding implies, so a correct invoice's
 * rate ÷ unit cost scatters around the markup (Bunkhouse #520: 6 of 145 lines
 * share one ratio) or sits exactly on it (Patio Repair: 1.18 on every line).
 * A margin invoice has every line on one ratio that is not a round markup
 * (1.179941). Dry-run on November 2026's eleven invoices: #506 and #9 only.
 *
 * markupDrift cannot see this (0.01 points) and margin cannot (every line is
 * still above cost). Deposit, warranty, at-cost and credit lines are not judged.
 */
import { WARRANTY_CSI } from "@/lib/warranty";
import { defineInvoiceCheck } from "../checkTypes";
import { cents, findingKey, money } from "../types";
import { isDepositLine } from "./shared";

export interface LinePricingConfig {
  /** A line's unit cost must be at least this to be judged. */
  minUnitCost: number;
  /** The invoice must have at least this many judged lines. */
  minLines: number;
  /** This share of the judged lines must sit on one ratio. */
  minShare: number;
}

const pct = (n: number) => `${+(n * 100).toFixed(2)}%`;

export const linePricingCheck = defineInvoiceCheck<LinePricingConfig>({
  id: "line-pricing",
  title: "P&O applied as a markup",
  description: "No client invoice prices its lines with P&O as a margin instead of a markup.",
  kinds: ["invoice-line-off-markup"],
  scope: "invoice",
  run({ config, job, invoice: inv }) {
    if (inv.status === "denied") return [];
    const lines = inv.lines.filter(
      (l) =>
        !isDepositLine(l) &&
        String(l.code ?? "").trim() !== WARRANTY_CSI &&
        l.unitCost >= config.minUnitCost &&
        l.unitPrice > l.unitCost * 1.001,
    );
    if (lines.length < config.minLines) return [];
    const ratios = lines.map((l) => l.unitPrice / l.unitCost).sort((a, b) => a - b);
    const m = ratios[Math.floor(ratios.length / 2)];
    const same = ratios.filter((r) => Math.abs(r - m) < 1e-7).length;
    if (same < config.minShare * lines.length) return [];
    // A real markup is round to four places (1.18, 1.1325); float noise is not a finding.
    if (Math.abs(m - Math.round(m * 1e4) / 1e4) <= 1e-5) return [];
    const meant = 1 + Math.round((m - 1) * 200) / 200;
    const cost = lines.reduce((s, l) => s + l.cost, 0);
    const price = lines.reduce((s, l) => s + l.price, 0);
    const gap = cents(cost * meant - price);
    return [
      {
        jobId: job.jobId,
        jobName: job.jobName,
        customerName: job.customerName,
        invoiceId: inv.id,
        invoiceNumber: inv.number,
        key: findingKey("invoice-line-off-markup", job.jobId, inv.id),
        kind: "invoice-line-off-markup",
        severity: "warning",
        title: `Invoice #${inv.number || inv.id} — P&O applied as a ${pct(1 - 1 / m)} margin, not a ${pct(meant - 1)} markup`,
        detail:
          `${same} of ${lines.length} lines are priced at cost × ${m.toFixed(6)}, which is a ${pct(1 - 1 / m)} margin. ` +
          `At a ${pct(meant - 1)} markup the invoice would be about ${money(Math.abs(gap))} ${gap >= 0 ? "more" : "less"}, ` +
          `and its rates would be whole cents. As it is, every rate goes to QuickBooks as an odd decimal. ` +
          `Rebuild the invoice with P&O as a markup.`,
        amount: Math.abs(gap),
        sourceLink: inv.jtUrl,
        sourceLabel: "Open in JobTread",
      },
    ];
  },
});
