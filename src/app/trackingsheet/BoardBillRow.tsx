"use client";

import { Chip, MetaLine } from "@/components/ui";
import { JtLink } from "@/components/JtLink";
import { InvoiceDriftTag } from "@/components/InvoiceDriftTag";
import { remainingOf } from "./headroom";
import { money, money0 } from "./BillCodingCard";
import { billCodeAmounts } from "./boardMath";
import { BILL_STRIPE_COLOR, billInvoiceState } from "@/lib/billInvoiceState";
import { billPaidState, driveMainWindowToDoc } from "@/components/BillingSummary";
import type { BillRef } from "./boardTypes";
import type { BoardState } from "./useBoard";

  // One bill's card, shared by the main by-bill list and the Sunset pane — both
  // render exactly the same row, so the drag, drawer and detail-link behaviour
  // stays identical whichever list a bill sits in.
export function billRow(b: BillRef, s: BoardState) {
  const {
    beginDrag, belowXl, codeOf, driftMarks, embed, endDrag, handwritten, headroom, jobId,
    linesByDoc, openBillInPlace, openDocId, setOpenDocId, setOpenTimeId, staged,
  } = s;
    const lines = linesByDoc.get(b.id) ?? [];
    const { codes, movedHere } = billCodeAmounts(lines, codeOf, staged);
    const isOpen = openDocId === b.id;
    const stripe = billInvoiceState({ ...b, paid: billPaidState(b) === "paid" });
    // On a phone this page is read-only and the coding drawer is
    // hidden, so a tapped bill opens its full detail page instead of
    // the (invisible) drawer. `from=recode` + `ym` + the `#bill-…`
    // anchor let its back arrow return to this exact spot.
    const openBillDetail = () => openBillInPlace(b.id);
    // Ordinary state — what stage the bill is at, whether it's paid, whether
    // anyone has been through it — reads as one quiet line of text. It used to
    // be six or seven coloured pills per bill, and once "uninvoiced" (the
    // normal case, on most rows) shouted as loudly as "needs review", none of
    // them meant anything at scrolling speed. A chip is spent below only on the
    // exceptions.
    const meta: React.ReactNode[] = [];
    if (b.status === "draft") meta.push("draft");
    else meta.push(b.invoiced ? "invoiced" : "uninvoiced");
    if (billPaidState(b) === "paid") meta.push("paid");
    else if (billPaidState(b) === "partial") meta.push("part paid");
    if (b.reviewed)
      meta.push(
        <span key="reviewed" className="font-semibold text-sky-700 dark:text-sky-300">
          ✓ reviewed
        </span>,
      );
    else if (b.saved) meta.push("✓ saved");

    return (
      <li key={b.id} id={`bill-${b.id}`} className="scroll-mt-20">
        {/* A ROW of the month's one bill card, not a card of its own. Thirty
            bills used to draw thirty rectangles with a gap between each pair;
            they are divided by a hairline now, and the open row is marked by a
            tint rather than a ring, so the list reads as one list. */}
        <div
          draggable={lines.length > 0 && !b.invoiced}
          onDragStart={beginDrag(lines.map((l) => l.id))}
          onDragEnd={endDrag}
          className={`flex items-stretch transition ${isOpen ? "bg-accent/10" : ""} ${
            lines.length > 0 && !b.invoiced ? "cursor-grab active:cursor-grabbing" : ""
          }`}
        >
          {/* Invoicing lifecycle as an edge stripe, so a month can be
              triaged by colour down the left margin before a word is
              read: wide yellow = needs review, light blue = approved,
              blue = on an invoice but not paid, green = on an invoice
              and paid. See billInvoiceState. Budget headroom and coding
              progress stay on the row's text, not the stripe. */}
          <span
            aria-hidden
            className={`shrink-0 ${stripe === "needs-review" ? "w-1" : "w-0.5"} ${
              BILL_STRIPE_COLOR[stripe]
            }`}
          />
          {/* A div, not a button: the Note link sits inside it beside the
              vendor name, and a button cannot hold a button. */}
          <div
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                e.currentTarget.click();
              }
            }}
            onClick={() => {
              // Side-panel dual navigation — see the note on the
              // cost-code lane's chips above.
              // belowXl, not isMobile. The coding column is `xl:block`, so
              // between lg and xl (a small laptop, a split window, the Chrome
              // side panel) `setOpenDocId` used to select a bill and render its
              // card NOWHERE — the row tinted and nothing else happened. Sending
              // that band to /bill costs nothing now: the bill page shows the
              // SAME BillCodingCard this column would have.
              if (belowXl || !isOpen) driveMainWindowToDoc(jobId, b.id);
              if (belowXl) openBillDetail();
              else {
                setOpenTimeId(null);
                setOpenDocId(isOpen ? null : b.id);
              }
            }}
            aria-expanded={belowXl ? undefined : isOpen}
            className="min-w-0 flex-1 cursor-pointer px-3 py-2.5 text-left transition hover:bg-accent/5 dark:hover:bg-white/5"
          >
            {/* Vendor and amount own the first line; the status
                badges get their own wrapping line below. Inline,
                they sat inside the same `truncate` span as the
                vendor name, so on a phone a long vendor simply
                clipped them off — the "No file" and "invoiced"
                flags were invisible exactly where they matter
                most. */}
            <span className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="min-w-0 truncate text-sm font-semibold">{b.label}</span>
                {embed?.onBillNote && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      embed.onBillNote?.(
                        { docId: b.id, label: `${b.label} · ${money(b.cost)}` },
                        embed.noteDocs?.get(b.id),
                      );
                    }}
                    title={embed.noteDocs?.has(b.id) ? "Go to this bill's note" : "Add a note about this bill"}
                    className="shrink-0 rounded-chip px-1 text-xs font-semibold text-accent hover:underline"
                  >
                    {embed.noteDocs?.has(b.id) ? "Note" : "Add Note"}
                  </button>
                )}
              </span>
              <span className="shrink-0 text-base font-semibold tabular-nums">{money(b.cost)}</span>
            </span>

            {/* Ordinary state as quiet text; a chip only where something is
                actually wrong or waiting. */}
            <MetaLine
              className="mt-1"
              items={[
                b.needsReview && (
                  <Chip
                    key="flag"
                    tone="danger"
                    title="Flagged for a billing correction — open the bill to see the note"
                  >
                    ⚑ Needs review
                  </Chip>
                ),
                handwritten.has(b.id) && (
                  <Chip
                    key="hand"
                    tone="warning"
                    title="Handwritten invoice — check every amount against the scan"
                  >
                    ✍ Handwritten
                  </Chip>
                ),
                b.fileCount === 0 && (
                  <Chip
                    key="nofile"
                    tone="warning"
                    title="No file attached to this bill in JobTread"
                  >
                    No file
                  </Chip>
                ),
                movedHere > 0 && (
                  <Chip key="moved" tone="warning">
                    {movedHere} moved
                  </Chip>
                ),
                driftMarks.bills[b.id] && <InvoiceDriftTag key="drift" mark={driftMarks.bills[b.id]} />,
                ...meta,
              ]}
            />

            {/* What this bill is charging, and where. One line of quiet
                figures: each code used to be a filled box carrying its amount
                AND its remaining headroom, which on a four-code bill was four
                boxes of nine words — the headroom is what the rail beside this
                list and the headroom strip above it are FOR. Over-budget codes
                still turn red here, so the warning survives the diet. */}
            {codes.size > 0 && (
              <span className="mt-1 block line-clamp-2 text-[12px] tabular-nums text-neutral-500 dark:text-neutral-400">
                {[...codes.entries()]
                  .sort((x, y) => y[1] - x[1])
                  .map(([code, amt], i) => {
                    const h = headroom.get(code);
                    const over = !!h && remainingOf(h) < 0;
                    return (
                      <span key={code}>
                        {i > 0 && (
                          <span aria-hidden className="text-neutral-300 dark:text-neutral-600">
                            {"  ·  "}
                          </span>
                        )}
                        <span
                          className={over ? "font-semibold text-danger" : ""}
                          title={
                            h
                              ? `${h.name} — ${money(remainingOf(h))} remaining`
                              : "No budget line for this code"
                          }
                        >
                          {code || "uncoded"}
                          {h?.name ? (
                            <span className="font-normal normal-nums"> {h.name}</span>
                          ) : null}{" "}
                          {money0(amt)}
                        </span>
                      </span>
                    );
                  })}
              </span>
            )}
          </div>
          {/* Outside the button — a link nested in a button is
              invalid, and clicking it would also toggle the card.
              The dragstart guard stops the browser dragging the
              anchor itself, which would hijack the card's drag. */}
          <span
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="flex shrink-0 items-start"
          >
            <JtLink
              href={`https://app.jobtread.com/jobs/${jobId}/documents/${b.id}`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center px-3 text-xs font-semibold text-neutral-400 transition hover:text-accent dark:text-neutral-500"
            >
              JT ↗
            </JtLink>
          </span>
        </div>
      </li>
    );
}
