"use client";

/**
 * THE PAGE TEMPLATES (pilot, 2026-11-29). Five strict layouts every page picks
 * one of, so header, width, spacing and states stop varying page by page:
 *
 *   HubTemplate          a workspace's landing page: Menu card top left, then
 *                        cards each person arranges (the Office Dashboard)
 *   QueuePageTemplate    a list to triage: back link, toolbar, list, states
 *   ListDetailTemplate   the main page type: a list on the left, the open record
 *                        beside it (a full screen with a Back link on a phone)
 *   FormPageTemplate     field capture: one card, big targets, "Recent" below
 *   SummaryPageTemplate  review/report: selector bar, KPI row, content
 *
 * Built only on ui.tsx primitives. Widths follow THEME.md's three: form
 * max-w-2xl, read max-w-4xl, wide 110rem; list-and-detail grows to max-w-6xl
 * from `lg` (the two columns). Every shell starts at px-4 pad:px-7.
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useAccess } from "@/components/AccessProvider";
import { BackLink } from "@/components/BackLink";
import { ReorderArrows } from "@/components/ReorderArrows";
import { Sheet } from "@/components/Sheet";
import { toast } from "@/components/Toast";
import {
  Banner,
  Card,
  CardSkeletonList,
  EmptyState,
  IconButton,
  ListCard,
  ListRow,
  PageHeader,
  SectionHeading,
  Segmented,
  SplitView,
  Toggle,
} from "@/components/ui";
import { moveInColumn, moveToColumn, normalizeHubLayout, type HubLayout } from "@/lib/hubLayout";
import { BILLS_TABS, EXTRA_LINKS, JOB_PAGES, WORKSPACES } from "@/lib/workspaces";

/** Every page a hub menu can link to, with its name, line and gate. */
const MENU_TABS = [...WORKSPACES.flatMap((w) => w.tabs), ...JOB_PAGES, ...BILLS_TABS, ...EXTRA_LINKS];

/* ------------------------------------------------------------------ shared */

const WIDTH = {
  form: "max-w-2xl",
  read: "max-w-4xl",
  // A queue of cards that lays them in two columns from `xl` (Invoice Status).
  readWide: "max-w-4xl xl:max-w-7xl",
  // The list-and-detail pair needs room for both columns from `lg` (SplitView).
  split: "max-w-4xl lg:max-w-6xl",
  wide: "max-w-[110rem]",
} as const;
type Width = keyof typeof WIDTH;

/** The page frame. `bare` drops it for a page embedded under another page's tab. */
function Shell({ width, bare, children }: { width: Width; bare?: boolean; children: ReactNode }) {
  if (bare) return <div className="w-full space-y-5">{children}</div>;
  return <main className={`w-full ${WIDTH[width]} space-y-5 px-4 pb-24 pt-6 pad:px-7`}>{children}</main>;
}

interface HeaderProps {
  title: ReactNode;
  /** One line, cut with an ellipsis. Leave it off unless the page needs it. */
  subtitle?: ReactNode;
  /** The page's primary action (a Button or a link). */
  action?: ReactNode;
}

function Header({ title, subtitle, action, back }: HeaderProps & { back?: { href: string; label: string } }) {
  return (
    <div>
      {back && <BackLink href={back.href} label={back.label} />}
      <PageHeader
        className="!mb-0"
        title={title}
        description={subtitle ? <span className="block truncate">{subtitle}</span> : undefined}
        actions={action}
      />
    </div>
  );
}

/** Loading, error and empty, drawn the same way on every template. */
function States({
  loading,
  error,
  empty,
  children,
}: {
  loading?: boolean;
  error?: ReactNode;
  empty?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      {error && <Banner tone="error">{error}</Banner>}
      {loading ? (
        <CardSkeletonList rows={4} />
      ) : (
        <>
          {empty && <EmptyState>{empty}</EmptyState>}
          {children}
        </>
      )}
    </>
  );
}

export interface Kpi {
  label: string;
  value: ReactNode;
  tone?: "ok" | "warn" | "danger";
  href?: string;
}

const TONE = { ok: "text-ok", warn: "text-warn", danger: "text-danger" } as const;

/** A compact row of live counts. Two across on a phone, four from `sm`. */
export function KpiStrip({ items }: { items: Kpi[] }) {
  if (items.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map((k) => {
        const body = (
          <>
            <div className="truncate text-xs font-semibold uppercase tracking-wide text-neutral-500">{k.label}</div>
            <div className={`mt-0.5 text-xl font-semibold tabular-nums ${k.tone ? TONE[k.tone] : ""}`}>{k.value}</div>
          </>
        );
        return k.href ? (
          <Link
            key={k.label}
            href={k.href}
            className="block min-h-11 rounded-card border border-line bg-white p-3 transition hover:border-neutral-400 dark:bg-ink-raised"
          >
            {body}
          </Link>
        ) : (
          <Card key={k.label}>{body}</Card>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- the hub */

export interface HubCard {
  /** Short, lowercase; it is what a saved arrangement names. */
  id: string;
  title: ReactNode;
  /** The name in the Arrange list, when `title` is not plain text. */
  label?: string;
  /** The column it sits in until the person moves it, from 0. */
  col: number;
  /** Shown only to someone who holds this view. */
  view?: string;
  /** Beside the heading (a JobTread link, a count). */
  trailing?: ReactNode;
  /** The card draws its own frame and heading. */
  bare?: boolean;
  /** On a phone, shown at the very top, above the Menu, wherever it is arranged. */
  phoneFirst?: boolean;
  children: ReactNode;
}

const XL_COLS: Record<number, string> = { 3: "xl:grid-cols-3", 4: "xl:grid-cols-4" };

/**
 * A workspace's landing page, the Office Dashboard's shape (owner, 2026-11-29):
 * a Menu card at the top left with links to the hub's pages, then cards of the
 * hub's information that each person arranges for themselves (Arrange cards:
 * show or hide, column, order; saved per account by POST /api/home/hub-layout).
 *
 * `menu` is the hub's links, written as routes in the page so the Page Map's
 * scan sees them: the menu and the Page Map always match. A link shows only
 * to someone who holds its page. `saved` is the person's arrangement, read on
 * the server by `readHubLayout`.
 *
 * Phones stack the menu, then the cards column by column; each card folds.
 */
export function HubTemplate({
  hub,
  menu,
  cards,
  saved,
  columns = 4,
  ...header
}: HeaderProps & { hub: string; menu: string[]; cards: HubCard[]; saved?: unknown; columns?: number }) {
  const { can } = useAccess();
  const [layout, setLayout] = useState(() =>
    normalizeHubLayout(
      saved,
      Array.from({ length: columns }, (_, i) => cards.filter((c) => c.col === i).map((c) => c.id)),
    ),
  );
  const [arranging, setArranging] = useState(false);
  const byId = new Map(cards.filter((c) => !c.view || can(c.view)).map((c) => [c.id, c]));
  const links = menu
    .map((h) => MENU_TABS.find((t) => t.href === h))
    .filter((t) => t !== undefined)
    .filter((t) => can(t.view));

  async function save(next: HubLayout) {
    const prev = layout;
    setLayout(next);
    const r = await fetch("/api/home/hub-layout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hub, layout: next }),
    }).catch(() => null);
    if (!r?.ok) {
      setLayout(prev);
      toast("Could not save the layout", { tone: "error" });
    }
  }

  return (
    <main className="w-full max-w-[1600px] space-y-5 px-4 pb-24 pt-6 pad:px-7">
      <Header
        {...header}
        action={
          <span className="flex items-center gap-2">
            {header.action}
            <IconButton label="Arrange cards" onClick={() => setArranging(true)} className="border border-line">
              <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
                <circle cx="16" cy="7" r="2" />
                <circle cx="10" cy="17" r="2" />
              </svg>
            </IconButton>
          </span>
        }
      />
      <div className={`flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8 ${XL_COLS[columns] ?? ""}`}>
        {layout.cols.map((col, i) => (
          <div key={i} className="contents min-w-0 lg:block lg:space-y-6">
            {i === 0 && links.length > 0 && (
              <section className="min-w-0">
                <SectionHeading>Menu</SectionHeading>
                <ListCard>
                  {links.map((t) => (
                    <ListRow key={t.href} href={t.href} label={t.label} desc={t.desc} />
                  ))}
                </ListCard>
              </section>
            )}
            {col
              .filter((id) => byId.has(id) && !layout.hidden.includes(id))
              .map((id) => (
                <HubCardSection key={id} card={byId.get(id)!} />
              ))}
          </div>
        ))}
      </div>
      <Sheet open={arranging} onClose={() => setArranging(false)} title="Arrange cards">
        <p className="mb-3 text-[12px] text-neutral-500">
          Saved for your account. The Menu stays at the top left. A phone shows the cards one under another, column by
          column.
        </p>
        <ul className="divide-y divide-line-soft">
          {layout.cols.flatMap((col, ci) =>
            col
              .filter((id) => byId.has(id))
              .map((id, i, shown) => {
                const c = byId.get(id)!;
                return (
                  <li key={id} className="flex flex-wrap items-center gap-2 py-2">
                    <Toggle
                      checked={!layout.hidden.includes(id)}
                      onChange={(on) =>
                        void save({
                          ...layout,
                          hidden: on ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id],
                        })
                      }
                      label={c.label ?? c.title}
                      className="min-w-0 flex-1"
                    />
                    {columns > 1 && (
                      <Segmented
                        label="Column"
                        value={String(ci)}
                        onChange={(v) => void save(moveToColumn(layout, id, Number(v)))}
                        options={layout.cols.map((_, n) => ({ value: String(n), label: String(n + 1) }))}
                      />
                    )}
                    <ReorderArrows
                      first={i === 0}
                      last={i === shown.length - 1}
                      onUp={() => void save(moveInColumn(layout, id, -1))}
                      onDown={() => void save(moveInColumn(layout, id, 1))}
                    />
                  </li>
                );
              }),
          )}
        </ul>
      </Sheet>
    </main>
  );
}

/** One hub card: a heading that folds the card on a phone, then its body. */
function HubCardSection({ card }: { card: HubCard }) {
  const [open, setOpen] = useState(true);
  // A phone lays every card out in one list, so `order` can lift a card to the top.
  const cls = `min-w-0 ${card.phoneFirst ? "order-first lg:order-none" : ""}`;
  if (card.bare) return <section className={cls}>{card.children}</section>;
  return (
    <section className={cls}>
      <div className="lg:hidden">
        <SectionHeading trailing={card.trailing} open={open} onToggle={() => setOpen((o) => !o)}>
          {card.title}
        </SectionHeading>
      </div>
      <div className="hidden lg:block">
        <SectionHeading trailing={card.trailing}>{card.title}</SectionHeading>
      </div>
      <div className={open ? "" : "hidden lg:block"}>{card.children}</div>
    </section>
  );
}

/* -------------------------------------------------------------- the queue */

/** A list to triage. `bare` when embedded under another page's tab. */
export function QueuePageTemplate({
  back,
  toolbar,
  loading,
  error,
  empty,
  bare,
  wide,
  tabs,
  children,
  ...header
}: HeaderProps & {
  back?: { href: string; label: string };
  /** Sibling-page tabs, above the title. */
  tabs?: ReactNode;
  /** Widen to `max-w-7xl` from `xl` so a card grid and the docked bar use the screen. */
  wide?: boolean;
  /** Filters and search, above the list. */
  toolbar?: ReactNode;
  loading?: boolean;
  error?: ReactNode;
  /** Given, an empty-state box draws above the list. */
  empty?: ReactNode;
  bare?: boolean;
  children?: ReactNode;
}) {
  return (
    <Shell width={wide ? "readWide" : "read"} bare={bare}>
      {!bare && tabs}
      <Header {...header} back={bare ? undefined : back} />
      {toolbar && <div className="space-y-3">{toolbar}</div>}
      <States loading={loading} error={error} empty={empty}>
        {children}
      </States>
    </Shell>
  );
}

/* ------------------------------------------------------- list and detail */

/**
 * A list of records with the open one beside it. Built on `SplitView`: from
 * `lg` both show; on a phone an open record takes the screen. The toolbar sits
 * in the list column, so it goes with the list when a record is open.
 * The page owns the selection: pass `detail` while a record is open, null
 * otherwise, and clear it in `onClose`. Mark the open row `<ListRow selected>`.
 */
export function ListDetailTemplate({
  back,
  tabs,
  toolbar,
  notices,
  loading,
  error,
  empty,
  detail,
  onClose,
  detailEmpty,
  detailEmptyBare,
  backLabel,
  cols,
  children,
  ...header
}: HeaderProps & {
  back?: { href: string; label: string };
  /** Sibling-page tabs, above the title. */
  tabs?: ReactNode;
  /** Search and filters, at the top of the list column. */
  toolbar?: ReactNode;
  /** Banners and one-off cards across the top of the page. */
  notices?: ReactNode;
  loading?: boolean;
  error?: ReactNode;
  /** Given, an empty-state box draws above the list. */
  empty?: ReactNode;
  detail: ReactNode | null;
  onClose: () => void;
  /** What the panel shows on a wide screen while no record is open. */
  detailEmpty?: ReactNode;
  /** Draw `detailEmpty` with no dashed box (a map). */
  detailEmptyBare?: boolean;
  backLabel?: string;
  /** A literal Tailwind class for the two column widths from `lg` up. */
  cols?: string;
  children?: ReactNode;
}) {
  return (
    <Shell width="split">
      {tabs}
      <Header {...header} back={back} />
      {notices}
      <SplitView
        onClose={onClose}
        backLabel={backLabel}
        cols={cols}
        empty={detailEmpty}
        bareEmpty={detailEmptyBare}
        detail={detail}
        list={
          <div className="space-y-3">
            {toolbar}
            <States loading={loading} error={error} empty={empty}>
              {children}
            </States>
          </div>
        }
      />
    </Shell>
  );
}

/* --------------------------------------------------------------- the form */

/** Field capture: one focused card, then the last few entries below it. */
export function FormPageTemplate({
  back,
  recent,
  recentTitle = "Recent",
  children,
  ...header
}: HeaderProps & {
  back?: { href: string; label: string };
  recent?: ReactNode;
  recentTitle?: string;
  children: ReactNode;
}) {
  return (
    <Shell width="form">
      <Header {...header} back={back} />
      <Card className="space-y-4 !p-4">{children}</Card>
      {recent && (
        <section className="space-y-2">
          <SectionHeading>{recentTitle}</SectionHeading>
          {recent}
        </section>
      )}
    </Shell>
  );
}

/* ------------------------------------------------------------ the summary */

/** Review or report: a period/job selector bar, a KPI row, then the content. */
export function SummaryPageTemplate({
  back,
  selector,
  kpis = [],
  loading,
  error,
  wide,
  children,
  ...header
}: HeaderProps & {
  back?: { href: string; label: string };
  /** The month or job pickers. */
  selector?: ReactNode;
  kpis?: Kpi[];
  loading?: boolean;
  error?: ReactNode;
  /** A report that needs the full 110rem (Job Cost). */
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <Shell width={wide ? "wide" : "read"}>
      <Header {...header} back={back} />
      {selector && <div className="flex flex-wrap items-center gap-2">{selector}</div>}
      <States loading={loading} error={error}>
        <KpiStrip items={kpis} />
        {children}
      </States>
    </Shell>
  );
}
