"use client";

import { SectionLabel } from "@/components/ui";
import { BillCodingCard } from "./BillCodingCard";
import { TimeCodingCard } from "./TimeCodingCard";
import { TimeRecodeCard } from "@/components/TimeEntryList";
import type { BoardState } from "./useBoard";

  // The coding drawer (the board's RIGHT column) — same reason as centerCol.
export function CodingCol({ s }: { s: BoardState }) {
  const {
    belowXl, canWrite, codingColRef, codingCtl, embed, jobId, load, markTimeApproved, openBill,
    openIndex, openTime, orderedBills, setOpenTimeId, setTimeSelected, stageTimeEdit,
    stageTimeSelection, stageTimeType, stepBill, stickyTop, timeCodeOptions, timeEdits, timeLeafOf,
    timeSelectedEntries, timeStaged, timeTypeOf, undoTimeStage, wide,
  } = s;
  return (
    <>
    {/* ─────────── RIGHT: coding drawer ─────────── */}
    {/* STICKY from xl, and the card is capped (BillCodingCard's `boxed`): the
        open bill stays in place while the list beside it scrolls with the page
        (owner, 2026-11-15; it scrolled with the page from 2026-09-28). `self-start`
        so the item is its own height, or a stretched item has nowhere to travel.
        `--appheader-h` is overridden on this column so `.max-h-below-header`
        inside the card measures from the pin, which also clears the Jobs Hub's
        job name. */}
    <section
      ref={codingColRef}
      className={`hidden min-w-0 xl:sticky xl:block xl:self-start ${wide ? "2xl:rounded-card 2xl:border 2xl:border-line-soft 2xl:bg-neutral-50 2xl:p-3 2xl:dark:bg-white/[0.03]" : ""}`}
      style={stickyTop ? ({ top: stickyTop, "--appheader-h": `${stickyTop - 8}px` } as React.CSSProperties) : undefined}
    >
      {/* One column, three subjects, in order of how specific the claim
          is: ONE entry being edited (a row clicked), then a SELECTION
          being recoded, then the bills. The office codes labor exactly where it
          codes a bill instead of learning a second layout — and the
          recode drawer is the same component Labor Review shows, so the
          two pages move a week of hours identically. */}
      {openTime && !belowXl ? (
        <div>
          {/* No section title: the card names the person and the entry,
              and a "Labor" caption over it only repeated the block
              the entry was clicked in. */}
          <TimeCodingCard
            entry={openTime}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            writes={canWrite}
            staged={timeEdits[openTime.id]}
            stagedLeafId={timeStaged.get(openTime.id)}
            onStage={(patch) => stageTimeEdit(openTime.id, patch)}
            onSaved={() => {
              // The write already landed in JobTread, so this is a
              // re-read, not a sync — and it must keep the staged bill
              // work, which has nothing to do with the entry just saved.
              setOpenTimeId(null);
              load({ preserveStaged: true });
            }}
            onClose={() => setOpenTimeId(null)}
          />
        </div>
      ) : timeSelectedEntries.length > 0 ? (
        <>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <SectionLabel>Recode time</SectionLabel>
            <button
              type="button"
              onClick={() => setTimeSelected(new Set())}
              className="shrink-0 text-[11px] font-semibold text-accent"
            >
              Clear selection
            </button>
          </div>
          <TimeRecodeCard
            entries={timeSelectedEntries}
            jobId={jobId}
            codeOptions={timeCodeOptions}
            leafOf={timeLeafOf}
            onPick={stageTimeSelection}
            typeOf={timeTypeOf}
            onPickRate={stageTimeType}
            isStaged={(t) => timeStaged.has(t.id)}
            onUndo={undoTimeStage}
            onApproved={markTimeApproved}
            writes={canWrite}
          />
        </>
      ) : (
        <div>
          {!embed && openBill && openIndex >= 0 && (
            <div className="mb-2 flex items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => stepBill(-1)}
                disabled={openIndex === 0}
                className="rounded-control px-2 py-1 font-semibold text-accent transition hover:bg-accent/10 disabled:opacity-40 dark:text-accent-soft"
              >
                ← Previous
              </button>
              <span className="tabular-nums text-neutral-500 dark:text-neutral-400">
                Bill {openIndex + 1} of {orderedBills.length}
              </span>
              <button
                type="button"
                onClick={() => stepBill(1)}
                disabled={openIndex >= orderedBills.length - 1}
                className="rounded-control px-2 py-1 font-semibold text-accent transition hover:bg-accent/10 disabled:opacity-40 dark:text-accent-soft"
              >
                Next →
              </button>
            </div>
          )}
          <BillCodingCard ctl={codingCtl} />
        </div>
      )}
    </section>
    </>
  );
}
