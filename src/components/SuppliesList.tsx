"use client";

import { useEffect, useRef, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { toast } from "@/components/Toast";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  Label,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  Segmented,
} from "@/components/ui";
import {
  EMPTY_SUPPLY,
  dayOf,
  isLow,
  qty,
  qtyWithUnit,
  restockRequest,
  unitFor,
  type Supply,
  type SupplyArea,
  type SupplyValues,
} from "@/lib/supplyRules";

/**
 * One area's supplies — Shop Supplies (/supplies, `area="shop"`) and the Office
 * Dashboard's Office Supplies card (`area="office"`). Each row has − and + to
 * change the count at once; a tap on the name opens the edit window, where a
 * supply that is running low can file a requisition. Stored in the companion
 * database through `endpoint` (src/lib/suppliesApi.ts).
 */

const PLACEHOLDER: Record<SupplyArea, { name: string; location: string }> = {
  shop: { name: "Nitrile gloves (L)", location: "Shelf B, the trailer…" },
  office: { name: "Printer paper", location: "Supply closet…" },
};

async function errorOf(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j?.error) return String(j.error);
  } catch {}
  return `Failed (${res.status}).`;
}

const newKey = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return `supply-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
};

export function SuppliesList({
  area,
  endpoint,
  initial,
  addLabel = "Add supply",
}: {
  area: SupplyArea;
  endpoint: string;
  /** The list read on the server. Without it the list loads itself. */
  initial?: Supply[];
  addLabel?: string;
}) {
  const { role, can } = useAccess();
  const [items, setItems] = useState<Supply[] | null>(initial ?? null);
  const [error, setError] = useState("");
  const [show, setShow] = useState<"all" | "low">("all");
  // The supply in the edit window: one of the list, "new", or none.
  const [editing, setEditing] = useState<Supply | "new" | null>(null);
  // Taps still on their way to the server, per supply. A reply only replaces
  // the row when no later tap is waiting, so fast taps never jump back.
  const pending = useRef(new Map<number, number>());

  useEffect(() => {
    if (initial) return;
    fetch(endpoint)
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(await errorOf(r)))))
      .then((j) => setItems(j.supplies ?? []))
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Could not load supplies.");
        setItems([]);
      });
  }, [endpoint, initial]);

  const put = (s: Supply) =>
    setItems((list) => {
      const rest = (list ?? []).filter((x) => x.id !== s.id);
      return [...rest, s].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    });

  async function step(s: Supply, delta: number) {
    setError("");
    const next = Math.max(0, s.onHand + delta);
    if (next === s.onHand) return;
    put({ ...s, onHand: next });
    pending.current.set(s.id, (pending.current.get(s.id) ?? 0) + 1);
    try {
      const res = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, delta }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      const { supply } = (await res.json()) as { supply: Supply };
      if (pending.current.get(s.id) === 1) put(supply);
    } catch (e) {
      // Undo this tap only; any later tap keeps its own.
      setItems((list) => (list ?? []).map((x) => (x.id === s.id ? { ...x, onHand: Math.max(0, x.onHand - delta) } : x)));
      setError(e instanceof Error ? e.message : "Could not save the count.");
    } finally {
      pending.current.set(s.id, (pending.current.get(s.id) ?? 1) - 1);
    }
  }

  if (!items) return <Loading label="Loading supplies…" />;

  const low = items.filter(isLow);
  const shown = show === "low" ? low : items;

  return (
    <div className="space-y-3">
      {error && <Banner tone="error">{error}</Banner>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {low.length > 0 ? (
          <Segmented
            label="Which supplies"
            size="sm"
            value={show}
            onChange={setShow}
            options={[
              { value: "all", label: `All ${items.length}` },
              { value: "low", label: `Running low ${low.length}` },
            ]}
          />
        ) : (
          <span />
        )}
        <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
          {addLabel}
        </Button>
      </div>

      {items.length === 0 ? (
        <EmptyState>No supplies yet. Add the things you want to keep count of.</EmptyState>
      ) : (
        <ListCard>
          {shown.map((s) => (
            <SupplyRow key={s.id} s={s} onOpen={() => setEditing(s)} onStep={(d) => void step(s, d)} />
          ))}
        </ListCard>
      )}

      {editing && (
        <SupplyEditor
          area={area}
          endpoint={endpoint}
          supply={editing === "new" ? null : items.find((x) => x.id === editing.id) ?? editing}
          canDelete={role !== "field"}
          canRequest={can("requisitions")}
          onSaved={(s) => put(s)}
          onDeleted={(id) => setItems((list) => (list ?? []).filter((x) => x.id !== id))}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SupplyRow({ s, onOpen, onStep }: { s: Supply; onOpen: () => void; onStep: (delta: number) => void }) {
  const low = isLow(s);
  const out = low && s.onHand <= 0;
  return (
    <div className="flex items-center gap-1 border-b border-line-soft pr-2 last:border-b-0">
      <ListRow
        onClick={onOpen}
        chevron={false}
        className="min-w-0 flex-1 !border-b-0"
        label={s.name}
        desc={
          <MetaLine
            items={[
              low && <span className={`font-semibold ${out ? "text-danger" : "text-warn"}`}>{out ? "Out" : "Low"}</span>,
              s.location,
              s.reorderAt > 0 && `Reorder at ${qty(s.reorderAt)}`,
              s.requestedAt && `Requested ${dayOf(s.requestedAt, false)}`,
            ]}
          />
        }
      />
      <IconButton label={`One less ${s.name}`} disabled={s.onHand <= 0} onClick={() => onStep(-1)}>
        <span aria-hidden className="text-xl leading-none">−</span>
      </IconButton>
      <div className="w-14 text-center leading-tight">
        <div className={`text-base font-semibold tabular-nums ${out ? "text-danger" : low ? "text-warn" : ""}`}>
          {qty(s.onHand)}
        </div>
        {s.unit && <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">{unitFor(s.onHand, s.unit)}</div>}
      </div>
      <IconButton label={`One more ${s.name}`} onClick={() => onStep(1)}>
        <span aria-hidden className="text-xl leading-none">+</span>
      </IconButton>
    </div>
  );
}

type Draft = Record<keyof SupplyValues, string>;

const toDraft = (v: SupplyValues): Draft => ({
  name: v.name,
  unit: v.unit,
  onHand: qty(v.onHand),
  reorderAt: qty(v.reorderAt),
  location: v.location,
});

function SupplyEditor({
  area,
  endpoint,
  supply,
  canDelete,
  canRequest,
  onSaved,
  onDeleted,
  onClose,
}: {
  area: SupplyArea;
  endpoint: string;
  supply: Supply | null;
  canDelete: boolean;
  canRequest: boolean;
  onSaved: (s: Supply) => void;
  onDeleted: (id: number) => void;
  onClose: () => void;
}) {
  // What the window opened with: an edit sends only the fields changed since,
  // so it never overwrites a count someone else tapped meanwhile.
  const [start] = useState<Draft>(() => toDraft(supply ?? EMPTY_SUPPLY));
  const [draft, setDraft] = useState<Draft>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [amount, setAmount] = useState("");
  const [requestKey] = useState(newKey);

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [k]: e.target.value });

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      const changed = supply
        ? Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== start[k as keyof Draft]))
        : draft;
      if (supply && Object.keys(changed).length === 0) return onClose();
      const res = await fetch(endpoint, {
        method: supply ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(supply ? { id: supply.id } : {}), ...changed }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      onSaved(((await res.json()) as { supply: Supply }).supply);
      toast(supply ? "Saved" : "Supply added");
      onClose();
    });

  const remove = () => {
    if (!supply || !window.confirm(`Delete "${supply.name}"? This cannot be undone.`)) return;
    void run(async () => {
      const res = await fetch(`${endpoint}?id=${supply.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await errorOf(res));
      onDeleted(supply.id);
      toast("Deleted");
      onClose();
    });
  };

  const request = () =>
    run(async () => {
      if (!supply) return;
      const res = await fetch("/api/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...restockRequest(supply, amount), clientKey: requestKey }),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      // The requisition is filed; the stamp only marks the row.
      const mark = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: supply.id, requested: true }),
      });
      if (mark.ok) onSaved(((await mark.json()) as { supply: Supply }).supply);
      toast("Requisition filed");
      onClose();
    });

  const low = supply && isLow(supply);

  return (
    <Dialog
      onClose={onClose}
      busy={busy}
      title={supply ? supply.name : "Add a supply"}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {supply && canDelete && (
            <Button variant="ghost" onClick={remove} disabled={busy} className="ml-auto">
              Delete
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Banner tone="error">{error}</Banner>}

        {low && canRequest && (
          <Banner tone="warning">
            <p className="font-semibold">
              {supply.onHand <= 0 ? "Out" : `Running low: ${qtyWithUnit(supply.onHand, supply.unit)} left`}
              {supply.requestedAt && `. Requisition filed ${dayOf(supply.requestedAt)}.`}
            </p>
            <p className="mt-1 text-[13px]">File a requisition so the office orders more. It shows on Requisitions.</p>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div className="w-40">
                <Label htmlFor="supply-amount">How many to get (optional)</Label>
                <Input
                  id="supply-amount"
                  inputMode="decimal"
                  value={amount}
                  maxLength={20}
                  placeholder={supply.unit || "Amount"}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <Button variant="outline" onClick={request} disabled={busy}>
                Request more
              </Button>
            </div>
          </Banner>
        )}

        <div>
          <Label htmlFor="supply-name">Name</Label>
          <Input id="supply-name" value={draft.name} maxLength={80} placeholder={PLACEHOLDER[area].name} onChange={set("name")} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="supply-on-hand">On hand</Label>
            <Input id="supply-on-hand" type="number" inputMode="decimal" min={0} step="any" value={draft.onHand} onChange={set("onHand")} />
          </div>
          <div>
            <Label htmlFor="supply-unit">Unit</Label>
            <Input id="supply-unit" value={draft.unit} maxLength={20} placeholder="boxes, rolls, cans" onChange={set("unit")} />
          </div>
        </div>
        <div>
          <Label htmlFor="supply-reorder">Reorder at</Label>
          <Input id="supply-reorder" type="number" inputMode="decimal" min={0} step="any" value={draft.reorderAt} onChange={set("reorderAt")} />
          <p className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">
            When the count gets this low it shows in Needs attention. Leave 0 for no warning.
          </p>
        </div>
        <div>
          <Label htmlFor="supply-location">Where it&apos;s kept</Label>
          <Input id="supply-location" value={draft.location} maxLength={60} placeholder={PLACEHOLDER[area].location} onChange={set("location")} />
        </div>
      </div>
    </Dialog>
  );
}
