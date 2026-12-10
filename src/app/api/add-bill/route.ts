import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { buildBillPdf, buildItemizedPdf } from "@/lib/billPdf";
import { buildFolderBill, shortDate } from "@/lib/folderBill";
import { driveIdFromLink, type DriveItem } from "@/lib/houseManual";
import { SALES_TAX_CSI, splitSalesTax } from "@/lib/salesTax";
import {
  attachFileToDocument,
  clearJtRefCache,
  createVendorBill,
  deleteDocumentFile,
  findBillMatchByExternalId,
  isVoidedInQuickBooks,
  getBillDetail,
  getJobBudget,
  getJobHeaderInfo,
  getVendorDetail,
  createSunsetCredit,
  isSunsetVendor,
  splitSunsetLines,
  sunsetCreditExternalId,
  sunsetDocName,
  getVendors,
  replaceBillLines,
  replaceStoppedMessage,
  type BillType,
  type NewBillLine,
  type VendorRef,
} from "@/lib/jobtread";
import {
  CLAUDE_IMAGE_MIME,
  extractBillWithClaude,
  type ExtractedBill,
} from "@/lib/claudeExtract";
import {
  billSide,
  companyDateParts,
  compareBillSides,
  computeBillDates,
  salesTaxAmount,
  taxReconcileWarning,
} from "@/lib/billing";
import { readBillingMonthOverride } from "@/lib/billingMonth";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";
import { qboLock } from "@/lib/qboLock";
import { callAppsScriptOrThrow, kickJtSync } from "@/lib/appsScript";
import { setVendorBillType } from "@/lib/clientDirectory";

/**
 * Roadmap D — add a bill without the email card: upload a photo/PDF of an
 * invoice, run it through the Claude coding engine, and create a DRAFT vendor
 * bill in JobTread (= the coding queue). Mirrors the Gmail add-on's onLogInvoice
 * orchestration:
 *   - the JOB is always human-picked (never AI);
 *   - billing period derives from the UPLOAD moment (arrival date standard),
 *     never a date printed on the document;
 *   - the Vendor Bill Number (JobTread externalId) is the invoice/bill number
 *     Claude reads off the document; when none is legible it falls back to
 *     <Vendor><MMDDYY>-<tag> of the arrival date (e.g. "HomeDepot081926-a1b2c3d4"),
 *     where <tag> is the per-file token so two no-number bills from one vendor on
 *     one day don't collide. That number also serves as the dedup key, so a
 *     re-upload of the same invoice is caught. Sunset bills keep the per-file
 *     idempotency token instead (their numbering is owned by the statement flow);
 *   - Claude codes each line against the job's live budget; out-of-budget codes
 *     land UNCODED (the assistant's coding queue is the review step, replacing
 *     the AppSheet placeholder-CSI convention);
 *   - respects the COMPANION_WRITES_ENABLED gate — off = full preview, no write.
 *
 * multipart/form-data fields:
 *   file        the invoice (pdf or image), ≤15 MB
 *   jobId       required
 *   externalId  required per-file token from the UI ("INV-xxxxxxxx"); the dedup
 *               key for Sunset bills, superseded by the extracted Vendor Bill
 *               Number for everyone else
 *   vendorId    optional JT account override (skip/replace the model's match)
 *   billType    "Bill" | "Expense" (already paid) — omitted = the vendor's
 *               "Bill Type" custom field, else Bill. Sunset is always a Bill
 *               (a bill that totals below zero is a Credit), whatever this says.
 *   saveAsVendorDefault  "1" = also make the picked billType the vendor's
 *               default. Without it the vendor's default is never changed.
 *   folderLink  a Google Drive FOLDER link in place of `file`: the folder's
 *               files, named "<CSI> - <amount> - <what>.pdf", become ONE bill
 *               with a line per file, and one itemized PDF is attached. The
 *               vendor must be picked. No model call.
 *   replaceDocId  the operator's "replace the original" answer to a dedup hit
 *                 whose amount had changed — the doc id they were shown
 */

/**
 * The reader alone allows itself 60s (TIMEOUT_BILL_MS), and it runs after three
 * JobTread queries and before the create + file attach. With no ceiling declared
 * the platform default cut the function off mid-extraction and answered with an
 * HTML 504 — which the page could not even parse into an error message. 300s
 * matches the other long routes (/api/invoice-review, /api/employee-time).
 */
export const maxDuration = 300;

const MAX_BYTES = 15 * 1024 * 1024;
/** The Drive invoicing tree's root: appscript `CONFIG.DRIVE.TIERED_ROOT_ID`.
 *  A `folderLink` must sit under it. */
const INVOICING_ROOT_ID = "1n-xPF7oqh6Gm7ya2jH_zpE0iGSta6oam";
/**
 * What the extractor can actually read: a PDF, or one of Claude's vision image
 * types. HEIC/HEIF are deliberately NOT here — Claude vision does not accept
 * them, where the retired Gemini engine did. An iPhone pick is canvas-converted
 * to JPEG by the add-bill page before upload, so HEIC should never reach this
 * route; the explicit branch below is for the case where that conversion failed
 * and the browser sent the original anyway.
 */
const ALLOWED_MIME = new Set(["application/pdf", ...CLAUDE_IMAGE_MIME]);
const HEIC_MIME = new Set(["image/heic", "image/heif"]);

/** Dollars, for the messages this route writes. */
const money = (n: number) =>
  "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Clean an extracted invoice/bill number for JobTread's externalId (≤32 chars).
 *  Invoice numbers never carry internal spaces, so we strip whitespace and cap
 *  the length; anything left is returned verbatim. */
function sanitizeBillNumber(raw: string): string {
  return String(raw ?? "").replace(/\s+/g, "").trim().slice(0, 32);
}

/** Fallback Vendor Bill Number when the document shows no legible invoice number:
 *  <VendorName><MMDDYY>-<tag> of the ARRIVAL date (e.g. "HomeDepot081926-a1b2c3d4"),
 *  matching the arrival-date billing standard the rest of ingestion uses. The tag
 *  is the per-file token the UI generates: it holds steady across a retry of one
 *  upload (so the dedup still catches a re-submit) but differs between separate
 *  uploads, so two no-number bills from the same vendor on the same day do NOT
 *  collide on the externalId. Alphanumerics only in the vendor part; capped to
 *  JobTread's 32-char externalId, with the date + tag reserved first so they
 *  always survive the cap. */
function fallbackBillNumber(vendorName: string, arrival: Date, tag: string): string {
  const p = companyDateParts(arrival);
  const mmddyy =
    String(p.month).padStart(2, "0") +
    String(p.day).padStart(2, "0") +
    String(p.year).slice(-2);
  const suffix = tag ? `-${tag}` : "";
  const room = Math.max(0, 32 - mmddyy.length - suffix.length);
  const v = vendorName.replace(/[^A-Za-z0-9]/g, "").slice(0, room);
  return (v + mmddyy + suffix).slice(0, 32);
}

/** Resolve the model's Vendor answer (ideally a JT account id) to an account. */
function resolveVendor(extractedVendor: string, vendors: VendorRef[]): VendorRef | null {
  const raw = extractedVendor.trim();
  if (!raw) return null;
  const cleaned = raw.replace(/\s*NEW VENDOR\s*$/i, "").trim();
  const byId = vendors.find((v) => v.id === cleaned || v.id === raw);
  if (byId) return byId;
  const lc = cleaned.toLowerCase();
  const byName = vendors.find((v) => v.name.trim().toLowerCase() === lc);
  if (byName) return byName;
  // last resort: unambiguous substring match on the name
  const contains = vendors.filter(
    (v) => lc.length >= 4 && v.name.toLowerCase().includes(lc),
  );
  return contains.length === 1 ? contains[0] : null;
}

export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const file = form.get("file");
  const jobId = String(form.get("jobId") ?? "").trim();
  const externalId = String(form.get("externalId") ?? "").trim();
  const vendorOverride = String(form.get("vendorId") ?? "").trim();
  const singleLine = /^(1|true|on|yes)$/i.test(String(form.get("singleLine") ?? "").trim());
  // Set by the UI's "create anyway" choice after it has shown the operator a
  // lines-vs-invoice-total mismatch (see section 5b).
  const acceptTotals = /^(1|true|on|yes)$/i.test(String(form.get("acceptTotals") ?? "").trim());
  // Set by the UI's "replace the original" choice after it has shown the operator
  // the existing bill next to this upload (see section 7b). Carries the doc id
  // that was compared, so a re-upload can only overwrite the bill it was shown.
  const replaceDocId = String(form.get("replaceDocId") ?? "").trim();
  const typedBillType = String(form.get("billType") ?? "").trim();
  const saveAsVendorDefault = /^(1|true|on|yes)$/i.test(String(form.get("saveAsVendorDefault") ?? "").trim());

  /* ---- the NO-INVOICE path ------------------------------------------------
     A phone order, a counter charge, a vendor who never sends anything: the
     charge is real and the bill has to exist, but there is no document to read
     and nothing for Claude to do. The office types the four facts instead —
     vendor, amount, what it was for, and the vendor's own number if there is
     one — and the route SYNTHESISES the extraction from them, so sections 3
     through 8 below are the same code either way.

     The bill does not stay fileless. Step 8 draws the same Ascent-branded
     record /api/bill/create-file makes for a bill that arrived without one
     (lib/billPdf) and attaches it, so the month's Drive backup has no hole in
     it and the board never marks the bill "No file". */
  const noFile = /^(1|true|on|yes)$/i.test(String(form.get("noFile") ?? "").trim());
  const typedAmount = Number(String(form.get("amount") ?? "").replace(/[$,\s]/g, ""));
  const description = String(form.get("description") ?? "").trim();
  const typedNumber = String(form.get("billNumber") ?? "").trim();
  const typedCsi = String(form.get("csi") ?? "").trim();
  const folderLink = String(form.get("folderLink") ?? "").trim();
  const folderId = folderLink ? driveIdFromLink(folderLink) : "";
  // A picked file wins over a link; "no invoice" wins over both.
  const fromFolder = Boolean(folderLink) && !noFile && !(file instanceof File);

  if (fromFolder && !folderId) {
    return NextResponse.json({ error: "That is not a Google Drive folder link." }, { status: 400 });
  }
  if (fromFolder && !vendorOverride) {
    return NextResponse.json(
      { error: "Pick the vendor — a folder of invoices has no single vendor to read." },
      { status: 400 },
    );
  }
  if (!noFile && !fromFolder && !(file instanceof File)) {
    return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
  }
  if (noFile) {
    if (!vendorOverride) {
      return NextResponse.json(
        { error: "Pick the vendor — there is no invoice to read one off." },
        { status: 400 },
      );
    }
    if (!Number.isFinite(typedAmount) || typedAmount <= 0) {
      return NextResponse.json({ error: "Enter the bill's total." }, { status: 400 });
    }
    if (!description) {
      return NextResponse.json(
        { error: "Say what the charge was for — it is what the record prints." },
        { status: 400 },
      );
    }
    if (description.length > 2000) {
      return NextResponse.json(
        { error: "Description is longer than 2000 characters." },
        { status: 400 },
      );
    }
  } else if (!fromFolder && !process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "ANTHROPIC_API_KEY is not set." }, { status: 400 });
  }
  if (!jobId) return NextResponse.json({ error: "Pick a job first." }, { status: 400 });
  if (!/^INV-[0-9a-f]{8}$/i.test(externalId)) {
    return NextResponse.json({ error: "Missing or malformed externalId." }, { status: 400 });
  }
  // The upload, when there is one. `upload` is the narrowed handle every check
  // below reads, so the no-invoice path skips all of them rather than each one
  // learning about it.
  const upload = file instanceof File ? file : null;
  const mime = (upload?.type || "").toLowerCase();
  let bytes: Buffer = Buffer.alloc(0);
  if (upload) {
    if (HEIC_MIME.has(mime)) {
      return NextResponse.json(
        {
          error:
            "This photo is in HEIC format, which the reader can't open. " +
            "Retake it with your camera set to \u201cMost Compatible\u201d, or share it as a JPEG or PDF.",
        },
        { status: 400 },
      );
    }
    if (!ALLOWED_MIME.has(mime)) {
      return NextResponse.json(
        { error: `Unsupported file type "${mime}". Upload a PDF or photo.` },
        { status: 400 },
      );
    }
    if (upload.size > MAX_BYTES) {
      return NextResponse.json({ error: "File is larger than 15 MB." }, { status: 400 });
    }
    bytes = Buffer.from(await upload.arrayBuffer());
  }

  const cfg = getPaveConfig();
  const warnings: string[] = [];

  try {
    // ---- 1. context for the prompt: live budget codes + JT vendor accounts --
    const [budget, vendors, jobInfo] = await Promise.all([
      getJobBudget(cfg, jobId),
      getVendors(cfg),
      getJobHeaderInfo(cfg, jobId),
    ]);
    // one coding target per cost code (first budget leaf wins, like the
    // Apps Script budget map); the model sees each code once
    const codeToItem = new Map<string, { id: string; name: string }>();
    for (const b of budget) {
      if (!codeToItem.has(b.number)) codeToItem.set(b.number, { id: b.id, name: b.name });
    }
    const budgetCodes = [...codeToItem.entries()].map(([number, v]) => ({
      number,
      name: v.name,
    }));

    // ---- 2a. a Drive folder, read as one bill -------------------------------
    // The file names carry code, amount and description. Fail closed on a
    // listing that was cut short: a bill missing files is a wrong bill.
    let folder: { name: string; total: number; lines: ReturnType<typeof buildFolderBill>["lines"] } | null =
      null;
    if (fromFolder) {
      const listing = await callAppsScriptOrThrow<{
        item: DriveItem;
        children?: DriveItem[];
        truncated?: boolean;
        inTree?: boolean;
      }>({ action: "listDriveFolder", id: folderId, rootId: INVOICING_ROOT_ID }, { timeoutMs: 60_000 });
      // Only a folder inside the invoicing tree is read (security audit #17).
      // Apps Script answers `inTree` once its listDriveFolder checks rootId.
      // ponytail: refuses only an explicit `false` — the deployed Apps Script
      // does not check rootId yet, and refusing `undefined` would stop every
      // folder bill. Tighten to `!== true` once that Apps Script change deploys.
      if (listing.inTree === false) {
        return NextResponse.json(
          {
            error:
              "That folder is not inside the invoicing folder in Drive, or the Apps Script side cannot " +
              "check yet. Nothing was created.",
          },
          { status: 400 },
        );
      }
      if (!listing.item?.isFolder) {
        return NextResponse.json(
          { error: "That link is a file, not a folder. Paste the folder's link." },
          { status: 400 },
        );
      }
      if (listing.truncated) {
        return NextResponse.json(
          { error: "The folder has more files than the listing returned. Nothing was created." },
          { status: 422 },
        );
      }
      const built = buildFolderBill((listing.children ?? []).filter((c) => !c.isFolder));
      if (built.lines.length === 0) {
        return NextResponse.json(
          {
            error:
              'No file in the folder is named like "26 20 00 - 86.16 - what it was.pdf" ' +
              "(cost code - amount - description). Nothing was created.",
          },
          { status: 422 },
        );
      }
      if (built.mixed) {
        return NextResponse.json(
          {
            error:
              "The folder has both charges and credits (a minus amount). Put the credits in their " +
              "own folder and add them separately. Nothing was created.",
          },
          { status: 422 },
        );
      }
      if (built.skipped.length) {
        warnings.push(
          `${built.skipped.length} file(s) in the folder were left off because the name is not ` +
            `"cost code - amount - description": ${built.skipped.slice(0, 5).join("; ")}` +
            `${built.skipped.length > 5 ? "; …" : ""}`,
        );
      }
      folder = { name: listing.item.name, total: built.total, lines: built.lines };
    }

    // ---- 2. Claude extraction (job comes from the picker, not AI) ----------
    // With no document there is nothing to read: the typed facts ARE the
    // extraction, in the same shape, so everything downstream is unchanged.
    // One line at the typed total, coded to the typed cost code when one was
    // picked; no tax, because there is no printed tax to reconcile against.
    const extracted: ExtractedBill | null = folder
      ? {
          Vendor: vendorOverride,
          InvoiceNumber: typedNumber,
          Amount: folder.total,
          Tax: 0,
          items: folder.lines.map((l) => ({
            description: l.description,
            price: l.amount,
            quantity: 1,
            line_total: l.amount,
            csi: l.csi,
          })),
        }
      : noFile
      ? {
          Vendor: vendorOverride,
          InvoiceNumber: typedNumber,
          Amount: typedAmount,
          Tax: 0,
          CSI: typedCsi || undefined,
          items: [
            {
              description,
              price: typedAmount,
              quantity: 1,
              line_total: typedAmount,
              csi: typedCsi || undefined,
            },
          ],
        }
      : await extractBillWithClaude(bytes, mime, vendors, budgetCodes);
    if (!extracted) {
      return NextResponse.json(
        { error: "Extraction failed — nothing was created. Try again." },
        { status: 502 },
      );
    }

    // ---- 3. resolve the vendor account --------------------------------------
    let vendor: VendorRef | null = null;
    if (vendorOverride) {
      vendor = vendors.find((v) => v.id === vendorOverride) ?? null;
      if (!vendor) {
        // A vendor created a moment ago on this page (/api/vendor-create) is not
        // in this lambda's 30-minute ref cache yet. Re-read once before refusing.
        clearJtRefCache();
        vendor = (await getVendors(cfg)).find((v) => v.id === vendorOverride) ?? null;
      }
      if (!vendor) {
        return NextResponse.json({ error: "Unknown vendorId override." }, { status: 400 });
      }
    } else {
      vendor = resolveVendor(String(extracted.Vendor ?? ""), vendors);
    }
    if (!vendor) {
      // Not an error — the UI shows the vendor picker and resubmits with vendorId.
      return NextResponse.json(
        {
          vendorUnresolved: true,
          extractedVendor: String(extracted.Vendor ?? ""),
          message:
            "Couldn't match the vendor to a JobTread account. Pick one and resubmit " +
            "(or add it as a new vendor).",
        },
        { status: 422 },
      );
    }

    // ---- 4. dates + Vendor Bill Number — both anchored to the upload moment ---
    const isSunset = isSunsetVendor(vendor);
    // Bill or Expense: the upload's pick, else the vendor's default. Sunset is
    // always a Bill (owner, 2026-11-18). A bill that totals below zero, any
    // vendor, is a JobTread Credit (owner, 2026-12-10; appscript does the same
    // for Sunset). A pick becomes the new default, after the create, only when
    // the form sent saveAsVendorDefault.
    let isCredit = sunsetDocName(Number(extracted.Amount) || 0) === "Credit";
    let billType: BillType = "Bill";
    let vendorDefault: BillType | null = null;
    if (!isSunset) {
      try {
        vendorDefault = (await getVendorDetail(cfg, vendor.id)).billType;
      } catch {
        warnings.push(`Couldn't read ${vendor.name}'s default bill type.`);
      }
      if (typedBillType === "Bill" || typedBillType === "Expense") billType = typedBillType;
      else if (vendorDefault) billType = vendorDefault;
    }
    // A Credit pushes as a bill; JobTread files the negative bill as a vendor credit.
    if (isCredit) billType = "Bill";
    const arrival = new Date();
    // The billing month set on the home page overrides the 10th cutoff for
    // everything but Sunset (src/lib/billingMonth.ts).
    const dates = computeBillDates(
      arrival,
      isSunset,
      extracted.DueDate,
      await readBillingMonthOverride(),
    );
    warnings.push(...dates.warnings);

    // Vendor Bill Number (JobTread's externalId, shown as the bill's number and
    // used for dedup): the invoice/bill number Claude read off the document.
    // Sunset too (owner, 2026-11-04): the statement reconcile matches by that
    // number, and the dedup below then catches an invoice the email capture
    // already filed. When none is legible, a non-Sunset bill falls back to
    // <Vendor><MMDDYY> of the arrival date, and a Sunset bill to the per-file
    // token.
    const extractedBillNumber = sanitizeBillNumber(String(extracted.InvoiceNumber ?? ""));
    // Disambiguator for the fallback: the per-file token's hex tail (INV-<tag>).
    const tag = externalId.replace(/^INV-/i, "").trim();
    const billNumber =
      extractedBillNumber || (isSunset ? externalId : fallbackBillNumber(vendor.name, arrival, tag));
    if (!extractedBillNumber) {
      warnings.push(
        `No invoice number was legible on the document — set the Vendor Bill Number to "${billNumber}"` +
          (isSunset ? "" : " (vendor + arrival date + a unique tag)") +
          `. Edit it in JobTread to the number printed on the invoice.`,
      );
    }

    // ---- 5. line items — code against the budget, uncoded when out-of-budget
    const taxAmount = salesTaxAmount(extracted.Tax);
    const items = extracted.items ?? [];
    let uncoded = 0;
    let lines: NewBillLine[] = items.map((it) => {
      const csi = String(it.csi ?? "").trim();
      const target = csi ? codeToItem.get(csi) : undefined;
      if (csi && !target) uncoded++;
      // qty: keep an explicit 0 (credit/removal lines), default blank/non-numeric
      // to 1 — same semantics as the Apps Script _jtParseQty
      const qn = parseFloat(String(it.quantity));
      const quantity = Number.isFinite(qn) ? qn : 1;
      const rate = Number(it.price) || 0;
      const printedTotal = Number(it.line_total);
      // The printed extended amount ("Amount" column / line_total) is the source
      // of truth for what the line costs. Some invoices show a Rate that does NOT
      // multiply out to the Amount (bad data entry — e.g. the Berger cans invoice,
      // rate 5.63 x qty 8 shown as 1017.12). Trust the Amount; derive unitCost
      // from it so JobTread's unitCost x quantity lands on the printed total.
      // Fall back to the rate only when no line total was printed.
      const hasPrintedTotal = Number.isFinite(printedTotal) && printedTotal !== 0;
      const extended = hasPrintedTotal ? printedTotal : rate * quantity;
      const unitCost = quantity !== 0 ? extended / quantity : extended;
      if (hasPrintedTotal && Math.abs(printedTotal - rate * quantity) > Math.max(0.05, Math.abs(printedTotal) * 0.02)) {
        warnings.push(
          `"${String(it.description ?? "Line Item")}": printed rate $${rate.toFixed(2)} x qty ${quantity} ` +
            `= $${(rate * quantity).toFixed(2)}, but the line amount is $${printedTotal.toFixed(2)} — used the line amount.`,
        );
      }
      return {
        name: String(it.description ?? "Line Item"),
        description: csi,
        unitCost,
        quantity,
        isTaxable: true,
        jobCostItemId: target?.id,
        costCode: csi || undefined,
      };
    });
    if (uncoded > 0) {
      warnings.push(
        `${uncoded} line(s) had a cost code outside the job's budget — they land uncoded; ` +
          `code them in the queue.`,
      );
    }
    // Guarantee at least one line (same fallback as production)
    if (lines.length === 0) {
      lines.push({
        name: `${vendor.name} ${billNumber} — Review Required`,
        unitCost: Number(extracted.Amount) || 0,
        quantity: 1,
        isTaxable: true,
      });
      warnings.push("No line items extracted — created a single summary line.");
    }

    // ---- 5b. reconcile the extracted lines against the invoice's printed total
    // Claude reads the grand total reliably but the individual lines imperfectly
    // (a dropped or misread line is the common failure). A bill whose cost lines
    // don't add up to the invoice must NOT be created silently — this once pushed
    // a $1688.57 invoice as a $49.39 bill. Per the extraction rule "AMOUNTS ARE
    // READ, NEVER COMPUTED" we don't rescale the lines; we surface the gap and let
    // the operator decide (collapse to the invoice net, or push the lines as-is).
    const printedAmount = Number(extracted.Amount) || 0;
    const printedNet = printedAmount > 0 ? printedAmount - taxAmount : 0;
    const linesNet = lines.reduce(
      (s, l) => s + (Number(l.unitCost) || 0) * (Number(l.quantity) || 0),
      0,
    );
    // 0.2% or 5¢, whichever is larger — absorbs per-line rounding without nagging.
    const totalsTol = Math.max(0.05, Math.abs(printedNet) * 0.002);
    const totalsMismatch =
      printedAmount > 0 && lines.length > 0 && Math.abs(printedNet - linesNet) > totalsTol;

    if (totalsMismatch && !acceptTotals) {
      return NextResponse.json(
        {
          totalsMismatch: true,
          printedAmount,
          printedNet,
          linesNet,
          tax: taxAmount,
          delta: printedNet - linesNet,
          message:
            `The extracted line items total $${linesNet.toFixed(2)}, but the invoice net ` +
            `(total $${printedAmount.toFixed(2)} minus tax $${taxAmount.toFixed(2)}) is ` +
            `$${printedNet.toFixed(2)} — off by $${(printedNet - linesNet).toFixed(2)}. ` +
            `A line was probably missed or misread. Check the invoice, then choose how to proceed.`,
          lines: lines.map((l) => ({
            name: l.name,
            csi: l.costCode ?? "",
            coded: Boolean(l.jobCostItemId),
            unitCost: l.unitCost,
            quantity: l.quantity,
          })),
        },
        { status: 422 },
      );
    }
    if (totalsMismatch && acceptTotals) {
      warnings.push(
        `Totals mismatch was accepted — extracted lines $${linesNet.toFixed(2)} vs invoice net ` +
          `$${printedNet.toFixed(2)}. Verify the bill in JobTread.`,
      );
    }

    // Optional "don't itemize": collapse the extracted lines into ONE cost item at
    // the net total (tax stays its own 88 80 00 line). Carries the shared cost
    // code if every line agrees on one, otherwise leaves it uncoded to code once in
    // the queue. For invoices with a ton of lines that don't need breaking down.
    if (singleLine && lines.length > 1) {
      const n = lines.length;
      // Prefer the invoice's printed net over the sum of imperfectly-extracted
      // lines — the point of "don't itemize" is to trust the invoice total.
      const net = printedNet > 0 ? printedNet : linesNet;
      if (printedNet > 0 && Math.abs(printedNet - linesNet) > totalsTol) {
        warnings.push(
          `Extracted lines summed to $${linesNet.toFixed(2)} but the invoice net is ` +
            `$${printedNet.toFixed(2)} — used the invoice net for the single line.`,
        );
      }
      const csis = [...new Set(lines.map((l) => l.costCode).filter(Boolean))];
      const oneCode = csis.length === 1 ? (csis[0] as string) : undefined;
      lines = [
        {
          name: `${vendor.name} ${billNumber} — ${n} items (not itemized)`,
          description: oneCode ?? "",
          unitCost: net,
          quantity: 1,
          isTaxable: true,
          jobCostItemId: oneCode ? codeToItem.get(oneCode)?.id : undefined,
          costCode: oneCode,
        },
      ];
      warnings.push(
        `Collapsed ${n} extracted lines into one${oneCode ? ` (coded ${oneCode})` : " — code it in the queue"}.`,
      );
    }

    const reconcile = taxReconcileWarning(extracted);
    if (reconcile) warnings.push(reconcile);

    // ---- 5c. a Sunset return rides on its own Credit -------------------------
    // QuickBooks reads a credit's amounts as positive, so a purchase and a
    // return on one document push the return inverted. The returns go on a
    // Credit "<number>-CR" (created after this bill, below); the purchases stay
    // here as a Bill. See splitSunsetLines.
    const sunsetSplit = isSunset
      ? splitSunsetLines(lines, (l) => (Number(l.unitCost) || 0) * (Number(l.quantity) || 0))
      : null;
    const returnLines = sunsetSplit?.mixed ? sunsetSplit.returns : [];
    if (sunsetSplit?.mixed) {
      lines = sunsetSplit.purchases;
      billType = "Bill";
      isCredit = false;
      warnings.push(
        `${returnLines.length} return line${returnLines.length === 1 ? "" : "s"} split onto ` +
          `their own Credit (${sunsetCreditExternalId(billNumber)}).`,
      );
    }

    // The Bill's own total: with the returns moved to the Credit, it is the
    // purchases plus tax, not the invoice's combined net.
    const billAmount = sunsetSplit?.mixed
      ? Math.round((lines.reduce((s, l) => s + (Number(l.unitCost) || 0) * (Number(l.quantity) || 0), 0) + taxAmount) * 100) / 100
      : Number(extracted.Amount) || 0;

    if (isCredit) warnings.push("The total is below zero, so this was filed as a Credit.");
    const codes = [...new Set(lines.map((l) => l.costCode).filter(Boolean))].join(", ");
    const billArgs = {
      jobId,
      accountId: vendor.id,
      vendorName: isSunset ? "Sunset Builders Supply" : vendor.name,
      subject: `${jobInfo.name} - ${vendor.name}${codes ? ` - ${codes}` : ""}`,
      externalId: billNumber,
      issueDate: dates.issueDate,
      // An Expense is already paid and a Credit has no terms — each is due the
      // day it is issued.
      dueDate: billType === "Expense" || isCredit ? dates.issueDate : dates.dueDate,
      dueDays: dates.dueDays,
      billType,
      docName: isCredit ? "Credit" : undefined,
      taxAmount,
      // The budget leaf the sales-tax line codes to. Undefined when this job's
      // budget has no 88 80 00 leaf — the line then lands uncoded on purpose.
      salesTaxJobCostItemId: codeToItem.get(SALES_TAX_CSI)?.id,
      jobLocationName: jobInfo.name || undefined,
      jobLocationAddress: jobInfo.address || undefined,
      lines,
    };

    const summary = {
      vendor: vendor.name,
      vendorId: vendor.id,
      isSunset,
      amount: billAmount,
      tax: taxAmount,
      lineCount: lines.length,
      codedLines: lines.filter((l) => l.jobCostItemId).length,
      billingMonth: dates.billing.billingMonthNum,
      billingYear: dates.billing.billingYear,
      issueDate: dates.issueDate,
      dueDate: billArgs.dueDate ?? `net-${dates.dueDays}`,
      billType,
      externalId: billNumber,
      warnings,
    };

    // ---- 6. writes gate (DRY_RUN parity) ------------------------------------
    if (!writesEnabled()) {
      return NextResponse.json({
        previewed: true,
        wrote: false,
        message:
          "Writes are OFF (COMPANION_WRITES_ENABLED not set). This is what WOULD be created.",
        ...summary,
        lines: lines.map((l) => ({
          name: l.name,
          csi: l.costCode ?? "",
          coded: Boolean(l.jobCostItemId),
          unitCost: l.unitCost,
          quantity: l.quantity,
        })),
      });
    }

    /* ---- 6b. the stand-in record, when no invoice came with the bill -------
       Drawn once, here, and used by BOTH attach sites below (a fresh bill and a
       replaced one), so a no-invoice bill never reaches JobTread fileless. It
       is the same document /api/bill/create-file makes after the fact — the
       office just gets it at capture time instead of having to notice the "No
       file" chip later. */
    const session = await auth().catch(() => null);
    const actor = {
      email: (session?.user?.email ?? "").trim().toLowerCase(),
      role: (session?.user as { role?: string } | undefined)?.role ?? "",
    };
    const madeFile = folder
      ? {
          bytes: buildItemizedPdf({
            title: `${folder.name} - ${shortDate(dates.issueDate)}`,
            lines: lines.map((l) => ({
              name: l.name,
              quantity: l.quantity ?? 1,
              rate: l.unitCost ?? 0,
              amount: (l.unitCost ?? 0) * (l.quantity ?? 1),
            })),
            total: summary.amount,
          }),
          mime: "application/pdf",
          name:
            `${folder.lines[0].csi} - ` + // the lines are sorted, so this is the lowest code
            `${summary.amount.toFixed(2)} - ` +
            `${folder.name.replace(/[^A-Za-z0-9 .-]/g, "").trim() || "Folder"}.pdf`,
        }
      : noFile
      ? {
          bytes: buildBillPdf({
            vendor: vendor.name,
            billNumber,
            job: jobInfo.name,
            customer: jobInfo.customer,
            issueDate: dates.issueDate,
            dueDate: billArgs.dueDate ?? `net-${dates.dueDays}`,
            status: "draft",
            description,
            lines: lines.map((l) => ({
              name: l.name,
              code: l.costCode ?? "",
              quantity: l.quantity ?? null,
              amount: (l.unitCost ?? 0) * (l.quantity ?? 1),
            })),
            total: summary.amount,
            createdBy: session?.user?.email ?? "",
          }),
          mime: "application/pdf",
          name:
            `${dates.issueDate} ` +
            `${(vendor.name.replace(/[^A-Za-z0-9 .-]/g, "").trim() || "Vendor")}` +
            `${typedNumber ? ` #${typedNumber}` : ""} (no invoice).pdf`,
        }
      : null;

    // ---- 7. idempotency — fail CLOSED on API error, adopt an existing doc ---
    let existing: string | null;
    try {
      const match = await findBillMatchByExternalId(cfg, vendor.id, billNumber);
      // The duplicate rule (QBO_MONEY_AUDIT 2.8): a copy voided in JobTread but
      // still in QuickBooks blocks a new capture — it would be in QuickBooks twice.
      if (match && isVoidedInQuickBooks(match)) {
        return NextResponse.json(
          {
            error:
              `Bill "${billNumber}" from ${vendor.name} was voided in JobTread but is still in QuickBooks ` +
              `(${match.qboId}). Nothing was created, so it is not entered twice. Ask the bookkeeper whether ` +
              `QuickBooks should keep that copy before you log it again.`,
            duplicateInQuickBooks: { docId: match.id, qboId: match.qboId },
          },
          { status: 409 },
        );
      }
      existing = match?.id ?? null;
    } catch (e) {
      return NextResponse.json(
        {
          error:
            "Couldn't verify whether this bill already exists in JobTread — not creating, " +
            "to avoid a duplicate. Try again in a moment.",
        },
        { status: 502 },
      );
    }
    if (existing) {
      // ---- 7b. a dupe is not always a re-upload -----------------------------
      // A sub who adds charges and re-sends the SAME invoice number is the case
      // this exists for: bill 1016, resent with extra work on it, matched the
      // dedup and the app said "already logged" while the extra charges went
      // nowhere. So read what the existing bill holds and compare it to what we
      // just extracted. Same money = a plain re-upload, as before. Different
      // money = show both sides and let the operator replace the lines.
      if (replaceDocId && replaceDocId !== existing) {
        return NextResponse.json(
          {
            error:
              `The bill numbered "${billNumber}" on ${vendor.name} is not the one you were shown ` +
              `(it is now ${existing}). Nothing was changed — upload it again to re-compare.`,
          },
          { status: 409 },
        );
      }

      // A failed compare must not turn a harmless "already logged" into an
      // error on the common path — fall back to the plain answer. A REPLACE
      // still fails closed: it cannot rewrite lines it was unable to read.
      let prior: Awaited<ReturnType<typeof getBillDetail>>;
      try {
        prior = await getBillDetail(cfg, existing);
      } catch (e) {
        if (replaceDocId) throw e;
        return NextResponse.json({
          previewed: false,
          wrote: false,
          alreadyExisted: true,
          docId: existing,
          ...summary,
          message:
            `${vendor.name} already has a bill numbered "${billNumber}" — nothing was created. ` +
            `Couldn't read it to compare the amounts, so open it and check it against this invoice.`,
        });
      }
      const priorSplit = splitSalesTax(prior.lines, Number(prior.header.nonRecoverableTax) || 0);
      const existingSide = billSide(
        priorSplit.lines.map((l) => ({
          name: l.name ?? "",
          csi: l.costCode?.number ?? l.description ?? "",
          coded: Boolean(l.jobCostItem?.id),
          amount: Number(l.cost) || 0,
        })),
        priorSplit.taxAmount,
      );
      // Summed from the FINAL lines, not the earlier `linesNet` — "don't
      // itemize" may have collapsed them to the invoice net since.
      const incomingSide = billSide(
        lines.map((l) => ({
          name: l.name,
          csi: l.costCode ?? "",
          coded: Boolean(l.jobCostItemId),
          amount: (Number(l.unitCost) || 0) * (Number(l.quantity) || 0),
        })),
        taxAmount,
      );
      const { delta, changed } = compareBillSides(existingSide, incomingSide);

      const comparison = {
        docId: existing,
        status: prior.header.status ?? "",
        priorIssueDate: prior.header.issueDate ?? "",
        existing: existingSide,
        incoming: incomingSide,
        delta,
      };

      // A bill that is already approved is in the cost roll-ups and may sit
      // behind a client invoice; a denied one is voided. Neither may be rewritten
      // from here — that is a decision with money already moved behind it.
      const status = (prior.header.status ?? "").toLowerCase() || "in an unknown state";
      // getBillDetail reads at most 100 cost items and does NOT page, so a bill
      // longer than that was read SHORT: its total compares low, and a replace
      // would delete only the 100 lines it saw and leave the tail — a bill
      // costing the invoice twice over, under a journal row that says the lines
      // were replaced. Refuse, and don't call the short total a change either.
      const truncated = prior.lines.length >= 100;
      // `existing` was found by VENDOR + bill number, never by job, so the bill
      // on file can belong to a DIFFERENT job than the picker's. Its replacement
      // lines carry THIS job's budget leaves (and this job's sales-tax leaf), so
      // they must not land on another job's document.
      const sameJob = !prior.jobId || prior.jobId === jobId;
      // A pending bill may already be in QuickBooks, and the QuickBooks lock
      // freezes it. Fail closed: a lock check that errors counts as locked.
      const lock = await qboLock(cfg, { docId: existing }).catch(() =>
        NextResponse.json({ error: "Could not check whether this bill is in QuickBooks. Nothing was changed.", qboLocked: true }, { status: 502 }),
      );
      const replaceable = (status === "draft" || status === "pending") && !truncated && sameJob && !lock;

      if (!replaceDocId) {
        return NextResponse.json({
          previewed: false,
          wrote: false,
          alreadyExisted: true,
          docId: existing,
          ...summary,
          duplicateChanged: changed && !truncated,
          replaceable,
          comparison,
          message: truncated
            ? `${vendor.name} already has a bill numbered "${billNumber}" — nothing was created. ` +
              `That bill carries 100 lines or more, which is past what this page can read, so the ` +
              `amounts were NOT compared. Open it and check it against this invoice.`
            : changed
              ? `${vendor.name} already has a bill numbered "${billNumber}", but for a different ` +
                `amount — ${money(comparison.existing.total)} on file, ${money(comparison.incoming.total)} ` +
                `on this upload. Nothing was created yet.`
              : `${vendor.name} already has a bill numbered "${billNumber}" for the same amount — ` +
                `nothing was created. This invoice is already logged.`,
        });
      }

      // ---- 7c. replace the existing bill's lines with this upload's ---------
      // A split Sunset invoice (5c) is two documents; a replace rewrites one,
      // and would drop the returns. Refuse rather than lose them.
      if (returnLines.length) {
        return NextResponse.json(
          {
            error:
              "This Sunset invoice carries a return, which is filed as its own Credit. A replace " +
              "would rewrite only the purchases and drop the return. Nothing was changed. Revise " +
              "the bill and its Credit in JobTread.",
          },
          { status: 409 },
        );
      }
      if (lock) return lock;
      if (!replaceable) {
        const why = truncated
          ? `That bill carries 100 lines or more, past what this page can read, so a replace would ` +
            `leave behind the lines it could not see. Nothing was changed. Revise it in JobTread.`
          : !sameJob
            ? `That bill is on a different job than the one picked here, so its lines cannot be ` +
              `re-coded against this job's budget. Nothing was changed. Upload it under that job, ` +
              `or revise it in JobTread.`
            : `That bill is ${status} — its cost is already in the reports, and it may sit behind a ` +
              `client invoice. Nothing was changed. Set it back to draft in JobTread first, or ` +
              `revise it there.`;
        return NextResponse.json({ error: why }, { status: 409 });
      }
      // A draft/pending bill can still be in QuickBooks (pending is pushed on
      // approve), and a replace rewrites its lines — src/lib/qboLock.ts.
      const locked = await qboLock(cfg, { docId: existing });
      if (locked) return locked;

      // The scans this upload supersedes, read BEFORE anything is written: pdfs
      // and photos of the invoice. Their ids are the before-image of a delete,
      // so they are journalled with the lines.
      const staleFiles = prior.files.filter((f) =>
        /^(application\/pdf|image\/)/i.test(f.type ?? "") || /\.(pdf|jpe?g|png)$/i.test(f.name ?? ""),
      );

      const j = await openJournal("/api/add-bill", actor);
      await j.record([
        {
          action: "bill.lines.replace",
          entity: "bill",
          entityId: existing,
          docId: existing,
          jobId,
          // The before-image IS the snapshot CLAUDE.md requires of a path that
          // removes a line: every line's id, code and amount, as read a moment
          // before it stops existing.
          before: {
            net: existingSide.net,
            tax: existingSide.tax,
            lines: priorSplit.lines.map((l) => ({
              id: l.id,
              name: l.name ?? "",
              csi: l.costCode?.number ?? l.description ?? "",
              cost: Number(l.cost) || 0,
            })),
          },
          after: {
            net: incomingSide.net,
            tax: incomingSide.tax,
            lines: incomingSide.lines.map((l) => ({
              name: l.name,
              csi: l.csi,
              cost: l.amount,
            })),
          },
          beforeSource: "read",
          amount: delta,
          meta: {
            fileName: madeFile ? madeFile.name : (upload?.name ?? ""),
            source: "add-bill-replace",
            externalId: billNumber,
            removedFiles: staleFiles.map((f) => ({ id: f.id, name: f.name ?? "" })),
          },
        },
      ]);

      const rep = await replaceBillLines(cfg, {
        docId: existing,
        lines,
        deleteIds: priorSplit.lines.map((l) => l.id).filter(Boolean),
        taxAmount,
        salesTaxJobCostItemId: billArgs.salesTaxJobCostItemId,
      });
      // Stopped part-way: the row above says what was planned; this one says
      // what happened. No retry, no undo — the office fixes it by hand.
      if (rep.error) {
        const message = replaceStoppedMessage(rep, rep.taxAmount);
        await j.record([
          {
            action: "bill.lines.replace",
            entity: "bill",
            entityId: existing,
            docId: existing,
            jobId,
            outcome: "error",
            error: rep.error,
            meta: {
              source: "add-bill-replace",
              step: rep.step,
              created: rep.created,
              toCreate: rep.toCreate,
              deleted: rep.deleted,
              toDelete: rep.toDelete,
            },
          },
        ]);
        return NextResponse.json(
          {
            error: message,
            docId: existing,
            created: rep.created,
            deleted: rep.deleted,
            toCreate: rep.toCreate,
            toDelete: rep.toDelete,
          },
          { status: 502 },
        );
      }

      // The revised invoice REPLACES the scan on file, it does not join it. Two
      // PDFs on one bill misfile both: the mirror treats the FIRST pdf as the
      // primary, so the superseded scan keeps the canonical name in JobTread and
      // in Drive, and the revision sits beside it under whatever the phone
      // called it. Attach FIRST, detach after — a half-failure leaves the bill
      // holding both files, never neither.
      let fileAttached = true;
      try {
        const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1] || "bin";
        const name = madeFile
          ? madeFile.name
          : upload?.name && upload.name.includes(".")
            ? upload.name
            : `${billNumber}-revised.${ext}`;
        await attachFileToDocument(
          cfg,
          existing,
          madeFile ? madeFile.bytes : bytes,
          madeFile ? madeFile.mime : mime,
          name,
        );
      } catch (e) {
        fileAttached = false;
        warnings.push(
          `Lines were replaced but the file attach failed (${e instanceof Error ? e.message : "unknown"}) — ` +
            `attach it manually in JobTread.`,
        );
      }
      // Only the superseded SCANS go: a pdf or a photo is the invoice this
      // upload replaces. Anything else attached to the bill is somebody's extra
      // document and is not ours to remove. Skipped entirely when the new file
      // never landed — that would leave the bill with no invoice at all.
      if (fileAttached) {
        for (const f of staleFiles) {
          try {
            await deleteDocumentFile(cfg, f.id);
          } catch (e) {
            warnings.push(
              `Couldn't remove the superseded file "${f.name || f.id}" (${e instanceof Error ? e.message : "unknown"}) — ` +
                `delete it in JobTread so the bill carries one invoice.`,
            );
          }
        }
      }

      // The bill keeps its ORIGINAL number, issue date and billing month on
      // purpose: a revised invoice is the same purchase, and moving its date
      // would move it into another month's reports.
      warnings.push(
        `Replaced ${rep.deleted} line(s) with ${rep.created} from the revised invoice` +
          (fileAttached && staleFiles.length
            ? `, and the revised file replaced the ${staleFiles.length === 1 ? "one" : staleFiles.length} on file`
            : "") +
          `. The bill keeps its original number and ${prior.header.issueDate || "issue date"}.`,
      );
      const kickR = await kickJtSync();
      if (kickR === false) {
        warnings.push("The sheet/Drive sync kick didn't confirm — it'll sync on the next hourly run.");
      }

      return NextResponse.json({
        previewed: false,
        wrote: true,
        replaced: true,
        docId: existing,
        fileAttached,
        syncKicked: kickR === true,
        ...summary,
        comparison,
        warnings,
      });
    }

    // The operator asked to replace a bill that is no longer findable under this
    // number (renumbered or moved since they were shown it). Creating is still
    // what they wanted — this invoice's charges land — but say what happened.
    if (replaceDocId) {
      warnings.push(
        `The bill you chose to replace no longer carries the number "${billNumber}" — created a new ` +
          `bill instead of replacing it. Check ${replaceDocId} in JobTread for a duplicate.`,
      );
    }

    // ---- 8. create the draft bill, then attach the file ---------------------
    const { id: docId } = await createVendorBill(cfg, billArgs);
    if (
      saveAsVendorDefault &&
      !isSunset &&
      !isCredit &&
      (typedBillType === "Bill" || typedBillType === "Expense") &&
      typedBillType !== vendorDefault
    ) {
      try {
        await setVendorBillType(cfg, vendor.id, billType);
      } catch (e) {
        warnings.push(
          `Bill filed as ${billType}, but ${vendor.name}'s default type was not updated: ` +
            (e instanceof Error ? e.message : "unknown error"),
        );
      }
    }

    // The bill's own birth certificate: who captured it, from which vendor, for
    // how much, off which file. This is the row every later edit in the journal
    // hangs off.
    const j = await openJournal("/api/add-bill", actor);
    await j.record([
      {
        action: "bill.create",
        entity: "bill",
        entityId: docId,
        docId,
        jobId,
        after: {
          vendor: billArgs.vendorName ?? "",
          externalId: billArgs.externalId ?? "",
          issueDate: billArgs.issueDate ?? "",
          lines: billArgs.lines?.length ?? 0,
        },
        beforeSource: "none",
        amount: typeof summary.amount === "number" ? summary.amount : null,
        meta: {
          fileName: madeFile ? madeFile.name : (upload?.name ?? ""),
          source: folder ? "add-bill-folder" : madeFile ? "add-bill-no-invoice" : "add-bill",
        },
      },
    ]);

    const fileExt = mime === "application/pdf" ? "pdf" : mime.split("/")[1] || "bin";
    const attachTo = (targetId: string, fallbackBase: string) =>
      attachFileToDocument(
        cfg,
        targetId,
        madeFile ? madeFile.bytes : bytes,
        madeFile ? madeFile.mime : mime,
        madeFile
          ? madeFile.name
          : upload?.name && upload.name.includes(".")
            ? upload.name
            : `${fallbackBase}.${fileExt}`,
      );

    let fileAttached = true;
    try {
      await attachTo(docId, billNumber);
    } catch (e) {
      fileAttached = false;
      warnings.push(
        `Bill created but the file attach failed (${e instanceof Error ? e.message : "unknown"}) — ` +
          `attach it manually in JobTread.`,
      );
    }

    // The split-off returns (5c): their own Credit, with the same file.
    let creditDocId = "";
    if (returnLines.length) {
      try {
        const credit = await createSunsetCredit(cfg, {
          jobId,
          accountId: vendor.id,
          subject: billArgs.subject,
          externalId: billNumber,
          issueDate: dates.issueDate,
          jobLocationName: billArgs.jobLocationName,
          jobLocationAddress: billArgs.jobLocationAddress,
          lines: returnLines,
        });
        creditDocId = credit.id;
        await j.record([
          {
            action: "bill.create",
            entity: "bill",
            entityId: creditDocId,
            docId: creditDocId,
            jobId,
            after: { vendor: "Sunset Builders Supply", externalId: credit.externalId, lines: returnLines.length },
            beforeSource: "none",
            amount: returnLines.reduce((s, l) => s + (Number(l.unitCost) || 0) * (Number(l.quantity) || 0), 0),
            meta: { source: "sunset-return-split", splitFrom: docId },
          },
        ]);
        try {
          await attachTo(creditDocId, credit.externalId);
        } catch (e) {
          warnings.push(
            `The returns' Credit was created but its file attach failed (${
              e instanceof Error ? e.message : "unknown"
            }) — attach it in JobTread.`,
          );
        }
      } catch (e) {
        warnings.push(
          `The purchases were filed, but the returns' Credit was not (${
            e instanceof Error ? e.message : "unknown"
          }) — add the returns as a Credit in JobTread.`,
        );
      }
    }

    // ---- 9. nudge the Apps Script full sync (fire-and-forget, FAIL-SAFE) -----
    // Kick runFullJtSync so this new bill — and any vendor just added for it —
    // mirrors into the Expenditure sheet + Drive within ~1-2 min instead of
    // waiting up to an hour for the scheduled run. runFullJtSync now refreshes
    // Vendors BEFORE importing bills, so the backfilled row resolves the vendor
    // cleanly. This must NEVER affect the bill result: any error (missing env,
    // network, non-JSON) is swallowed — the hourly runFullJtSync is the backstop.
    // null = the bridge isn't configured at all, which is not worth warning about.
    const kick = await kickJtSync();
    const syncKicked = kick === true;
    if (kick === false) {
      warnings.push("Bill created, but the sheet/Drive sync kick didn't confirm — it'll sync on the next hourly run.");
    }

    return NextResponse.json({
      previewed: false,
      wrote: true,
      docId,
      creditDocId: creditDocId || undefined,
      fileAttached,
      syncKicked,
      ...summary,
      warnings,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
