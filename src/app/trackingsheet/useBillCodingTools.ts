"use client";

import { useEffect, useState } from "react";
import { descriptionForCode, round2 } from "@/lib/billLineMath";
import { evenSplit, lineCents, pairCents, splitGroups } from "@/lib/splitLine";
import type { BillFile, CodingCardCtl, CodingLine } from "./billCodingTypes";

/**
 * The coding card's own tool state: Recode All, Combine's picker, Buy back,
 * Split Bill, split lines, Create File and Replace Invoice. Moved out of
 * BillCodingCard.tsx as-is; the card and its parts read what this returns.
 */
export function useBillCodingTools(ctl: CodingCardCtl) {
  const {
    bill,
    lines,
    math,
    writes,
    manage: holdsManage,
    codeOptions,
    leafOf,
    staged,
    edits,
    setLineEdit,
    lineOps,
    anyCombinable,
    combinePending,
    buybackId,
    buybackLineById,
    splitBill,
    files,
  } = ctl;
  const [recodeAllOpen, setRecodeAllOpen] = useState(false);

  // Buyback is a dialog too, for the same reason. It used to be a bare arrow
  // on every line — an unlabelled icon that wrote to JobTread on ONE click, and
  // whose neighbour is Delete. It sits by "Flag for review" now: one labelled
  // button, and the lines it moves are ticked in the dialog it opens.
  const [buybackOpen, setBuybackOpen] = useState(false);
  const [buybackSel, setBuybackSel] = useState<string[]>([]);
  const [buybackRunning, setBuybackRunning] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitSel, setSplitSel] = useState<string[]>([]);
  /** A split pair's second-line quantity while it is being typed, by add key. */
  const [partnerQtyText, setPartnerQtyText] = useState<Record<string, string>>({});
  const [splitRunning, setSplitRunning] = useState(false);
  // "Buy back the entire bill" reassigns to Ascent - Shop, so the browser needs
  // that job's id. /api/shop-job resolves it the same way buyback itself does
  // (by name, server-side), so the UI never grows a second idea of which job
  // Shop is. Fetched on first open, not on mount — most bills never buy back.
  const [shopJobId, setShopJobId] = useState("");

  // CREATE FILE — the missing vendor invoice, written by us. Local to the card
  // rather than threaded through CodingCardCtl: every host fetches the bill's
  // files the same way, so the card can re-read them itself after the write and
  // no caller needs a new prop. `madeFiles` is that re-read; it shows the new
  // PDF straight away while the host's own cache still says the bill has none.
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [createFileDesc, setCreateFileDesc] = useState("");
  // The header facts on the record — pre-filled from the bill, but every one
  // of them is a text field: a hand-entered bill can have the vendor's name
  // misspelled, or the office wants "Ascent - Shop" to read as plain "Shop" on
  // paper. Blank fields fall back to the bill's own value server-side, so a
  // slow prefill fetch never blocks typing the one field that matters, the
  // description.
  const [createFileFields, setCreateFileFields] = useState({
    vendor: "",
    billNumber: "",
    job: "",
    customer: "",
    issueDate: "",
    dueDate: "",
  });
  const [prefillLoading, setPrefillLoading] = useState(false);
  const [creatingFile, setCreatingFile] = useState(false);
  const [createFileMsg, setCreateFileMsg] = useState("");
  const [madeFiles, setMadeFiles] = useState<BillFile[]>([]);
  // madeFiles first: after Create File or Replace Invoice it is the bill's
  // fresh file list, and the host's own copy is the one from before the save.
  const shownFiles = madeFiles.length ? madeFiles : files;
  const [replaceOpen, setReplaceOpen] = useState(false);

  // Pre-fill the moment the dialog opens — read fresh rather than assembled
  // from what the card already has, because vendor and customer names aren't
  // otherwise known here (CodingBill carries no vendor field).
  useEffect(() => {
    if (!createFileOpen || !bill) return;
    let cancelled = false;
    setPrefillLoading(true);
    fetch(`/api/bill/create-file?docId=${encodeURIComponent(bill.id)}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j || j.error) return;
        setCreateFileFields({
          vendor: j.vendor ?? "",
          billNumber: j.billNumber ?? "",
          job: j.job ?? "",
          customer: j.customer ?? "",
          issueDate: j.issueDate ?? "",
          dueDate: j.dueDate ?? "",
        });
      })
      .catch(() => {
        /* the office can still type every field by hand */
      })
      .finally(() => {
        if (!cancelled) setPrefillLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [createFileOpen, bill]);

  const setCreateFileField =
    (key: keyof typeof createFileFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setCreateFileFields((f) => ({ ...f, [key]: e.target.value }));

  const createFile = async () => {
    if (!bill || !createFileDesc.trim()) return;
    setCreatingFile(true);
    setCreateFileMsg("");
    try {
      const r = await fetch("/api/bill/create-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docId: bill.id,
          description: createFileDesc.trim(),
          ...createFileFields,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setCreateFileOpen(false);
      setCreateFileDesc("");
      setCreateFileMsg("File created and attached.");
      // Re-read the bill's files so the new PDF renders here immediately. The
      // host's own list refreshes on its next load.
      const f = await fetch(`/api/bill/files?docId=${encodeURIComponent(bill.id)}`)
        .then((x) => x.json())
        .catch(() => null);
      if (f?.files) setMadeFiles(f.files);
    } catch (e) {
      setCreateFileMsg(e instanceof Error ? e.message : "Could not create the file.");
    } finally {
      setCreatingFile(false);
    }
  };

  // Is the merge PICKER open? The tick boxes used to sit on every combinable
  // line all the time — a column of empty boxes down a bill nobody was merging,
  // and the commonest question they raised was "what are these for". "Combine"
  // opens them now, and it is the only thing that does.
  const [combineOpen, setCombineOpen] = useState(false);

  // The two bill-level tools, now above the list they act on. Each keeps the
  // condition it was rendered on before, so neither appears where it used to
  // be hidden.
  const showRecodeAll = Boolean(
    bill && !bill.invoiced && codeOptions.length > 0 && lines.length > 1,
  );
  const manage = writes && holdsManage;
  const showCombine = Boolean(bill && !bill.invoiced && manage && anyCombinable);
  // Same gate the per-line arrow carried: draft-only and writes-gated, because
  // buyback deletes a line off this bill and adds it to another.
  const showBuyback = Boolean(bill && math.isDraft && manage && lines.length > 0);

  // A different bill in the panel closes the dialog: it was opened against the
  // bill that was on screen, and its pick applies to whatever is open now.
  useEffect(() => {
    setRecodeAllOpen(false);
    setCombineOpen(false);
    setBuybackOpen(false);
    setBuybackSel([]);
    setSplitOpen(false);
    setSplitSel([]);
    setPartnerQtyText({});
    setCreateFileOpen(false);
    setCreateFileDesc("");
    setCreateFileMsg("");
    setMadeFiles([]);
    setReplaceOpen(false);
  }, [bill?.id]);

  /** Every line the buyback dialog can offer, with the pre-tax dollar amount
   *  the write sends — the same figure the line row shows, read off the same
   *  math, so the dialog and the list can't disagree. */
  const buybackRows = lines.map((l, i) => {
    const t = math.targets[i];
    return {
      line: l,
      name: edits[l.id]?.name ?? l.name ?? "Line item",
      extended: t ? round2(t.qty * t.preTaxUnit) : math.deTax(l.cost),
    };
  });
  const buybackTotal = buybackRows
    .filter((r) => buybackSel.includes(r.line.id))
    .reduce((sum, r) => sum + r.extended, 0);

  /*
   * SPLIT LINE (owner, 2026-12-10): one vendor line becomes two joined lines,
   * so its cost can go to two cost codes. Split halves the quantity at the
   * same unit price; changing either quantity gives the other the rest, so
   * the pair always totals the original line. STAGED like every money edit:
   * the first line is the original, edited in place, and the second is a
   * staged add marked `splitOf` (useLineOps.ts), drawn under it. Save writes
   * both; after that they are two ordinary lines. Each line's cost is held
   * in whole cents the way JobTread rounds it (pairCents), so the pair adds
   * up to the original to the cent.
   */
  const splitAdds =
    lineOps && bill
      ? lineOps.adds.filter(
          (a) => a.docId === bill.id && a.splitOf && lines.some((l) => l.id === a.splitOf),
        )
      : [];
  const partnerOf = (lineId: string) => splitAdds.find((a) => a.splitOf === lineId);
  /** Splits already saved: their lines drawn together, joined like a staged pair. */
  const savedSplits = splitGroups(lines);
  /** The subtotal and total on screen with each split pair counted as the
   *  line it came from, so a split moves no money. Summed from the lines:
   *  math.total is already rounded to the cent. */
  const shownSubtotal = round2(
    lines.reduce((sum, l, i) => {
      const t = math.targets[i];
      const a = splitAdds.find((x) => x.splitOf === l.id);
      if (a) return sum + lineCents(a.splitQty ?? 0, a.preTaxUnit) / 100;
      return t ? sum + t.qty * t.preTaxUnit : sum;
    }, 0),
  );
  const shownTotal = splitAdds.length ? round2(shownSubtotal + math.total - math.subtotal) : math.total;
  /** The second line once the first holds `firstQty`: the rest of the
   *  quantity, at the price that makes JobTread store the rest of the cents. */
  const partnerPatch = (totalQty: number, unit: number, firstQty: number) => {
    const p = pairCents(totalQty, unit, firstQty);
    return { quantity: p.secondQty, unitCost: p.secondUnit };
  };
  const splitLine = (l: CodingLine, qty: number, unit: number) => {
    const halves = evenSplit(qty);
    if (!bill || !lineOps || !halves) return;
    const leaf = leafOf(l);
    setLineEdit(l.id, { quantity: String(halves.first) });
    lineOps.stageAdd({
      docId: bill.id,
      name: (edits[l.id]?.name ?? l.name ?? "").trim() || "Line item",
      // Sales tax is a line of its own, so the price on screen is the price
      // stored (billLineMath): no gross-up. `preTaxUnit` is the shared price
      // shown; `unitCost` is what is written (see partnerPatch).
      preTaxUnit: round2(unit),
      ...partnerPatch(qty, unit, halves.first),
      jobCostItemId: leaf || undefined,
      description: descriptionForCode(leaf, codeOptions),
      splitOf: l.id,
      splitQty: qty,
    });
  };
  const unsplitLine = (l: CodingLine, key: string, qty: number) => {
    lineOps?.unstageAdd(key);
    setLineEdit(l.id, { quantity: qty === l.quantity ? undefined : String(qty) });
  };

  /** Run the ticked lines, one write each. Repeat writes against the same
   *  source bill land on the SAME Shop bill (buybackLine's externalId
   *  idempotency), so a selection needs no batch endpoint — only an order.
   *  ponytail: each write re-reads the bill, so N lines cost N reloads.
   *  Batch it server-side if the office starts moving whole bills. */
  /** The button itself, so the review row and the fallback row render the SAME
   *  control rather than two that drift apart. */
  const openBuyback = () => {
    setBuybackSel([]);
    setBuybackOpen(true);
    if (!shopJobId) {
      void fetch("/api/shop-job")
        .then((r) => r.json())
        .then((j) => setShopJobId(String(j?.id ?? "")))
        .catch(() => setShopJobId("")); // no id → the whole-bill row stays hidden
    }
  };
  const buybackBusy = buybackRunning || Boolean(buybackId);

  // SPLIT (owner, 2026-11-02): same gates as buyback — draft, writes on — and a
  // second line, since a split needs one to stay and one to go.
  const showSplit = Boolean(bill && math.isDraft && manage && lines.length > 1 && splitBill);
  /** A ticked line with unsaved coding would move with JobTread's old values. */
  const splitUnsaved = buybackRows.filter(
    (r) => splitSel.includes(r.line.id) && (staged.has(r.line.id) || edits[r.line.id] !== undefined),
  );
  const splitTotal = buybackRows
    .filter((r) => splitSel.includes(r.line.id))
    .reduce((sum, r) => sum + r.extended, 0);
  const splitBlocked =
    splitSel.length === 0
      ? "Tick the lines that go on the new bill."
      : splitSel.length >= lines.length
        ? "Leave at least one line on this bill."
        : combinePending
          ? "Save or cancel the staged combine first."
          : splitUnsaved.length > 0
            ? "Save the coding on the ticked lines first — the split copies what JobTread holds."
            : "";
  const openSplit = () => {
    setSplitSel([]);
    setSplitOpen(true);
  };
  const runSplit = async () => {
    if (!bill || !splitBill || splitBlocked || splitRunning) return;
    setSplitRunning(true);
    try {
      await splitBill(bill.id, splitSel);
    } finally {
      setSplitRunning(false);
      setSplitSel([]);
      setSplitOpen(false);
    }
  };

  const runBuyback = async () => {
    const picked = buybackRows.filter((r) => buybackSel.includes(r.line.id));
    if (picked.length === 0 || buybackRunning) return;
    setBuybackRunning(true);
    try {
      for (const r of picked) {
        await buybackLineById(r.line, r.name, r.extended);
      }
    } finally {
      setBuybackRunning(false);
      setBuybackSel([]);
      setBuybackOpen(false);
    }
  };

  return {
    recodeAllOpen,
    setRecodeAllOpen,
    buybackOpen,
    setBuybackOpen,
    buybackSel,
    setBuybackSel,
    buybackRunning,
    splitOpen,
    setSplitOpen,
    splitSel,
    setSplitSel,
    partnerQtyText,
    setPartnerQtyText,
    splitRunning,
    shopJobId,
    createFileOpen,
    setCreateFileOpen,
    createFileDesc,
    setCreateFileDesc,
    createFileFields,
    prefillLoading,
    creatingFile,
    createFileMsg,
    setCreateFileMsg,
    setMadeFiles,
    shownFiles,
    replaceOpen,
    setReplaceOpen,
    setCreateFileField,
    createFile,
    combineOpen,
    setCombineOpen,
    showRecodeAll,
    manage,
    showCombine,
    showBuyback,
    buybackRows,
    buybackTotal,
    splitAdds,
    partnerOf,
    savedSplits,
    shownSubtotal,
    shownTotal,
    partnerPatch,
    splitLine,
    unsplitLine,
    openBuyback,
    buybackBusy,
    showSplit,
    splitTotal,
    splitBlocked,
    openSplit,
    runSplit,
    runBuyback,
  };
}

export type BillCodingTools = ReturnType<typeof useBillCodingTools>;
