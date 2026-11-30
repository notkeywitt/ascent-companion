"use client";

/**
 * THE PAGE TEMPLATES (pilot, 2026-11-29). Five strict layouts every page picks
 * one of, so header, width, spacing and states stop varying page by page:
 *
 *   HubTemplate          a workspace's landing page: KPI strip + link-card grid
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
import type { ReactNode } from "react";

import { BackLink } from "@/components/BackLink";
import {
  Banner,
  Card,
  CardSkeletonList,
  CountBadge,
  EmptyState,
  PageHeader,
  SectionHeading,
  SplitView,
} from "@/components/ui";

/* ------------------------------------------------------------------ shared */

const WIDTH = {
  form: "max-w-2xl",
  read: "max-w-4xl",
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
  href: string;
  title: string;
  /** One line, cut with an ellipsis. */
  desc: string;
  /** Optional mark; a monogram of the title draws when left off. */
  icon?: ReactNode;
  /** A live count of waiting items; 0 or undefined draws nothing. */
  badge?: number;
}

export interface HubSection {
  title: string;
  cards: HubCard[];
}

function HubLink({ card }: { card: HubCard }) {
  return (
    <Link
      href={card.href}
      className="flex h-full min-h-[84px] items-center gap-3 rounded-card border border-line bg-white p-4 transition hover:border-neutral-400 dark:bg-ink-raised"
    >
      <span
        aria-hidden
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-accent/15 text-sm font-bold text-accent dark:text-accent-soft"
      >
        {card.icon ?? card.title.slice(0, 1)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{card.title}</span>
        <span className="block truncate text-sm text-neutral-500">{card.desc}</span>
      </span>
      {card.badge ? <CountBadge n={card.badge} /> : null}
    </Link>
  );
}

/** A workspace's landing page. One column on a phone, two from `sm`, three from `lg`. */
export function HubTemplate({
  kpis = [],
  sections,
  ...header
}: HeaderProps & { kpis?: Kpi[]; sections: HubSection[] }) {
  return (
    <Shell width="read">
      <Header {...header} />
      <KpiStrip items={kpis} />
      {sections
        .filter((s) => s.cards.length > 0)
        .map((s) => (
          <section key={s.title} className="space-y-2">
            <SectionHeading>{s.title}</SectionHeading>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {s.cards.map((c) => (
                <li key={c.href}>
                  <HubLink card={c} />
                </li>
              ))}
            </ul>
          </section>
        ))}
    </Shell>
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
  children,
  ...header
}: HeaderProps & {
  back?: { href: string; label: string };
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
    <Shell width="read" bare={bare}>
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
