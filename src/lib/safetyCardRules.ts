/**
 * First aid / CPR cards — the pure half (no DB), safe in a client component.
 * The store is src/lib/safetyCards.ts; the page is /safety-cards.
 */

export const CARD_TYPES = [
  { key: "first-aid", label: "First aid" },
  { key: "cpr", label: "CPR" },
  { key: "both", label: "First aid + CPR" },
  { key: "other", label: "Other" },
] as const;

export type CardType = (typeof CARD_TYPES)[number]["key"];

export const cardTypeLabel = (t: string) => CARD_TYPES.find((c) => c.key === t)?.label ?? t;

/** Warn this many days before a card expires. */
export const WARN_DAYS = 30;

export interface SafetyCard {
  id: number;
  employeeId: string;
  employeeName: string;
  cardType: CardType;
  /** YYYY-MM-DD, or "" when the card has no date. */
  expires: string;
  note: string;
  hasScan: boolean;
  scanName: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CardInput {
  employeeId: string;
  employeeName: string;
  cardType: CardType;
  expires: string;
  note: string;
}

export type CardState = "expired" | "soon" | "ok" | "none";

const DAY = 86_400_000;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Whole days from `today` to `expires` (both YYYY-MM-DD). Negative = past. */
export const daysLeft = (expires: string, today: string) => Math.round((Date.parse(expires) - Date.parse(today)) / DAY);

/** A card is good through its expiry date. */
export function cardState(expires: string, today: string): CardState {
  if (!isDay(expires)) return "none";
  const d = daysLeft(expires, today);
  return d < 0 ? "expired" : d <= WARN_DAYS ? "soon" : "ok";
}

/** "2026-12-13" → "Dec 13, 2026". */
export function dayLabel(day: string): string {
  if (!isDay(day)) return "";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The card each person holds now, per kind of card: the one that expires last.
 * An older card of the same kind no longer warns once a newer one is added.
 */
export function currentCards(cards: SafetyCard[]): SafetyCard[] {
  const best = new Map<string, SafetyCard>();
  for (const c of cards) {
    const k = `${(c.employeeId || c.employeeName).toLowerCase()}|${c.cardType}`;
    const was = best.get(k);
    if (!was || (c.expires || "0") > (was.expires || "0")) best.set(k, c);
  }
  return [...best.values()];
}

/** The warnings-inbox rows: a current card expiring within WARN_DAYS, or past it. */
export function cardFindings(cards: SafetyCard[], today: string) {
  return currentCards(cards)
    .map((c) => ({ c, st: cardState(c.expires, today) }))
    .filter(({ st }) => st === "expired" || st === "soon")
    .map(({ c, st }) => ({
      key: String(c.id),
      kind: st === "expired" ? "card-expired" : "card-expiring",
      subject: c.employeeName,
      severity: st === "expired" ? ("error" as const) : ("warning" as const),
      title:
        st === "expired"
          ? `${c.employeeName}'s ${cardTypeLabel(c.cardType)} card expired ${dayLabel(c.expires)}`
          : `${c.employeeName}'s ${cardTypeLabel(c.cardType)} card expires ${dayLabel(c.expires)}`,
      link: "/safety-cards",
    }));
}

/** People first by name, then soonest expiry. */
export function sortCards(cards: SafetyCard[]): SafetyCard[] {
  return [...cards].sort(
    (a, b) => a.employeeName.localeCompare(b.employeeName) || (a.expires || "9999").localeCompare(b.expires || "9999"),
  );
}

/** A card from the browser, cleaned. Returns the first problem as `error`. */
export function cleanCard(input: unknown): { card?: CardInput; error?: string } {
  if (!input || typeof input !== "object") return { error: "Send the card as an object." };
  const src = input as Record<string, unknown>;
  const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const employeeName = s(src.employeeName, 120);
  if (!employeeName) return { error: "Pick a person." };
  const cardType = s(src.cardType, 20) as CardType;
  if (!CARD_TYPES.some((c) => c.key === cardType)) return { error: "Pick the kind of card." };
  const expires = s(src.expires, 10);
  if (expires && !isDay(expires)) return { error: "The expiry date is not a date." };
  return { card: { employeeId: s(src.employeeId, 40), employeeName, cardType, expires, note: s(src.note, 500) } };
}
