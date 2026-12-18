import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  attachFileToDocument,
  clearJobCostCaches,
  createLine,
  deleteDocumentFile,
  deleteLine,
  getBillDetail,
  updateLine,
} from "@/lib/jobtread";
import { runReplaceSteps } from "@/lib/jobtread/billIngestion";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";
import { qboLock } from "@/lib/qboLock";
import { kickJtSync } from "@/lib/appsScript";
import { planReplace } from "@/lib/replaceInvoice";

export const maxDuration = 120;

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);
const isScan = (f: { type?: string; name?: string }) =>
  /^(application\/pdf|image\/)/i.test(f.type ?? "") || /\.(pdf|jpe?g|png)$/i.test(f.name ?? "");

/**
 * WRITE — Replace Invoice: a subcontractor's updated invoice for a bill already
 * in JobTread. One save does three things, in this order:
 *
 *   1. The line changes from the pop-up: new lines first, then edits, then
 *      removals (runReplaceSteps), so a failure part-way leaves the bill
 *      over-counted, which is loud, never under-counted, which is silent.
 *      Line changes obey the QuickBooks lock (src/lib/qboLock.ts).
 *   2. The file: the new one is attached, THEN the old scans are detached, so
 *      a half-failure leaves the bill holding both, never neither. Same rule as
 *      the revised-invoice path in /api/add-bill.
 *   3. A nudge at the appscript sync. Its mirror sees the bill's attachment set
 *      change, trashes the old Drive copy, pulls the new one, and
 *      reconcileDriveFiling renames it (in Drive AND in JobTread) to the bill's
 *      standard name from its current code and amount. The hourly run does the
 *      same if the nudge does not land.
 *
 * The bill keeps its id, number, dates and status. multipart/form-data:
 * docId, file, changes = JSON { edits, deletes, adds } (planReplace).
 */
export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  if (!writesEnabled()) {
    return NextResponse.json({ error: "Writes are OFF (COMPANION_WRITES_ENABLED)." }, { status: 400 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }
  const docId = String(form.get("docId") ?? "").trim();
  const upload = form.get("file");
  if (!docId) return NextResponse.json({ error: "Missing docId." }, { status: 400 });
  if (!(upload instanceof File) || upload.size === 0) {
    return NextResponse.json({ error: "Choose the new invoice file." }, { status: 400 });
  }
  const mime = (upload.type || "").toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    return NextResponse.json({ error: "Upload a PDF, or a JPEG or PNG photo." }, { status: 400 });
  }
  if (upload.size > MAX_BYTES) {
    return NextResponse.json({ error: "File is larger than 15 MB." }, { status: 400 });
  }
  let changes: unknown;
  try {
    changes = JSON.parse(String(form.get("changes") ?? "{}"));
  } catch {
    return NextResponse.json({ error: "Could not read the line changes." }, { status: 400 });
  }

  const cfg = getPaveConfig();
  const detail = await getBillDetail(cfg, docId).catch(() => null);
  if (!detail?.header?.id) return NextResponse.json({ error: "That bill does not exist." }, { status: 404 });
  // getBillDetail reads at most 100 lines and does not page: past that, a line
  // the office never saw could sit under the edit. Refuse rather than guess.
  if (detail.lines.length >= 100) {
    return NextResponse.json(
      { error: "This bill has 100 lines or more, past what this page can read. Nothing was changed." },
      { status: 409 },
    );
  }
  const plan = planReplace(changes, detail.lines);
  if ("error" in plan) return NextResponse.json({ error: plan.error }, { status: 400 });
  const lineChange = plan.edits.length + plan.deletes.length + plan.adds.length > 0;
  if (lineChange) {
    const ids = [...plan.edits.map((e) => e.id), ...plan.deletes];
    const locked = await qboLock(cfg, ids.length ? { docId, costItemIds: ids, billOnly: true } : { docId, billOnly: true });
    if (locked) return locked;
  }

  const session = await auth().catch(() => null);
  const actor = {
    email: (session?.user?.email ?? "").trim().toLowerCase(),
    role: (session?.user as { role?: string } | undefined)?.role ?? "",
  };
  const j = await openJournal("/api/bill/replace-invoice", actor);
  const staleFiles = detail.files.filter(isScan);
  const removed = detail.lines.filter((l) => plan.deletes.includes(l.id));
  await j.record([
    {
      action: "bill.invoice.replace",
      entity: "bill",
      entityId: docId,
      docId,
      jobId: detail.jobId,
      // The before-image: every line this touches, as read a moment ago, and
      // the files it detaches.
      before: {
        lines: detail.lines
          .filter((l) => plan.deletes.includes(l.id) || plan.edits.some((e) => e.id === l.id))
          .map((l) => ({ id: l.id, name: l.name ?? "", quantity: l.quantity, unitCost: l.unitCost, cost: l.cost })),
        files: staleFiles.map((f) => ({ id: f.id, name: f.name ?? "" })),
      },
      after: { edits: plan.edits, adds: plan.adds, deletes: plan.deletes, fileName: upload.name },
      beforeSource: "read",
      // What the bill's total moves by: new lines, minus removed ones, plus
      // each edited line's new amount less its old one.
      amount:
        Math.round(
          (plan.adds.reduce((s, a) => s + a.quantity * a.unitCost, 0) -
            removed.reduce((s, l) => s + (Number(l.cost) || 0), 0) +
            plan.edits.reduce((s, e) => {
              const was = detail.lines.find((l) => l.id === e.id);
              const q = e.quantity ?? Number(was?.quantity ?? 1);
              const u = e.unitCost ?? Number(was?.unitCost ?? 0);
              return s + q * u - (Number(was?.cost) || 0);
            }, 0)) *
            100,
        ) / 100,
    },
  ]);

  // 1. Lines.
  if (lineChange) {
    const p = await runReplaceSteps(
      [
        ...plan.adds.map((a) => () => createLine(cfg, docId, a)),
        ...plan.edits.map(({ id, ...fields }) => () => updateLine(cfg, id, fields)),
      ],
      plan.deletes.map((id) => () => deleteLine(cfg, id)),
    );
    clearJobCostCaches();
    if (p.error) {
      await j.record([
        { action: "bill.invoice.replace", entity: "bill", entityId: docId, docId, outcome: "error", error: p.error, meta: { ...p } },
      ]);
      const done = p.step === "create" ? p.created : p.toCreate;
      return NextResponse.json(
        {
          error:
            `The save stopped part-way (${p.error}). ${done} of ${p.toCreate} new or changed line(s) and ` +
            `${p.deleted} of ${p.toDelete} removal(s) went through. The file was NOT replaced. ` +
            `Reopen the bill, check its lines, and try again.`,
        },
        { status: 502 },
      );
    }
  }

  // 2. The file. Keep the bill's current file name (the mirror's standard
  // name) so it reads right at once; the sync corrects the amount in it.
  const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
  const primary = staleFiles.find((f) => f.type === "application/pdf") ?? staleFiles[0];
  const name = primary?.name
    ? primary.name.replace(/\.[A-Za-z0-9]+$/, "") + "." + ext
    : upload.name || `invoice.${ext}`;
  const warnings: string[] = [];
  try {
    await attachFileToDocument(cfg, docId, Buffer.from(await upload.arrayBuffer()), mime, name);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown";
    await j.record([
      { action: "bill.invoice.replace", entity: "bill", entityId: docId, docId, outcome: "error", error: `attach: ${msg}` },
    ]);
    return NextResponse.json(
      {
        error:
          (lineChange ? "The lines were saved, but the new file " : "The new file ") +
          `could not be attached (${msg}). The old file is still on the bill. Try again.`,
      },
      { status: 502 },
    );
  }
  for (const f of staleFiles) {
    try {
      await deleteDocumentFile(cfg, f.id);
    } catch (e) {
      warnings.push(
        `Couldn't remove the old file "${f.name || f.id}" (${e instanceof Error ? e.message : "unknown"}). ` +
          `Delete it in JobTread so the bill carries one invoice.`,
      );
    }
  }

  // 3. Drive.
  const kicked = await kickJtSync();
  if (kicked === false) warnings.push("Drive will pick up the new file on the next hourly sync.");

  return NextResponse.json({ ok: true, warnings });
}
