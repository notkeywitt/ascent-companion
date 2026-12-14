"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Banner,
  Card,
  EmptyState,
  MetaLine,
  PageHeader,
  SectionHeading,
  Skeleton,
} from "@/components/ui";
import { HomeLeadBoard } from "@/components/HomeLeadBoard";
import { Popover } from "@/components/Menu";
import { jtJobUrl, jtScheduleUrl, jtToDoUrl } from "@/lib/jtLinks";
import {
  dateRange,
  scheduleHeadline,
  shortDate,
  type JobsPageCard,
  type JobToDo,
} from "@/lib/jobBoard";

/**
 * The Jobs page — every job the office is carrying, as kanban rows: Active
 * jobs, then PreCon jobs, then the leads, then Complete jobs (folded, since the
 * row only grows). A job card answers three questions
 * without opening JobTread: whose job and where, what is on the schedule now,
 * and the three newest open to-dos. Every line links into JobTread. Nothing
 * here writes.
 *
 * The leads row is the home page's lead board (HomeLeadBoard), so the two
 * pages cannot disagree about a lead.
 */

interface Board {
  active: JobsPageCard[];
  precon: JobsPageCard[];
  complete: JobsPageCard[];
}

/** A small caption over a card's block. */
const BlockLabel = ({ children }: { children: React.ReactNode }) => (
  <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
    {children}
  </div>
);

/** The schedule entry that covers today, or the next one to start. */
function ScheduleNow({ c, jtLink }: { c: JobsPageCard; jtLink: boolean }) {
  const s = c.schedule;
  const lead = s ? (s.now[0] ?? s.next) : null;
  // The widest bar covering today is the Gantt phase the leaf sits under.
  const phase = s && s.now.length > 1 ? s.now[s.now.length - 1].name : null;
  return (
    <div className="border-t border-line-soft pt-2">
      <BlockLabel>Schedule</BlockLabel>
      {s && !jtLink ? (
        <p className="text-[13px] font-semibold leading-snug">{scheduleHeadline(s)}</p>
      ) : s ? (
        <a
          href={jtScheduleUrl(c.id)}
          target="_blank"
          rel="noreferrer"
          className="block text-[13px] font-semibold leading-snug hover:text-accent dark:hover:text-accent-soft"
        >
          {scheduleHeadline(s)}
        </a>
      ) : (
        <p className="text-[12px] italic text-neutral-500">No schedule in JobTread</p>
      )}
      {lead && <MetaLine items={[dateRange(lead), phase]} />}
    </div>
  );
}

/** A PreCon job's checklist: the phase it is in and steps done (the Jobs page's Precon tab). */
function PreconLine({ c }: { c: JobsPageCard }) {
  const p = c.precon;
  if (!p) return null;
  return (
    <div className="border-t border-line-soft pt-2">
      <BlockLabel>Precon</BlockLabel>
      <p className="text-[13px] font-semibold leading-snug">
        {p.phase} · {p.done}/{p.total}
      </p>
      {p.blocked > 0 && <p className="text-[12px] text-warn">{p.blocked} blocked</p>}
    </div>
  );
}

function ToDoLine({ t, jtLink }: { t: JobToDo; jtLink: boolean }) {
  return (
    <li>
      {jtLink ? (
        <a
          href={jtToDoUrl(t.id)}
          target="_blank"
          rel="noreferrer"
          className="line-clamp-2 text-[12px] font-medium leading-snug hover:text-accent dark:hover:text-accent-soft"
        >
          {t.name}
        </a>
      ) : (
        <p className="line-clamp-2 text-[12px] font-medium leading-snug">{t.name}</p>
      )}
      <MetaLine
        items={[t.due ? `due ${shortDate(t.due)}` : null, t.assignees.join(", ") || null]}
      />
    </li>
  );
}

/** `hub` lays the card out for the Jobs page (owner, 2026-11-06). `footer` is
 *  a row of its own across the foot of the card, centred — the Jobs page's tabs, clear of the job's text (owner,
 *  2026-11-02). */
export function JobCard({
  c,
  hub,
  footer,
  onCustomer,
  nameLink = true,
  jtLink = true,
}: {
  /** False: no link out to JobTread on the card — no "JT ↗", and the
   *  schedule line and to-dos are plain text. The Jobs page for a field user
   *  (owner, 2026-11-21: JobTread's job page shows its budget; 2026-11-30: no
   *  JobTread links for field anywhere on the page). */
  jtLink?: boolean;
  /** False: the name is plain text, not a link to the job's page (the Jobs
   *  page's card, which already is that page — owner, 2026-11-02). */
  nameLink?: boolean;
  c: JobsPageCard;
  /** The Jobs page's card (owner, 2026-11-06): a head row (A) of the job, the
   *  `total` and the `controls`; under it the details (B), the `rings` (C) and
   *  the `notes` (D). See `.jc` in globals.css. */
  hub?: {
    total?: React.ReactNode;
    controls?: React.ReactNode;
    /** Notices about the job's sheet, between the head and the body. */
    alerts?: React.ReactNode;
    rings?: React.ReactNode;
    notes?: React.ReactNode;
    /** Under the customer: the job's Drive folder, or the button that makes it. */
    folder?: React.ReactNode;
  };
  footer?: React.ReactNode;
  /** Makes the customer name a button (the Jobs page's customer pop-up). */
  onCustomer?: () => void;
}) {
  const [open, setOpen] = useState(false);

  const nameRow = (
    <div className="flex items-baseline gap-2">
      {/* The name opens the job's own pages (record, cost, specs …) through
          the job tab row (stage 4); the number and JobTread's ↗ sit right
          beside it (owner, 2026-11-02). */}
      {nameLink ? (
        <Link
          href={`/job-board/${encodeURIComponent(c.id)}`}
          className="min-w-0 truncate text-sm font-semibold tracking-tight hover:text-accent dark:hover:text-accent-soft"
        >
          {c.name}
        </Link>
      ) : (
        // On the Jobs page a phone's header already names the job, and so
        // does the job picker under the map: the card drops its copy there.
        <span className={`min-w-0 truncate text-sm font-semibold tracking-tight ${hub ? "max-pad:hidden" : ""}`}>
          {c.name}
        </span>
      )}
      {c.number && (
        <span className="shrink-0 text-[11px] tabular-nums text-neutral-500">#{c.number}</span>
      )}
      {jtLink && (
        <a
          href={jtJobUrl(c.id)}
          target="_blank"
          rel="noreferrer"
          aria-label={`${c.name} in JobTread`}
          className="shrink-0 text-[11px] font-semibold text-neutral-500 hover:text-accent dark:text-neutral-400"
        >
          JT ↗
        </a>
      )}
    </div>
  );
  const customer =
    onCustomer && c.customer ? (
      <button
        type="button"
        onClick={onCustomer}
        className="block max-w-full truncate text-left text-[12px] text-neutral-700 hover:text-accent dark:text-neutral-300 dark:hover:text-accent-soft"
      >
        {c.customer}
      </button>
    ) : (
      <div className="truncate text-[12px] text-neutral-700 dark:text-neutral-300">
        {c.customer || "No customer"}
      </div>
    );
  // Two lines: a rural San Juan County address wraps, and one line loses the road.
  const address = (
    <div className="line-clamp-2 text-[11px] text-neutral-500 dark:text-neutral-400">
      {c.address || "No address in JobTread"}
    </div>
  );
  const todos = (
    <div className="mt-auto border-t border-line-soft pt-2">
      <BlockLabel>To-dos</BlockLabel>
      {c.todos.length > 0 ? (
        <ul className="mt-0.5 space-y-1.5">
          {c.todos.map((t) => (
            <ToDoLine key={t.id} t={t} jtLink={jtLink} />
          ))}
        </ul>
      ) : (
        <p className="text-[12px] italic text-neutral-500">No open to-dos</p>
      )}
    </div>
  );
  // B: what the Jobs page's card folds away first.
  const details = (
    <>
      {address}
      <ScheduleNow c={c} jtLink={jtLink} />
      <PreconLine c={c} />
      {todos}
    </>
  );

  if (hub) {
    return (
      <Card className="flex h-full min-h-0 w-full shrink-0 flex-col gap-2 overflow-hidden">
        {/* The card answers to its own width, not the window's: see `.jc` in
            globals.css (owner, 2026-11-06). */}
        <div className="jc">
          <div className="jc-head">
            <div className="jc-name">
              {nameRow}
              {customer}
              {hub.folder}
              {/* With B folded away, the details drop down from here. */}
              <Popover
                open={open}
                onOpenChange={setOpen}
                align="start"
                label="Job details"
                className="flex max-h-72 w-64 flex-col gap-2"
                trigger={
                  <button
                    type="button"
                    className="jc-toggle mt-1 items-center gap-1 text-[12px] font-semibold text-neutral-600 hover:text-accent dark:text-neutral-300"
                  >
                    Job details <span aria-hidden className="text-[9px]">{open ? "▲" : "▼"}</span>
                  </button>
                }
              >
                {details}
              </Popover>
            </div>
            {hub.total && <div className="jc-total">{hub.total}</div>}
            {hub.controls && <div className="jc-controls">{hub.controls}</div>}
          </div>
          {hub.alerts}
          <div className="jc-body">
            <div className="jc-b no-scrollbar">{details}</div>
            {hub.rings && <div className="jc-c no-scrollbar">{hub.rings}</div>}
            {hub.notes && <div className="jc-d">{hub.notes}</div>}
          </div>
        </div>
        {footer && (
          <div className="flex shrink-0 justify-center border-t border-line-soft pt-3">{footer}</div>
        )}
      </Card>
    );
  }

  return (
    // `w-72` is the SCROLLER's card; from `pad` up the row is a grid and the
    // cell sets the width (`pad:w-auto` is emitted after the bare width).
    <Card className="flex h-full w-72 shrink-0 flex-col gap-2 pad:w-auto">
      <div className="min-w-0">
        {nameRow}
        {customer}
        {address}
      </div>
      <ScheduleNow c={c} jtLink={jtLink} />
      <PreconLine c={c} />
      {todos}
      {footer && (
        <div className="flex shrink-0 justify-center border-t border-line-soft pt-3">{footer}</div>
      )}
    </Card>
  );
}

/** One titled row of job cards. */
function JobRow({
  title,
  cards,
  empty,
  foldable = false,
}: {
  title: string;
  cards: JobsPageCard[];
  empty: string;
  /** Starts folded; the heading shows and hides the row. */
  foldable?: boolean;
}) {
  const [open, setOpen] = useState(!foldable);
  return (
    <section className="mb-6 space-y-2">
      <SectionHeading
        trailing={<span className="text-[11px] tabular-nums text-neutral-500">{cards.length}</span>}
        onToggle={foldable ? () => setOpen((o) => !o) : undefined}
        open={open}
      >
        {title}
      </SectionHeading>
      {!open ? null : cards.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        // Phone: a sideways row that bleeds to the screen edges, so the next
        // card is visibly cut off. From `pad` up: a grid, the same steps as the
        // home page's boards.
        <div className="-mx-4 flex items-stretch gap-3 overflow-x-auto px-4 pb-1 pad:mx-0 pad:grid pad:grid-cols-2 pad:overflow-x-visible pad:px-0 lg:grid-cols-3 xl:grid-cols-4">
          {cards.map((c) => (
            <JobCard key={c.id} c={c} />
          ))}
        </div>
      )}
    </section>
  );
}

export function JobBoardPage() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/job-board")
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        if (j.error) setError(j.error);
        else setBoard({ active: j.active ?? [], precon: j.precon ?? [], complete: j.complete ?? [] });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load the jobs.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="w-full max-w-2xl px-4 pb-10 pt-5 pad:max-w-none pad:px-7">
      <PageHeader
        title="Job Board"
        description="Active jobs, PreCon jobs, leads and complete jobs — the schedule now and the newest to-dos."
      />

      {error && (
        <Banner tone="error" className="mb-6">
          {error}
        </Banner>
      )}

      {!board && !error && (
        <div className="mb-6 space-y-3">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-56 w-full rounded-card" />
        </div>
      )}

      {board && (
        <>
          <JobRow
            title="Active jobs"
            cards={board.active}
            empty="No job has Phase set to Active."
          />
          <JobRow
            title="PreCon jobs"
            cards={board.precon}
            empty="No job has Phase set to PreCon."
          />
        </>
      )}

      {/* Self-gating on the `leads` view; folds and orders per device, kept
          apart from the home page's copy by `storeAs`. */}
      <HomeLeadBoard storeAs="jobs" />

      {board && (
        <JobRow
          title="Complete"
          cards={board.complete}
          empty="No job has Phase set to Complete."
          foldable
        />
      )}
    </main>
  );
}
