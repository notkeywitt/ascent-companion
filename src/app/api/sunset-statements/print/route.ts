import { NextRequest, NextResponse } from "next/server";
import { contentDisposition, resolvePdfFileName } from "@/lib/pdfFileName";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { db, ensureDb } from "@/db";
import { sunsetStatements, type SunsetStatement } from "@/db/schema";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import { driveIdFromLink } from "@/lib/houseManual";
import { money } from "@/lib/money";
import { monthKeyLabel, statementMonthKey } from "@/lib/sunsetStatementMonth";
import { findStatementJobCredits, type StatementJobCredit } from "@/lib/jobtread";
import { getPaveConfig, hasGrant } from "@/lib/config";

/**
 * GET /api/sunset-statements/print?month=YYYY-MM — one PDF to print: a summary
 * page listing the month's statements (paid or not), then every statement PDF
 * in the same order. The page opens it in a new tab; the browser prints it.
 *
 * Read-only. Each statement PDF comes from Drive through the Apps Script
 * (getDriveFilePdf), as on the side pane. A PDF that cannot be read is named on
 * the summary page instead of failing the whole print.
 *
 * Under /api/sunset-statements, so the "payments" view gates it.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PDF_CONCURRENCY = 3;
const FETCH_PASSES = 3;
/** Stop fetching with room left to build the file inside maxDuration (300s). */
const FETCH_BUDGET_MS = 240_000;
const MIN_ATTEMPT_MS = 10_000;
const NO_PDF = "no PDF on file";

/** Helvetica speaks WinAnsi only; anything else would throw mid-draw. */
const ascii = (t: string) => String(t ?? "").replace(/[^\x20-\x7E]/g, "").trim();

const fit = (font: PDFFont, size: number, text: string, width: number) => {
  let t = ascii(text);
  while (t && font.widthOfTextAtSize(t, size) > width) t = t.slice(0, -1);
  return t;
};

const n = (v: string) => Number(v) || 0;

export async function GET(req: NextRequest) {
  const month = req.nextUrl.searchParams.get("month")?.trim() ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: "Pass ?month=YYYY-MM" }, { status: 400 });

  await ensureDb();
  const rows: SunsetStatement[] = (await db.select().from(sunsetStatements))
    .filter((r) => statementMonthKey(r.statementDate) === month)
    .sort((a, b) => (a.accountName || a.project).localeCompare(b.accountName || b.project) || a.expId.localeCompare(b.expId));
  if (rows.length === 0) return NextResponse.json({ error: `No statements for ${monthKeyLabel(month)}.` }, { status: 404 });


  // Fetch the statement PDFs, a few at a time. Apps Script answers slowly or
  // not at all now and then (a different statement each time), so a statement
  // that fails is tried again in a later pass, while the time budget lasts.
  const pdfs: (PDFDocument | null)[] = new Array(rows.length).fill(null);
  const why: string[] = new Array(rows.length).fill("");
  const startedAt = Date.now();
  const timeLeft = () => FETCH_BUDGET_MS - (Date.now() - startedAt);
  for (let pass = 1; pass <= FETCH_PASSES; pass++) {
    const todo = rows.map((_, i) => i).filter((i) => !pdfs[i] && why[i] !== NO_PDF);
    if (!todo.length || timeLeft() < MIN_ATTEMPT_MS) break;
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(PDF_CONCURRENCY, todo.length) }, async () => {
        while (next < todo.length && timeLeft() >= MIN_ATTEMPT_MS) {
          const i = todo[next++];
          const fileId = driveIdFromLink(rows[i].pdfUrl ?? "");
          if (!fileId) {
            why[i] = NO_PDF;
            continue;
          }
          try {
            const f = await callAppsScriptOrThrow<{ data: string }>(
              { action: "getDriveFilePdf", id: fileId },
              { timeoutMs: Math.min(60_000, timeLeft()) },
            );
            pdfs[i] = await PDFDocument.load(Buffer.from(f.data, "base64"), { ignoreEncryption: true });
          } catch (e) {
            why[i] = e instanceof Error ? e.message : "unknown error";
          }
        }
      }),
    );
  }

  // Each statement's credits on its jobs (88 60 00), for the summary. Best-effort:
  // a failed read leaves the credit lines off rather than failing the print.
  let credits = new Map<string, StatementJobCredit[]>();
  if (hasGrant()) {
    try {
      credits = await findStatementJobCredits(getPaveConfig(), rows.map((r) => r.expId));
    } catch {
      /* printed without the credit lines */
    }
  }

  const out = await PDFDocument.create();
  out.setTitle(`Sunset Statements ${monthKeyLabel(month)}`);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);

  // ---- Summary page(s): Letter, landscape-free, ~32 rows a page.
  const W = 612;
  const H = 792;
  const M = 40;
  const cols: { label: string; x: number; w: number; right?: boolean }[] = [
    { label: "Account", x: M, w: 150 },
    { label: "Acct #", x: M + 155, w: 45 },
    { label: "Job", x: M + 205, w: 95 },
    { label: "Date", x: M + 305, w: 55 },
    { label: "Total", x: M + 362, w: 58, right: true },
    { label: "Discount", x: M + 422, w: 48, right: true },
    { label: "Net", x: M + 472, w: 58, right: true },
  ];
  const statusX = M + 2;
  let page: PDFPage = out.addPage([W, H]);
  let y = H - M;
  const header = () => {
    page.drawText(`Sunset Statements - ${monthKeyLabel(month)}`, { x: M, y, size: 14, font: bold });
    y -= 16;
    page.drawText(`${rows.length} statement${rows.length === 1 ? "" : "s"}. Printed ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.`, {
      x: M,
      y,
      size: 9,
      font,
      color: rgb(0.35, 0.35, 0.35),
    });
    y -= 22;
    for (const c of cols) {
      const w = bold.widthOfTextAtSize(c.label, 8);
      page.drawText(c.label, { x: c.right ? c.x + c.w - w : c.x, y, size: 8, font: bold });
    }
    y -= 4;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
    y -= 12;
  };
  header();

  let total = 0;
  let net = 0;
  rows.forEach((r, i) => {
    if (y < M + 40) {
      page = out.addPage([W, H]);
      y = H - M;
      header();
    }
    const cells = [
      r.accountName || r.project || r.expId,
      r.statementNumber,
      r.project,
      r.statementDate,
      money(n(r.total)),
      n(r.discount) ? `-${money(n(r.discount))}` : "",
      money(n(r.net || r.total)),
    ];
    cols.forEach((c, k) => {
      const t = fit(font, 9, cells[k], c.w);
      const w = font.widthOfTextAtSize(t, 9);
      page.drawText(t, { x: c.right ? c.x + c.w - w : c.x, y, size: 9, font });
    });
    y -= 13;
    // A statement whose PDF did not come through is named, so the print is not short by surprise.
    if (!pdfs[i]) {
      const note = why[i] === NO_PDF ? "No PDF on file - not attached" : `PDF could not be read - not attached (${fit(font, 7.5, why[i] || "ran out of time", 330)})`;
      page.drawText(note, { x: statusX, y: y + 2, size: 7.5, font, color: rgb(0.7, 0.1, 0.1) });
      y -= 9;
    }
    // Credits: one line per job, in plain terms. Carried = what the credits hold
    // beyond the discount (a balance from an earlier statement).
    const cr = credits.get(r.expId) ?? [];
    if (cr.length) {
      const carried = Math.round((cr.reduce((t, c) => t + c.cost, 0) + n(r.discount)) * 100) / 100;
      const lines = [
        ...(Math.abs(carried) >= 0.005 ? [`Includes balance carried from prior statement ${money(carried)}`] : []),
        ...cr.map((c) => `Credit to ${c.jobName}: ${money(c.cost)}`),
      ];
      for (const l of lines) {
        if (y < M + 20) {
          page = out.addPage([W, H]);
          y = H - M;
          header();
        }
        page.drawText(fit(font, 7.5, l, W - 2 * M - 20), { x: M + 12, y: y + 2, size: 7.5, font, color: rgb(0.3, 0.3, 0.3) });
        y -= 9;
      }
    } else if (n(r.discount)) {
      page.drawText("No credits made yet", { x: M + 12, y: y + 2, size: 7.5, font, color: rgb(0.7, 0.1, 0.1) });
      y -= 9;
    }
    total += n(r.total);
    net += n(r.net || r.total);
  });
  y -= 2;
  page.drawLine({ start: { x: M, y: y + 8 }, end: { x: W - M, y: y + 8 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  const tot = [`Total ${money(total)}`, `Net ${money(net)}`].join("     ");
  page.drawText(tot, { x: W - M - bold.widthOfTextAtSize(tot, 9), y: y - 4, size: 9, font: bold });

  // ---- Then every statement, in the summary's order.
  for (const src of pdfs) {
    if (!src) continue;
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
  }

  const bytes = await out.save();
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDisposition(resolvePdfFileName([`Sunset Statements ${month}`]), false),
      "Cache-Control": "no-store",
    },
  });
}
