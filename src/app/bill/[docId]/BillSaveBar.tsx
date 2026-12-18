"use client";

import type { Dispatch, SetStateAction } from "react";
import { Button } from "@/components/ui";
import type { Header } from "./billPayload";

/**
 * The bill's sticky bottom bar: the Actions drawer, the unsaved-changes count,
 * Discard and Save. Lifted out of BillView unchanged; Save and Discard are
 * still BillView's own handlers.
 */
export function BillSaveBar({
  embedded,
  inset,
  header,
  drawerOpen,
  setDrawerOpen,
  setActionsSlot,
  changeCount,
  saving,
  saveCoding,
  onDiscard,
}: {
  embedded: boolean;
  inset: boolean;
  header: Header | null;
  drawerOpen: boolean;
  setDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setActionsSlot: Dispatch<SetStateAction<HTMLElement | null>>;
  changeCount: number;
  saving: boolean;
  saveCoding: () => Promise<void>;
  onDiscard: () => void;
}) {
  return (
    <>
      {/* Sticky bottom drawer — always shown once the bill loads, so Save can re-push the
          bill to JobTread even with nothing edited here (JT's stored costs can drift on
          their own). Save re-sends the WHOLE bill (every line + the tax). The page's
          bottom padding keeps content clear of it. */}
      {header && (
        // Docked ABOVE the tab bar via --tabbar-h (globals.css) — both are
        // `fixed` to the bottom edge, so without the offset the tab bar would
        // sit on top of Save. The variable already carries the safe-area inset,
        // which is why this bar no longer adds its own.
        <div
          style={
            embedded
              ? { bottom: "var(--tabbar-h, 0px)", paddingBottom: "var(--bar-pad, 0px)" }
              : { bottom: "var(--tabbar-h, 0px)", left: "var(--rail-w, 0px)" }
          }
          className={`${embedded ? `sticky mt-4 ${inset ? "-mx-3" : ""}` : "fixed inset-x-0"} z-30 print:hidden ${
            // Open, it reads as a sheet over the bill: a full edge, a shadow,
            // and a see-through ground blurring what is behind it. Closed, it
            // is the quiet strip it always was.
            drawerOpen
              ? "rounded-t-card border border-b-0 border-line-strong bg-page/70 shadow-lg backdrop-blur-xl dark:bg-ink/70"
              : "border-t border-line-strong bg-page shadow-[0_-4px_12px_rgba(0,0,0,0.06)] dark:border-white/10 dark:bg-ink"
          }`}
        >
          <div className={embedded ? "px-3" : "max-w-2xl px-4 pad:max-w-3xl pad:px-7 lg:max-w-6xl 2xl:max-w-7xl"}>
            {/* `hidden` rather than a conditional render: TrackingSheetSyncFor
                owns its own sync state, and unmounting it on collapse would
                throw away the result of a sync the office kicked off and
                scrolled away from. Open, the list sits ABOVE the bar's one row,
                so Save never moves under the thumb. */}
            <div
              id="bill-actions"
              hidden={!drawerOpen}
              className="max-h-[70dvh] overflow-y-auto border-b border-line py-3 dark:border-white/10"
            >
              {/* The bill's actions — the coding card renders them here
                  (`actionsSlot`), the same list the Tracking Sheets column
                  shows in its Actions footer, plus this page's tracking-sheet
                  push (`extraActions`). */}
              <div ref={setActionsSlot} />
            </div>

            {/* ONE row, always: the actions toggle, where the bill stands, and
                Save. It used to be two (a handle over a status-and-buttons
                row), and on a phone the status wrapped onto a second line
                between them. Discard shows only when there is something to
                discard, and Save stays a quiet outline until there are
                changes — it still works with none, to re-send the bill (JT's
                stored costs can drift on their own). */}
            <div className="flex min-h-14 items-center gap-2 py-1.5">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                aria-controls="bill-actions"
                className="-ml-2 shrink-0"
              >
                <span
                  aria-hidden
                  className={`inline-block text-[9px] transition-transform ${drawerOpen ? "rotate-180" : ""}`}
                >
                  ▲
                </span>
                {drawerOpen ? "Hide actions" : "Actions"}
              </Button>
              {/* Unsaved work is stated in amber — the same "something is
                  pending" colour the rest of the app uses — so the bar reads
                  differently at a glance depending on whether it matters. */}
              <span className="min-w-0 flex-1 truncate whitespace-nowrap text-right text-xs">
                {changeCount === 0 ? (
                  <span className="text-neutral-500 dark:text-neutral-400">No unsaved changes</span>
                ) : (
                  <span className="font-semibold text-warn">
                    {changeCount} unsaved
                  </span>
                )}
              </span>
              {changeCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={onDiscard}
                  disabled={saving}
                >
                  Discard
                </Button>
              )}
              <Button
                variant={changeCount === 0 ? "secondary" : "primary"}
                size={changeCount === 0 ? "sm" : "lg"}
                className={changeCount === 0 ? "shrink-0" : "min-w-28 flex-1 pad:flex-none"}
                onClick={saveCoding}
                disabled={saving}
              >
                {saving ? "Saving…" : changeCount === 0 ? "Save" : `Save (${changeCount})`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
