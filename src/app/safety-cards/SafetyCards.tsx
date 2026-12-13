"use client";

import { useEffect, useState } from "react";

import { HubTabs } from "@/components/HubTabs";
import { toast } from "@/components/Toast";
import {
  Banner,
  btn,
  Button,
  Chip,
  Dialog,
  EmptyState,
  FileDrop,
  Input,
  Label,
  ListCard,
  ListRow,
  Loading,
  MetaLine,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import {
  CARD_TYPES,
  cardState,
  cardTypeLabel,
  currentCards,
  dayLabel,
  type CardInput,
  type CardType,
  type SafetyCard,
} from "@/lib/safetyCardRules";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

/**
 * /safety-cards — each employee's first aid and CPR cards, with the card's
 * photo or scan. Companion DB only (/api/safety-cards). A card 30 days from
 * expiry or past it shows in the warnings (findingSources "safety-cards").
 */

type Employee = { id: string; name: string; position: string };

const FILE_ACCEPT = "application/pdf,image/jpeg,image/png,image/heic,image/webp";
const today = () => new Date().toLocaleDateString("en-CA");
const EMPTY: CardInput = { employeeId: "", employeeName: "", cardType: "first-aid", expires: "", note: "" };

async function errorOf(res: Response): Promise<string> {
  try {
    const j = await res.json();
    if (j?.error) return String(j.error);
  } catch {}
  return `Failed (${res.status}).`;
}

export function SafetyCards() {
  const [cards, setCards] = useState<SafetyCard[] | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState("");
  // The card being edited: its id, "new", or none.
  const [editing, setEditing] = useState<number | "new" | null>(null);

  async function load() {
    try {
      const r = await fetch("/api/safety-cards", { cache: "no-store" });
      if (!r.ok) throw new Error(await errorOf(r));
      setCards((await r.json()).cards ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the cards.");
    }
  }

  useEffect(() => {
    void load();
    fetch("/api/employees")
      .then((r) => r.json())
      .then((j) => setEmployees(j.employees ?? []))
      .catch(() => {});
  }, []);

  if (!cards) return error ? <Banner tone="error">{error}</Banner> : <Loading />;

  const day = today();
  const current = new Set(currentCards(cards).map((c) => c.id));
  const open = editing === "new" ? null : cards.find((c) => c.id === editing) ?? null;

  return (
    <div className="space-y-4">
      <HubTabs hub="people" />
      <PageHeader
        title="First Aid Cards"
        actions={
          <Button size="sm" onClick={() => setEditing("new")}>
            Add card
          </Button>
        }
      />
      {error && <Banner tone="error">{error}</Banner>}

      {cards.length === 0 ? (
        <EmptyState>No cards yet.</EmptyState>
      ) : (
        <ListCard>
          {cards.map((c) => {
            const st = current.has(c.id) ? cardState(c.expires, day) : "ok";
            return (
              <ListRow
                key={c.id}
                onClick={() => setEditing(c.id)}
                wrap
                label={c.employeeName}
                desc={
                  <MetaLine
                    items={[
                      cardTypeLabel(c.cardType),
                      c.expires ? `Expires ${dayLabel(c.expires)}` : "No expiry date",
                      c.hasScan && "Card on file",
                      c.note,
                    ]}
                  />
                }
                badge={
                  st === "expired" ? (
                    <Chip tone="danger">Expired</Chip>
                  ) : st === "soon" ? (
                    <Chip tone="warning">Expires soon</Chip>
                  ) : undefined
                }
              />
            );
          })}
        </ListCard>
      )}

      {editing !== null && (
        <CardDialog
          card={open}
          employees={employees}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function CardDialog({
  card,
  employees,
  onClose,
  onSaved,
}: {
  card: SafetyCard | null;
  employees: Employee[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<CardInput>(
    card
      ? { employeeId: card.employeeId, employeeName: card.employeeName, cardType: card.cardType, expires: card.expires, note: card.note }
      : EMPTY,
  );
  const [file, setFile] = useState<File | null>(null);
  const [removeScan, setRemoveScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The roster holds active staff; a card for someone who has left keeps its name.
  const people = employees.some((e) => e.name === draft.employeeName) || !draft.employeeName
    ? employees
    : [{ id: draft.employeeId, name: draft.employeeName, position: "" }, ...employees];

  async function save() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/safety-cards", {
        method: card ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(card ? { id: card.id, ...draft } : draft),
      });
      if (!res.ok) throw new Error(await errorOf(res));
      const id = card ? card.id : Number((await res.json()).id);
      if (file) {
        const form = new FormData();
        form.set("id", String(id));
        form.set("file", await shrinkPhoto(file));
        const up = await fetch("/api/safety-cards/scan", { method: "POST", body: form });
        if (!up.ok) throw new Error(await errorOf(up));
      } else if (removeScan && card?.hasScan) {
        const del = await fetch(`/api/safety-cards/scan?id=${card.id}`, { method: "DELETE" });
        if (!del.ok) throw new Error(await errorOf(del));
      }
      toast("Saved");
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!card || !window.confirm(`Delete ${card.employeeName}'s ${cardTypeLabel(card.cardType)} card?`)) return;
    setBusy(true);
    const res = await fetch(`/api/safety-cards?id=${card.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError(await errorOf(res));
    toast("Deleted");
    await onSaved();
  }

  return (
    <Dialog
      title={card ? "Edit card" : "Add card"}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={busy || !draft.employeeName}>
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {card && (
            <Button variant="ghost" className="ml-auto" onClick={remove} disabled={busy}>
              Delete
            </Button>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Banner tone="error">{error}</Banner>}
        <div>
          <Label>Person</Label>
          <Select
            value={draft.employeeName}
            onChange={(e) => {
              const p = people.find((x) => x.name === e.target.value);
              setDraft({ ...draft, employeeName: e.target.value, employeeId: p?.id ?? "" });
            }}
          >
            <option value="">Pick a person</option>
            {people.map((p) => (
              <option key={p.id || p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Card</Label>
            <Select value={draft.cardType} onChange={(e) => setDraft({ ...draft, cardType: e.target.value as CardType })}>
              {CARD_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Expires</Label>
            <Input type="date" value={draft.expires} onChange={(e) => setDraft({ ...draft, expires: e.target.value })} />
          </div>
        </div>
        <div>
          <Label>Note</Label>
          <Textarea rows={2} maxLength={500} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
        </div>
        {card?.hasScan && !removeScan && !file && (
          <div className="flex items-center gap-2">
            <a href={`/api/safety-cards/scan?id=${card.id}`} target="_blank" rel="noreferrer" className={btn("outline", "xs")}>
              View card
            </a>
            <Button variant="ghost" size="xs" onClick={() => setRemoveScan(true)}>
              Remove
            </Button>
          </div>
        )}
        <FileDrop
          label={card?.hasScan && !removeScan ? "Replace photo of card" : "Photo of card"}
          hint="Photo or PDF"
          accept={FILE_ACCEPT}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
    </Dialog>
  );
}
