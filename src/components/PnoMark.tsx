"use client";

import { useEffect, useState } from "react";
import { Chip } from "@/components/ui";
import type { PnoResult } from "@/lib/invoicePno";

/**
 * Does every line on this client invoice carry the job's P&O? One mark per
 * invoice, on the Tracking Sheet's invoice list and the Invoicing page's cards.
 * Marks drawn in the same moment share one read of /api/stage/pno.
 */
let queue: { id: string; resolve: (r: PnoResult | null) => void }[] = [];
const inFlight = new Map<string, Promise<PnoResult | null>>();

async function flush() {
  const batch = queue;
  queue = [];
  for (let i = 0; i < batch.length; i += 60) {
    const part = batch.slice(i, i + 60);
    let results: Record<string, PnoResult> = {};
    try {
      const res = await fetch(`/api/stage/pno?ids=${part.map((p) => encodeURIComponent(p.id)).join(",")}`);
      if (res.ok) results = (await res.json()).results ?? {};
    } catch {
      // No mark is better than a wrong one.
    }
    for (const p of part) {
      inFlight.delete(p.id);
      p.resolve(results[p.id] ?? null);
    }
  }
}

function load(id: string): Promise<PnoResult | null> {
  let p = inFlight.get(id);
  if (!p) {
    p = new Promise((resolve) => {
      if (!queue.length) setTimeout(flush, 0);
      queue.push({ id, resolve });
    });
    inFlight.set(id, p);
  }
  return p;
}

const pct = (n: number) => `${+n.toFixed(2)}%`;

export function PnoMark({ invoiceId }: { invoiceId: string }) {
  const [r, setR] = useState<PnoResult | null>(null);
  useEffect(() => {
    let live = true;
    setR(null);
    load(invoiceId).then((x) => live && setR(x));
    return () => {
      live = false;
    };
  }, [invoiceId]);

  if (!r || r.atCost || !r.judged) return null;
  if (r.pno == null) {
    return (
      <Chip tone="neutral" title="Set the job's P&O on its Job Details card to check every line on this invoice.">
        No P&amp;O set
      </Chip>
    );
  }
  if (!r.off.length) {
    return (
      <Chip tone="success" title={`All ${r.judged} lines are priced at the job's ${pct(r.pno)} P&O.`}>
        P&amp;O {pct(r.pno)} ✓
      </Chip>
    );
  }
  const list = r.off
    .slice(0, 12)
    .map((l) => `${l.code} ${l.name}: ${pct(l.pno)}`.trim())
    .join("\n");
  return (
    <Chip
      tone="warning"
      title={`${r.off.length} of ${r.judged} lines are not at the job's ${pct(r.pno)} P&O:\n${list}${r.off.length > 12 ? "\n…" : ""}`}
    >
      {r.off.length} off P&amp;O {pct(r.pno)}
    </Chip>
  );
}
