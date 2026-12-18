/**
 * Replace Invoice (owner, 2026-12-18): a subcontractor sends an updated invoice
 * for a bill already in JobTread. The office uploads the new file and fixes the
 * bill's lines in one pop-up; the route swaps the file and writes the lines.
 *
 * This is the pure half: what the pop-up sent, checked against the lines the
 * bill actually carries, turned into the writes to make. Pinned by
 * replaceInvoice.test.ts.
 */

export interface ReplaceLineEdit {
  id: string;
  name?: string;
  quantity?: number;
  unitCost?: number;
}

export interface ReplaceLineAdd {
  name: string;
  quantity: number;
  unitCost: number;
}

export interface ReplacePlan {
  edits: ReplaceLineEdit[];
  deletes: string[];
  adds: ReplaceLineAdd[];
}

interface OnBill {
  id: string;
  name?: string | null;
  quantity?: number | null;
  unitCost?: number | null;
}

const num = (v: unknown): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * The writes to make, or an error the office can read. An edit that changes
 * nothing is dropped, so an untouched row writes nothing. A line both edited
 * and removed is just removed.
 */
export function planReplace(raw: unknown, onBill: OnBill[]): ReplacePlan | { error: string } {
  const body = (raw ?? {}) as { edits?: unknown; deletes?: unknown; adds?: unknown };
  const byId = new Map(onBill.map((l) => [l.id, l]));

  const deletes = [...new Set((Array.isArray(body.deletes) ? body.deletes : []).map((d) => String(d ?? "").trim()))]
    .filter(Boolean);
  for (const id of deletes) {
    if (!byId.has(id)) return { error: "A line you removed is no longer on this bill. Reopen it and try again." };
  }

  const edits: ReplaceLineEdit[] = [];
  for (const e of Array.isArray(body.edits) ? body.edits : []) {
    const id = String(e?.id ?? "").trim();
    if (!id || deletes.includes(id)) continue;
    const was = byId.get(id);
    if (!was) return { error: "A line you changed is no longer on this bill. Reopen it and try again." };
    const quantity = num(e.quantity);
    const unitCost = num(e.unitCost);
    if (Number.isNaN(quantity) || Number.isNaN(unitCost)) return { error: "Every amount must be a number." };
    const name = typeof e.name === "string" ? e.name.trim() : undefined;
    const out: ReplaceLineEdit = { id };
    if (name && name !== (was.name ?? "")) out.name = name;
    if (quantity !== undefined && quantity !== was.quantity) out.quantity = quantity;
    if (unitCost !== undefined && unitCost !== was.unitCost) out.unitCost = unitCost;
    if (Object.keys(out).length > 1) edits.push(out);
  }

  const adds: ReplaceLineAdd[] = [];
  for (const a of Array.isArray(body.adds) ? body.adds : []) {
    const quantity = num(a?.quantity) ?? 1;
    const unitCost = num(a?.unitCost);
    if (Number.isNaN(quantity) || unitCost === undefined || Number.isNaN(unitCost)) {
      return { error: "Every new line needs an amount." };
    }
    adds.push({ name: String(a?.name ?? "").trim() || "Line item", quantity, unitCost });
  }

  if (deletes.length && deletes.length === onBill.length && !adds.length) {
    return { error: "The bill would have no lines left. Add the new invoice's lines first." };
  }
  return { edits, deletes, adds };
}
