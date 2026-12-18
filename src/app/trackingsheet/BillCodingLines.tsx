"use client";

import { CostCodeSelect } from "@/components/CostCodeSelect";
import { Banner, Button, Checkbox, IconButton, Spinner } from "@/components/ui";
import type { LineEdit } from "@/lib/billLineMath";
import { descriptionForCode, round2 } from "@/lib/billLineMath";
import { evenSplit, lineCents, otherQty, roundQty } from "@/lib/splitLine";
import { isTaxRecoverable, SALES_TAX_LINE_NAME } from "@/lib/salesTax";
import { money } from "@/lib/money";
import { DraftLineFields, quietLine, quietSm } from "./DraftLineFields";
import type { CodingBill, CodingCardCtl } from "./billCodingTypes";
import type { BillCodingTools } from "./useBillCodingTools";

/**
 * The coding card's line list and what follows it: each line with its code,
 * split pairs, staged adds, sales tax and Add line. Moved out of
 * BillCodingCard.tsx as-is.
 */
export function BillCodingLines({
  ctl,
  bill,
  tools,
}: {
  ctl: CodingCardCtl;
  bill: CodingBill;
  tools: BillCodingTools;
}) {
  const {
    lines,
    math,
    c,
    writes,
    manage: holdsManage,
    codeOptions,
    leafOf,
    codeOf,
    stageLine,
    staged,
    edits,
    setLineEdit,
    taxEdit,
    storedTax,
    taxView,
    setTax,
    stageVoid,
    lineOps,
    isCombinable,
    combineSelected,
    toggleCombineSel,
    combinePending,
    deletingLineId,
    deleteLineById,
    deleteLineMsg,
    addingLine,
    setAddingLine,
    newLine,
    setNewLine,
    addLine,
    addLineSaving,
    addLineMsg,
    setAddLineMsg,
  } = ctl;
  const {
    manage,
    combineOpen,
    savedSplits,
    partnerOf,
    partnerPatch,
    splitLine,
    unsplitLine,
    partnerQtyText,
    setPartnerQtyText,
    splitAdds,
    shownSubtotal,
  } = tools;
  return (
    <>
              <ul className="divide-y divide-line-strong/70 border-y border-line-strong/70">
                {savedSplits.flat().map((i, n) => {
                  const l = lines[i];
                  // A saved split: where this line sits in its joined group.
                  const group = savedSplits.find((g) => g.includes(i)) ?? [i];
                  const joined = group.length > 1;
                  const joinFirst = group[0] === i;
                  const joinLast = group[group.length - 1] === i;
                  const current = leafOf(l);
                  const moved = staged.has(l.id);
                  const code = codeOf(l);
                  const t = math.targets[i];
                  const extended = t ? round2(t.qty * t.preTaxUnit) : math.deTax(l.cost);
                  const setEdit = (patch: LineEdit) => setLineEdit(l.id, patch);
                  // Staged merge, seen from this line: it is either the survivor or
                  // one of the lines folded into it.
                  const mergeKeeps = combinePending?.keepId === l.id;
                  const mergeInto = Boolean(combinePending?.deleteIds.includes(l.id));
                  // A staged merge carries the SUMMED cost and the code of the lines
                  // as they were when it was staged. Editing one of them afterwards
                  // would make that sum wrong by the time Save applies it, so the
                  // lines it touches are locked until the merge is saved or undone.
                  const mergeLocked = mergeKeeps || mergeInto;
                  // Staged structural edits (one save rule): the row stays,
                  // marked, until Save writes it.
                  const gone = Boolean(lineOps?.deleted.has(l.id));
                  const bought = Boolean(lineOps?.bought.has(l.id));
                  // The second half of a split, staged under this line.
                  const partner = partnerOf(l.id);
                  const pairQty = partner?.splitQty ?? 0;
                  const usesFields = math.isDraft && Boolean(t);
                  // Split: one line into two joined lines, half the quantity
                  // each. STAGED, so Save writes the edit and the add.
                  const splitBtn = math.isDraft && manage && lineOps && t && !partner && !mergeLocked && !gone && !bought && extended > 0.01 && evenSplit(t.qty) && (
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => splitLine(l, t.qty, t.preTaxUnit)}
                            title="Split this line into two lines, half each, to put part of it on another cost code"
                            className="shrink-0"
                          >
                            Split
                          </Button>
                        );
                  // Delete: removes this line from the bill entirely. Draft-only
                  // and writes-gated, like Buyback, Combine and Add line.
                  const deleteBtn = math.isDraft && manage && !mergeLocked && !partner && (gone ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() =>
                                deleteLineById(l.id, edits[l.id]?.name ?? l.name ?? "Line item")
                              }
                              disabled={deletingLineId === l.id}
                              title="Keep this line"
                              className="shrink-0 no-underline"
                            >
                              Undo
                            </Button>
                          ) : (
                            <IconButton
                              tone="danger"
                              onClick={() =>
                                deleteLineById(l.id, edits[l.id]?.name ?? l.name ?? "Line item")
                              }
                              disabled={deletingLineId === l.id}
                              label="Delete line"
                              title={stageVoid ? "Delete this line when you save" : "Delete this line"}
                              className="-mr-2"
                            >
                              {deletingLineId === l.id ? (
                                <Spinner />
                              ) : (
                              <svg
                                viewBox="0 0 24 24"
                                fill="currentColor"
                                aria-hidden="true"
                                className="h-4 w-4"
                              >
                                <path
                                  fillRule="evenodd"
                                  clipRule="evenodd"
                                  d="M16.5 4.478v.227a48.816 48.816 0 0 1 3.878.512.75.75 0 1 1-.256 1.478l-.209-.035-1.005 13.07a3 3 0 0 1-2.991 2.77H8.084a3 3 0 0 1-2.991-2.77L4.087 6.66l-.209.035a.75.75 0 0 1-.256-1.478A48.567 48.567 0 0 1 7.5 4.705v-.227c0-1.564 1.213-2.9 2.816-2.951a52.662 52.662 0 0 1 3.369 0c1.603.051 2.815 1.387 2.815 2.951Zm-6.136-1.452a51.196 51.196 0 0 1 3.273 0C14.39 3.05 15 3.684 15 4.478v.113a49.488 49.488 0 0 0-6 0v-.113c0-.794.609-1.428 1.364-1.452Zm-.355 5.945a.75.75 0 1 0-1.5.058l.347 9a.75.75 0 1 0 1.499-.058l-.346-9Zm5.48.058a.75.75 0 1 0-1.498-.058l-.347 9a.75.75 0 0 0 1.5.058l.345-9Z"
                                />
                              </svg>
                              )}
                            </IconButton>
                          )
                        );
                  return (
                    <li
                      key={l.id}
                      className={`relative py-3 ${partner || joined ? "pl-3.5" : ""} ${
                        joined && !joinFirst ? "!border-t-0" : ""
                      } ${
                        mergeInto || gone || bought ? "opacity-50" : ""
                      } ${gone ? "line-through" : ""}`}
                    >
                      {/* The bracket that joins a split pair down the left edge. */}
                      {partner && (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute bottom-4 left-0 top-5 w-2 rounded-l-control border-y-2 border-l-2 border-accent"
                        />
                      )}
                      {/* The same bracket across a saved split's lines. */}
                      {joined && (
                        <span
                          aria-hidden
                          className={`pointer-events-none absolute left-0 w-2 border-l-2 border-accent ${
                            joinFirst ? "top-5 rounded-tl-control border-t-2" : "top-0"
                          } ${joinLast ? "bottom-4 rounded-bl-control border-b-2" : "bottom-0"}`}
                        />
                      )}
                      {joined && !joinFirst && (
                        <div className="mb-2 flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                          <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                          {joinLast && (
                            <span className="shrink-0 tabular-nums">
                              Split · together {money(group.reduce((s, j) => s + lines[j].cost, 0))}
                            </span>
                          )}
                          <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                        </div>
                      )}
                      {(gone || bought) && (
                        <span className="absolute right-0 top-0 text-[10px] font-semibold leading-none text-warn no-underline">
                          {gone ? "Deleted when you save" : "→ Shop when you save"}
                        </span>
                      )}
                      {/* Description. JobTread locks it (with qty/amount) once a
                    bill leaves draft, so those inputs only appear on
                    drafts; re-coding still works in any status. */}
                      <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                        {combineOpen && !bill.invoiced && writes && isCombinable(l) && (
                          <Checkbox
                            checked={combineSelected.includes(l.id)}
                            onChange={() => toggleCombineSel(l.id)}
                            aria-label="Select line to combine"
                            title="Combine with other lines that share this code"
                            className=""
                          />
                        )}
                        {math.isDraft && t ? (
                          <DraftLineFields
                            name={edits[l.id]?.name ?? l.name ?? ""}
                            onName={(v) => setEdit({ name: v })}
                            qty={edits[l.id]?.quantity ?? String(l.quantity ?? 0)}
                            onQty={(v) => {
                              setEdit({ quantity: v });
                              // A split pair: the other line takes the rest.
                              const rest = partner ? otherQty(pairQty, v) : null;
                              if (partner && rest !== null)
                                lineOps?.updateAdd(
                                  partner.key,
                                  partnerPatch(pairQty, partner.preTaxUnit, roundQty(pairQty - rest)),
                                );
                            }}
                            onQtyBlur={() => {
                              // Left on a quantity the pair cannot take: put back the last good one.
                              if (partner && otherQty(pairQty, edits[l.id]?.quantity ?? "") === null)
                                setEdit({ quantity: String(roundQty(pairQty - partner.quantity)) });
                            }}
                            unit={edits[l.id]?.unitCost ?? t.curPreTaxUnit.toFixed(2)}
                            onUnit={partner ? undefined : (v) => setEdit({ unitCost: v })}
                            unitTitle={partner ? "Split lines share one price. Unsplit to change it." : undefined}
                            // A split line in whole cents, as JobTread will hold it.
                            amount={partner ? lineCents(t.qty, t.preTaxUnit) / 100 : t.qty * t.preTaxUnit}
                            disabled={mergeLocked || !holdsManage}
                            lockTitle={mergeLocked ? "Locked until the staged merge is saved or undone" : undefined}
                            label={partner ? "first line" : undefined}
                            index={n + 1}
                            trailing={deleteBtn}
                            extra={splitBtn}
                          />
                        ) : (
                          <div className="min-w-0 basis-full">
                            {/* Locked once approved, but still worth reading —
                            in full, so it wraps rather than cutting off. */}
                            <p className="flex gap-2 break-words text-sm font-medium leading-snug">
                              <span className="w-5 shrink-0 font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                                {n + 1}
                              </span>
                              <span className="min-w-0">{l.name || "(unnamed line)"}</span>
                            </p>
                            <div className="mt-1.5 flex items-baseline justify-between gap-3">
                              {l.quantity != null && l.unitCost != null ? (
                                <span className="pl-7 font-mono text-sm tabular-nums text-neutral-500 dark:text-neutral-400">
                                  {roundQty(l.quantity)} × {money(l.unitCost)}
                                </span>
                              ) : (
                                <span />
                              )}
                              <span className="shrink-0 text-right text-[19px] font-medium leading-none tracking-tight tabular-nums">
                                {money(l.cost)}
                              </span>
                            </div>
                          </div>
                        )}
                        {!usesFields && (<>{splitBtn}{deleteBtn}</>)}
                      </div>
                      {bill.invoiced || mergeLocked ? (
                        <p className="rounded-control border border-line-soft px-2.5 py-2 text-sm text-neutral-500">
                          {code || "uncoded"}
                        </p>
                      ) : (
                        <CostCodeSelect
                          textCls="min-h-11 text-base pad:min-h-10 pad:text-sm"
                          // The budget list leaves out Labor leaves and JobTread's
                          // "Uncategorized" items, but JT still codes bill lines to
                          // them. Add the line's own leaf back so the box names it.
                          options={
                            l.jobCostItemId && !codeOptions.some((o) => o.id === l.jobCostItemId)
                              ? [...codeOptions, { id: l.jobCostItemId, number: l.code, name: l.codeName }]
                              : codeOptions
                          }
                          value={current}
                          onChange={(leafId) => stageLine(l.id, leafId, l.jobCostItemId)}
                        />
                      )}
                      <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11.75px] empty:hidden">
                        {/* A staged merge outranks a staged recode in this slot: the
                      line is about to stop existing, which is the more useful
                      thing to know about it. Both are undone by the same
                      Revert. */}
                        {(mergeInto || mergeKeeps || moved) && (
                        <span className="text-warn">
                          {mergeInto
                            ? "merging into the line above"
                            : mergeKeeps
                              ? `absorbing ${combinePending!.deleteIds.length} line${
                                  combinePending!.deleteIds.length === 1 ? "" : "s"
                                }`
                              : moved
                                ? `moved from ${l.code || "uncoded"}`
                                : ""}
                        </span>
                        )}
                      </div>
                      {partner && t && (
                        <>
                          {/* The seam between the two halves: what they add up to,
                              and the way back to one line. */}
                          <div className="my-2 flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                            <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                            <span className="shrink-0 tabular-nums">
                              Split · together {roundQty(pairQty)} × {money(partner.preTaxUnit)} ={" "}
                              {money(lineCents(pairQty, partner.preTaxUnit) / 100)}
                            </span>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => unsplitLine(l, partner.key, pairQty)}
                              title="Put the two lines back into one"
                              className="shrink-0"
                            >
                              Unsplit
                            </Button>
                            <span className="h-px flex-1 border-t border-dashed border-accent/60" />
                          </div>
                          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                            <DraftLineFields
                              name={partner.name}
                              onName={(v) => lineOps?.updateAdd(partner.key, { name: v })}
                              onNameBlur={() => {
                                if (!partner.name.trim())
                                  lineOps?.updateAdd(partner.key, { name: edits[l.id]?.name ?? l.name ?? "Line item" });
                              }}
                              qty={partnerQtyText[partner.key] ?? String(partner.quantity)}
                              onQty={(v) => {
                                setPartnerQtyText((p) => ({ ...p, [partner.key]: v }));
                                const rest = otherQty(pairQty, v);
                                if (rest === null) return;
                                lineOps?.updateAdd(partner.key, partnerPatch(pairQty, partner.preTaxUnit, rest));
                                setEdit({ quantity: String(rest) });
                              }}
                              onQtyBlur={() =>
                                setPartnerQtyText((p) => {
                                  const next = { ...p };
                                  delete next[partner.key];
                                  return next;
                                })
                              }
                              unit={partner.preTaxUnit.toFixed(2)}
                              unitTitle="Split lines share one price. Unsplit to change it."
                              amount={Math.round(partner.quantity * partner.unitCost * 100) / 100}
                              label="second line"
                            />
                          </div>
                          <CostCodeSelect
                            textCls="min-h-11 text-base pad:min-h-10 pad:text-sm"
                            // As on the line above: name a leaf the budget list leaves out.
                            options={
                              l.jobCostItemId && !codeOptions.some((o) => o.id === l.jobCostItemId)
                                ? [...codeOptions, { id: l.jobCostItemId, number: l.code, name: l.codeName }]
                                : codeOptions
                            }
                            value={partner.jobCostItemId ?? ""}
                            onChange={(leafId) =>
                              lineOps?.updateAdd(partner.key, {
                                jobCostItemId: leafId || undefined,
                                description: descriptionForCode(leafId, codeOptions),
                              })
                            }
                          />
                          <p className="mt-1.5 text-[11.75px] text-warn">added when you save</p>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Lines staged to be added — on the bill when you save. */}
              {lineOps && bill && lineOps.adds.some((a) => a.docId === bill.id && !splitAdds.includes(a)) && (
                <ul className="mt-1 space-y-1">
                  {lineOps.adds
                    .filter((a) => a.docId === bill.id && !splitAdds.includes(a))
                    .map((a) => (
                      <li
                        key={a.key}
                        className="flex items-center justify-between gap-2 rounded-control border border-dashed border-warn/60 px-2.5 py-1.5 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {a.name}
                          <span className="ml-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                            {a.quantity} × {money(a.preTaxUnit)} · added when you save
                          </span>
                        </span>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => lineOps.unstageAdd(a.key)}
                          className="-mr-1 shrink-0"
                        >
                          Undo
                        </Button>
                      </li>
                    ))}
                </ul>
              )}

              {deleteLineMsg && (
                <Banner tone="neutral" className="mt-2 !px-2 !py-1.5 !text-[11px]">
                  {deleteLineMsg}
                </Banner>
              )}

              {/* Sales tax — a LINE on the bill coded 88 80 00, split out of the list
            above so it reads as a total rather than as something to code
            (src/lib/salesTax.ts). Staged like a line edit — nothing writes until
            Sync — so typing here moves math.total live. It sits at the FOOT of
            the list, where a paper invoice puts it: under the lines it is charged
            on. The bill-level tools that used to follow it are above the
            list now. */}
              {math.isDraft && manage && !bill.invoiced && (
                <label className="mt-4 flex items-center justify-end gap-3">
                  <span className="text-sm text-neutral-500 dark:text-neutral-400">
                    {SALES_TAX_LINE_NAME}
                  </span>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-neutral-400">
                      $
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={taxEdit ?? String(storedTax)}
                      onChange={(e) => setTax(e.target.value)}
                      aria-label="Sales tax"
                      className={`${quietLine} w-28 !border-line py-1.5 pl-5 pr-2 text-right text-sm tabular-nums`}
                    />
                  </div>
                </label>
              )}
              {taxView > 0 && (
                <p className="mb-1 mt-2 text-right font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                  Subtotal {money(splitAdds.length ? shownSubtotal : math.subtotal)} + {money(taxView)} tax ·{" "}
                  {isTaxRecoverable(bill.jobPhase) ? "recoverable" : "not recoverable"}
                </p>
              )}

              {/* Add a new line (createCostItem) — ported from the bill page.
            Draft-only + writes-gated, like Delete/Combine/Buyback. */}
              {math.isDraft && manage && (
                <div className="mt-4">
                  {!addingLine ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        setAddLineMsg("");
                        setAddingLine(true);
                      }}
                      className="min-h-12 w-full border-dashed"
                    >
                      + Add line
                    </Button>
                  ) : (
                    <div className="rounded-control border border-line-soft p-2.5">
                      <input
                        type="text"
                        value={newLine.name}
                        onChange={(e) => setNewLine((n) => ({ ...n, name: e.target.value }))}
                        placeholder={c("recode.placeholder.lineDescription")}
                        className={`${quietSm} w-full`}
                      />
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={newLine.quantity}
                          onChange={(e) => setNewLine((n) => ({ ...n, quantity: e.target.value }))}
                          aria-label="Quantity"
                          className={`${quietSm} w-14 text-right tabular-nums`}
                        />
                        <span className="text-[11px] text-neutral-400">×</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={newLine.unitCost}
                          onChange={(e) => setNewLine((n) => ({ ...n, unitCost: e.target.value }))}
                          aria-label="Unit cost (pre-tax)"
                          className={`${quietSm} w-24 text-right tabular-nums`}
                        />
                      </div>
                      <div className="mt-1.5">
                        <CostCodeSelect
                          options={codeOptions}
                          value={newLine.code}
                          onChange={(id) => setNewLine((n) => ({ ...n, code: id }))}
                        />
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <Button
                          size="xs"
                          onClick={addLine}
                          disabled={addLineSaving || !newLine.name.trim()}
                        >
                          {addLineSaving ? "Adding…" : "Add line"}
                        </Button>
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => {
                            setAddingLine(false);
                            setAddLineMsg("");
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                  {addLineMsg && (
                    <Banner tone="neutral" className="mt-1.5 !px-2 !py-1.5 !text-[11px]">
                      {addLineMsg}
                    </Banner>
                  )}
                </div>
              )}
    </>
  );
}
