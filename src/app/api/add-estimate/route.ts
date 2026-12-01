import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { SALES_TAX_CSI } from "@/lib/salesTax";
import {
  attachFileToDocument,
  clearJtRefCache,
  createVendorEstimate,
  findBillByExternalId,
  getJobBudget,
  getJobHeaderInfo,
  getVendors,
  type NewBillLine,
  type VendorRef,
} from "@/lib/jobtread";
import { CLAUDE_IMAGE_MIME, extractBillWithClaude } from "@/lib/claudeExtract";
import { companyDateParts, salesTaxAmount } from "@/lib/billing";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";

/**
 * Add Document → Estimate. A vendor's quote or proposal, read by the same
 * Claude engine as Add Bill, filed as a DRAFT Bid Request on the job (JobTread
 * has no vendor-estimate type; owner's call, 2026-11-30). Same steps as
 * /api/add-bill: the job is picked by hand, Claude reads vendor, number, lines
 * and codes them against the job's live budget, the totals check stops a
 * misread, the writes gate previews, the dedup fails closed, then create and
 * attach the file.
 *
 * Left out on purpose, because an estimate is not a cost: billing month, due
 * dates, Bill/Expense, Sunset handling, QuickBooks, the sheet/Drive sync kick
 * (nothing there reads bid requests), and replacing a revised one in place.
 *
 * multipart/form-data: file, jobId, externalId (the per-file "INV-xxxxxxxx"
 * token), vendorId (optional override), singleLine, acceptTotals.
 */
export const maxDuration = 300;

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set(["application/pdf", ...CLAUDE_IMAGE_MIME]);
const flag = (v: FormDataEntryValue | null) => /^(1|true|on|yes)$/i.test(String(v ?? "").trim());
const lineTotal = (l: NewBillLine) => (Number(l.unitCost) || 0) * (Number(l.quantity) || 0);

/**
 * The estimate's number in JobTread (externalId, ≤32 chars): "Q-" + the quote
 * number Claude read, or "Q-<Vendor><MMDDYY>-<tag>" when none is legible. The
 * prefix keeps it apart from bills: the dedup scans every document on the
 * vendor, and a vendor that invoices under its quote number would otherwise
 * have the bill refused as "already logged".
 */
function estimateNumber(read: string, vendorName: string, tag: string): string {
  const n = String(read ?? "").replace(/\s+/g, "");
  if (n) return ("Q-" + n).slice(0, 32);
  const p = companyDateParts(new Date());
  const date = [p.month, p.day].map((x) => String(x).padStart(2, "0")).join("") + String(p.year).slice(-2);
  const tail = `${date}-${tag}`;
  return ("Q-" + vendorName.replace(/[^A-Za-z0-9]/g, "").slice(0, Math.max(0, 30 - tail.length)) + tail).slice(0, 32);
}

function resolveVendor(extracted: string, vendors: VendorRef[]): VendorRef | null {
  const raw = extracted.trim();
  if (!raw) return null;
  const cleaned = raw.replace(/\s*NEW VENDOR\s*$/i, "").trim();
  const lc = cleaned.toLowerCase();
  const hit =
    vendors.find((v) => v.id === cleaned || v.id === raw) ??
    vendors.find((v) => v.name.trim().toLowerCase() === lc);
  if (hit) return hit;
  const contains = vendors.filter((v) => lc.length >= 4 && v.name.toLowerCase().includes(lc));
  return contains.length === 1 ? contains[0] : null;
}

export async function POST(req: NextRequest) {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }
  const file = form.get("file");
  const jobId = String(form.get("jobId") ?? "").trim();
  const token = String(form.get("externalId") ?? "").trim();
  const vendorOverride = String(form.get("vendorId") ?? "").trim();
  const singleLine = flag(form.get("singleLine"));
  const acceptTotals = flag(form.get("acceptTotals"));

  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
  if (!jobId) return NextResponse.json({ error: "Pick a job first." }, { status: 400 });
  if (!/^INV-[0-9a-f]{8}$/i.test(token)) {
    return NextResponse.json({ error: "Missing or malformed externalId." }, { status: 400 });
  }
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    return NextResponse.json({ error: `Unsupported file type "${mime}". Upload a PDF or photo.` }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "File is larger than 15 MB." }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());

  const cfg = getPaveConfig();
  const warnings: string[] = [];
  try {
    // ---- 1. context: the job's live budget codes + vendor accounts ---------
    const [budget, vendors, jobInfo] = await Promise.all([
      getJobBudget(cfg, jobId),
      getVendors(cfg),
      getJobHeaderInfo(cfg, jobId),
    ]);
    const codeToItem = new Map<string, { id: string; name: string }>();
    for (const b of budget) if (!codeToItem.has(b.number)) codeToItem.set(b.number, { id: b.id, name: b.name });

    // ---- 2. Claude reads the estimate (the bill reader; the fields match) ---
    const extracted = await extractBillWithClaude(
      bytes,
      mime,
      vendors,
      [...codeToItem.entries()].map(([number, v]) => ({ number, name: v.name })),
    );
    if (!extracted) {
      return NextResponse.json({ error: "Extraction failed — nothing was created. Try again." }, { status: 502 });
    }

    // ---- 3. vendor ----------------------------------------------------------
    let vendor: VendorRef | null = null;
    if (vendorOverride) {
      vendor = vendors.find((v) => v.id === vendorOverride) ?? null;
      if (!vendor) {
        clearJtRefCache(); // a vendor added a moment ago on this page
        vendor = (await getVendors(cfg)).find((v) => v.id === vendorOverride) ?? null;
      }
      if (!vendor) return NextResponse.json({ error: "Unknown vendorId override." }, { status: 400 });
    } else {
      vendor = resolveVendor(String(extracted.Vendor ?? ""), vendors);
    }
    if (!vendor) {
      return NextResponse.json(
        {
          vendorUnresolved: true,
          extractedVendor: String(extracted.Vendor ?? ""),
          message: "Couldn't match the vendor to a JobTread account. Pick one and resubmit (or add it as a new vendor).",
        },
        { status: 422 },
      );
    }

    const number = estimateNumber(String(extracted.InvoiceNumber ?? ""), vendor.name, token.replace(/^INV-/i, ""));
    if (!String(extracted.InvoiceNumber ?? "").trim()) {
      warnings.push(`No quote number was legible — numbered it "${number}". Edit it in JobTread if the vendor printed one.`);
    }
    const p = companyDateParts(new Date());
    const issueDate = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;

    // ---- 4. lines, coded against the budget (same rules as a bill) ---------
    const taxAmount = salesTaxAmount(extracted.Tax);
    let uncoded = 0;
    let lines: NewBillLine[] = (extracted.items ?? []).map((it) => {
      const csi = String(it.csi ?? "").trim();
      const target = csi ? codeToItem.get(csi) : undefined;
      if (csi && !target) uncoded++;
      const qn = parseFloat(String(it.quantity));
      const quantity = Number.isFinite(qn) ? qn : 1;
      const printed = Number(it.line_total);
      const extended = Number.isFinite(printed) && printed !== 0 ? printed : (Number(it.price) || 0) * quantity;
      return {
        name: String(it.description ?? "Line Item"),
        description: csi,
        unitCost: quantity !== 0 ? extended / quantity : extended,
        quantity,
        isTaxable: true,
        jobCostItemId: target?.id,
        costCode: csi || undefined,
      };
    });
    if (uncoded > 0) warnings.push(`${uncoded} line(s) had a cost code outside the job's budget — they are uncoded.`);
    if (lines.length === 0) {
      lines.push({ name: `${vendor.name} ${number} — Review Required`, unitCost: Number(extracted.Amount) || 0, quantity: 1, isTaxable: true });
      warnings.push("No line items extracted — created a single summary line.");
    }

    // ---- 4b. the lines must add up to the printed total --------------------
    const printedAmount = Number(extracted.Amount) || 0;
    const printedNet = printedAmount > 0 ? printedAmount - taxAmount : 0;
    const linesNet = lines.reduce((s, l) => s + lineTotal(l), 0);
    const tol = Math.max(0.05, Math.abs(printedNet) * 0.002);
    const mismatch = printedAmount > 0 && Math.abs(printedNet - linesNet) > tol;
    const preview = () =>
      lines.map((l) => ({ name: l.name, csi: l.costCode ?? "", coded: Boolean(l.jobCostItemId), unitCost: l.unitCost, quantity: l.quantity }));
    if (mismatch && !acceptTotals) {
      return NextResponse.json(
        {
          totalsMismatch: true,
          printedAmount,
          printedNet,
          linesNet,
          tax: taxAmount,
          delta: printedNet - linesNet,
          message:
            `The extracted line items total $${linesNet.toFixed(2)}, but the estimate before tax is ` +
            `$${printedNet.toFixed(2)} — off by $${(printedNet - linesNet).toFixed(2)}. ` +
            `A line was probably missed or misread. Check the estimate, then choose how to proceed.`,
          lines: preview(),
        },
        { status: 422 },
      );
    }
    if (mismatch) warnings.push(`Totals mismatch was accepted — lines $${linesNet.toFixed(2)} vs estimate $${printedNet.toFixed(2)}.`);
    if (singleLine && lines.length > 1) {
      const codes = [...new Set(lines.map((l) => l.costCode).filter(Boolean))];
      const one = codes.length === 1 ? (codes[0] as string) : undefined;
      lines = [
        {
          name: `${vendor.name} ${number} — ${lines.length} items (not itemized)`,
          description: one ?? "",
          unitCost: printedNet > 0 ? printedNet : linesNet,
          quantity: 1,
          isTaxable: true,
          jobCostItemId: one ? codeToItem.get(one)?.id : undefined,
          costCode: one,
        },
      ];
    }

    const codes = [...new Set(lines.map((l) => l.costCode).filter(Boolean))].join(", ");
    const summary = {
      kind: "estimate" as const,
      vendor: vendor.name,
      vendorId: vendor.id,
      amount: printedAmount || Math.round((linesNet + taxAmount) * 100) / 100,
      tax: taxAmount,
      lineCount: lines.length,
      codedLines: lines.filter((l) => l.jobCostItemId).length,
      issueDate,
      externalId: number,
      warnings,
    };

    // ---- 5. writes gate -----------------------------------------------------
    if (!writesEnabled()) {
      return NextResponse.json({
        previewed: true,
        wrote: false,
        message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). This is what WOULD be created.",
        ...summary,
        lines: preview(),
      });
    }

    // ---- 6. dedup — fail CLOSED ---------------------------------------------
    let existing: string | null;
    try {
      existing = await findBillByExternalId(cfg, vendor.id, number);
    } catch {
      return NextResponse.json(
        { error: "Couldn't check whether this estimate is already in JobTread — not creating, to avoid a duplicate. Try again in a moment." },
        { status: 502 },
      );
    }
    const jtUrl = (id: string) => `https://app.jobtread.com/jobs/${jobId}/documents/${id}`;
    if (existing) {
      return NextResponse.json({
        previewed: false,
        wrote: false,
        alreadyExisted: true,
        docId: existing,
        jtUrl: jtUrl(existing),
        ...summary,
        message: `${vendor.name} already has an estimate numbered "${number}" — nothing was created.`,
      });
    }

    // ---- 7. create the draft Bid Request, journal it, attach the file ------
    const { id: docId } = await createVendorEstimate(cfg, {
      jobId,
      accountId: vendor.id,
      vendorName: vendor.name,
      subject: `${jobInfo.name} - ${vendor.name} estimate${codes ? ` - ${codes}` : ""}`.slice(0, 128),
      externalId: number,
      issueDate,
      taxAmount,
      salesTaxJobCostItemId: codeToItem.get(SALES_TAX_CSI)?.id,
      jobLocationName: jobInfo.name || undefined,
      jobLocationAddress: jobInfo.address || undefined,
      lines,
    });
    const session = await auth().catch(() => null);
    const j = await openJournal("/api/add-estimate", {
      email: (session?.user?.email ?? "").trim().toLowerCase(),
      role: (session?.user as { role?: string } | undefined)?.role ?? "",
    });
    await j.record([
      {
        action: "estimate.create",
        entity: "estimate",
        entityId: docId,
        docId,
        jobId,
        after: { vendor: vendor.name, externalId: number, issueDate, lines: lines.length },
        beforeSource: "none",
        amount: summary.amount,
        meta: { fileName: file.name, source: "add-estimate" },
      },
    ]);

    let fileAttached = true;
    try {
      const ext = mime === "application/pdf" ? "pdf" : mime.split("/")[1] || "bin";
      await attachFileToDocument(cfg, docId, bytes, mime, file.name.includes(".") ? file.name : `${number}.${ext}`);
    } catch (e) {
      fileAttached = false;
      warnings.push(`Estimate created but the file attach failed (${e instanceof Error ? e.message : "unknown"}) — attach it in JobTread.`);
    }

    return NextResponse.json({ previewed: false, wrote: true, docId, jtUrl: jtUrl(docId), fileAttached, ...summary, warnings });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
