import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { requireOfficeLeadOrAdmin } from "@/lib/officeOnly";
import { asColumns, asSetup, guessLayout, importState, parseSheetUrl } from "@/lib/punchSheet";
import { insertSheet, listSheets, newItemId, readSheet } from "@/lib/punchSheetStore";

/**
 * Imported punch lists (src/lib/punchSheet.ts) — the list of them, and a new one.
 *
 *   GET                                   → { sheets }  every imported list with its counts
 *   POST { action: "preview", url }       → { title, sheetTitle, gid, sheets, columns, setup, rows }
 *                                            reads the sheet, guesses the layout; saves nothing
 *   POST { action: "import", url, gid, title, jobId, jobName, columns, setup }
 *                                         → { id }  copies the sheet's values into the app
 *
 * POST is office, lead or admin. Reads the linked Google Sheet through Apps
 * Script (getPunchSheet). Writes the companion DB only. Gated by "punch-list".
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json({ sheets: await listSheets() });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

const JOB_ID = /^[A-Za-z0-9]{6,32}$/;

export async function POST(req: NextRequest) {
  const denied = await requireOfficeLeadOrAdmin();
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const link = parseSheetUrl(String(body.url ?? ""));
  if (!link) return NextResponse.json({ error: "Paste the Google Sheet's link." }, { status: 400 });
  const gid = String(body.gid ?? link.gid ?? "").trim();
  if (gid && !/^\d+$/.test(gid)) return NextResponse.json({ error: "Pick a tab." }, { status: 400 });

  let read;
  try {
    read = await readSheet(link.spreadsheetId, gid);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }

  if (body.action === "preview") {
    const { columns, setup } = guessLayout(read);
    return NextResponse.json({
      title: read.title,
      sheetTitle: read.sheetTitle,
      url: read.url,
      gid: String(read.gid),
      sheets: read.sheets.map((t) => ({ gid: String(t.gid), title: t.title })),
      columns,
      setup,
      rows: read.values.slice(0, 40),
      itemCount: read.values.slice(setup.headerRow).filter((r) => r.some((v) => v.trim())).length,
    });
  }

  if (body.action !== "import") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const columns = asColumns(body.columns);
  const setup = columns && asSetup(body.setup, columns.length);
  if (!columns || !setup) return NextResponse.json({ error: "Send the columns." }, { status: 400 });
  const jobId = String(body.jobId ?? "").trim();
  if (jobId && !JOB_ID.test(jobId)) return NextResponse.json({ error: "Pick a job." }, { status: 400 });
  const title = String(body.title ?? "").trim().slice(0, 200) || read.title;

  const session = await auth();
  const by = session?.user?.email ?? "";
  const at = new Date().toISOString();
  const id = newItemId();
  const state = importState(read, columns, setup, by, at, newItemId);
  await insertSheet({
    id,
    jobId,
    jobName: String(body.jobName ?? "").trim().slice(0, 200),
    title,
    spreadsheetId: link.spreadsheetId,
    gid: String(read.gid),
    sheetTitle: read.sheetTitle,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${link.spreadsheetId}/edit#gid=${read.gid}`,
    value: JSON.stringify(state),
    createdAt: at,
    createdBy: by,
    updatedAt: at,
    updatedBy: by,
  });
  return NextResponse.json({ id });
}
