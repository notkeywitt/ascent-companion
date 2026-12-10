import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { clearJobCostCaches, updateLine } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { recordCoding } from "@/lib/usage";
import { openJournal } from "@/lib/financialJournal";
import { isCodingOnly, isRecodeOnly, type RecodeEntry } from "@/lib/billLineMath";
import { holdsView } from "@/lib/apiAuth";
import { leavesOffJob, linesOffDocument, qboLock } from "@/lib/qboLock";
import { db, ensureDb } from "@/db";
import { savedBills } from "@/db/schema";

interface Change {
  costItemId: string;
  name?: string;
  jobCostItemId?: string;
  quantity?: number;
  unitCost?: number;
  description?: string;
}

const hasEdit = (c: Change) =>
  c.costItemId &&
  (c.name !== undefined ||
    c.jobCostItemId !== undefined ||
    c.quantity !== undefined ||
    c.unitCost !== undefined ||
    c.description !== undefined);

/**
 * Phase B — save bill-line edits (coding / quantity / unitCost) to JobTread.
 * DISABLED BY DEFAULT: unless COMPANION_WRITES_ENABLED=true, this writes nothing
 * and returns a preview of what *would* change.
 */
export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: { changes?: Change[]; docId?: string; codingLog?: RecodeEntry[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (body.changes !== undefined && !Array.isArray(body.changes)) {
    return NextResponse.json({ error: "changes must be a list." }, { status: 400 });
  }
  const changes = (body.changes ?? []).filter((c) => c && typeof c === "object" && hasEdit(c));
  if (changes.length === 0) {
    return NextResponse.json({ error: "No line edits provided" }, { status: 400 });
  }
  // A lead holds this route ("recode") but not "bill-manage": cost codes only,
  // never a line's name, quantity or cost (owner, 2026-11-28).
  if (!changes.every(isCodingOnly) && !(await holdsView("bill-manage"))) {
    return NextResponse.json(
      { error: "You can change cost codes only. Ask the office to change a line's name, quantity or cost." },
      { status: 403 },
    );
  }

  if (!writesEnabled()) {
    return NextResponse.json({
      previewed: true,
      wrote: false,
      message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). Nothing was sent to JobTread.",
      changes,
    });
  }

  // Attribute this coding save to the signed-in user (from the session, never
  // the body) — used for the savedBy marker and the Admin → Activity log below.
  const session = await auth();
  const email = (session?.user?.email ?? "").trim().toLowerCase();

  const cfg = getPaveConfig();
  // The save names ONE bill, and the lock below checks that bill. So docId is
  // required, and every line in the save must sit on it: a line from another
  // bill would skip that bill's lock. Read failure = refuse (fail closed).
  const docId = (body.docId ?? "").trim();
  if (!docId) return NextResponse.json({ error: "docId is required." }, { status: 400 });
  const stray = await linesOffDocument(cfg, docId, changes.map((c) => c.costItemId));
  if (stray === null) {
    return NextResponse.json({ error: "Could not read this bill's lines, so nothing was saved. Try again." }, { status: 502 });
  }
  if (stray.length) {
    return NextResponse.json({ error: `These lines are not on this bill: ${stray.join(", ")}. Nothing was saved.` }, { status: 400 });
  }
  // Every new cost code must be a cost item of THIS bill's job. Without it, a
  // re-code could move a line's cost onto another job's budget. Fail closed.
  const leaves = changes.map((c) => String(c.jobCostItemId ?? "")).filter(Boolean);
  const offJob = await leavesOffJob(cfg, { docId }, leaves);
  if (offJob === null) {
    return NextResponse.json({ error: "Could not read this job's cost codes, so nothing was saved. Try again." }, { status: 502 });
  }
  if (offJob.length) {
    return NextResponse.json(
      { error: `These cost codes are not on this bill's job: ${offJob.join(", ")}. Nothing was saved.` },
      { status: 400 },
    );
  }
  // Frozen once it is in QuickBooks — see src/lib/qboLock.ts — EXCEPT for a
  // pure re-code. Moving a line to another cost code moves no money, and
  // JobTread itself allows it in any status; QuickBooks holds the amount, not
  // the code (owner, 2026-09-11). One cost/content edit anywhere in the save
  // re-arms the lock for the whole save.
  if (!changes.every(isRecodeOnly)) {
    const locked = await qboLock(cfg, { docId });
    if (locked) return locked;
  }
  const results: { costItemId: string; ok: boolean; error?: string }[] = [];
  // One journal for the whole save, so every line edited by this tap shares a
  // requestId and reads back as ONE action.
  //
  // `before` here is the browser's own diff (`codingLog`), so `beforeSource` is
  // "client" — useful, not evidence. Reading each line's prior value live would
  // be one extra JobTread round trip PER LINE on a save that routinely carries
  // twenty, which is why the honest label is preferred over the slow read. The
  // single-record routes (tax, status, issue date, delete) all read live.
  const j = await openJournal("/api/code", { email, role: (session?.user as { role?: string })?.role ?? "" });
  // The prior code, keyed by line id. Two lines can share a name, so the name
  // is only the fallback for a log sent by an older browser tab without ids.
  const priorById = new Map<string, string>();
  const priorByName = new Map<string, string>();
  for (const entry of body.codingLog ?? []) {
    const from = String(entry?.from ?? "");
    if (entry?.costItemId) priorById.set(String(entry.costItemId), from);
    else if (entry?.line) priorByName.set(String(entry.line), from);
  }
  const priorOf = (c: Change) => priorById.get(c.costItemId) ?? (c.name ? priorByName.get(c.name) : undefined);
  for (const c of changes) {
    const line = {
      name: c.name,
      jobCostItemId: c.jobCostItemId,
      quantity: c.quantity,
      unitCost: c.unitCost,
      description: c.description,
    };
    const extended =
      typeof c.quantity === "number" && typeof c.unitCost === "number"
        ? Math.round(c.quantity * c.unitCost * 100) / 100
        : null;
    try {
      await updateLine(cfg, c.costItemId, line);
      results.push({ costItemId: c.costItemId, ok: true });
      const before = priorOf(c);
      await j.record([
        {
          action: "line.update",
          entity: "line",
          entityId: c.costItemId,
          docId,
          field: "",
          before,
          after: line,
          beforeSource: before !== undefined ? "client" : "none",
          amount: extended,
        },
      ]);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unknown error";
      results.push({ costItemId: c.costItemId, ok: false, error: message });
      await j.record([
        {
          action: "line.update",
          entity: "line",
          entityId: c.costItemId,
          docId,
          after: line,
          beforeSource: "none",
          amount: extended,
          outcome: "error",
          error: message,
        },
      ]);
    }
  }

  // Re-coding or re-pricing a line on a non-draft bill moves cost between codes,
  // so the job's cached cost-to-complete is now stale.
  if (results.some((r) => r.ok)) clearJobCostCaches();

  // Mark this bill as "saved" (Save clicked + at least one line written) so the
  // coding queue can flag bills the office has already worked, and log the
  // coding change to the Admin → Activity feed. Both best-effort — a DB hiccup
  // here must never fail the save itself.
  if (results.some((r) => r.ok)) {
    try {
      await ensureDb();
      const now = new Date().toISOString();
      await db
        .insert(savedBills)
        .values({ docId, savedAt: now, savedBy: email })
        .onConflictDoUpdate({ target: savedBills.docId, set: { savedAt: now, savedBy: email } });
    } catch {
      /* indicator is best-effort */
    }
    // Append-only activity log (never blocks the response — recordCoding
    // swallows its own errors). codingLog is the client's diff of which lines
    // actually changed cost code (the whole-bill push can't reveal that server-
    // side); recordCoding sanitizes it before storing.
    void recordCoding(email, docId, body.codingLog);
  }

  // A half-failed save must not read as a clean one. `ok` is true only when
  // every line landed; `failed` counts the rest, and `error` names them.
  const failed = results.filter((r) => !r.ok);
  return NextResponse.json({
    previewed: false,
    wrote: results.length > failed.length,
    ok: failed.length === 0,
    failed: failed.length,
    ...(failed.length
      ? { error: `${failed.length} of ${results.length} lines did not save: ${failed.map((r) => r.error).join("; ")}` }
      : {}),
    results,
  });
}
