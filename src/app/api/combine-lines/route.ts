import { NextRequest, NextResponse } from "next/server";
import { clearJobCostCaches, combineLines, getLineJournalSnapshot } from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";
import { qboLock } from "@/lib/qboLock";

interface Body {
  docId?: string;
  keepId?: string;
  deleteIds?: string[];
  name?: string;
  extendedCost?: number;
  jobCostItemId?: string;
  description?: string;
}

/**
 * Combine several of a bill's lines that share a cost code into one (keeps one
 * cost item, sums the amounts, concatenates the descriptions, deletes the rest).
 * DISABLED BY DEFAULT: unless COMPANION_WRITES_ENABLED=true this writes nothing
 * and returns a preview, matching /api/code and /api/add-line.
 */
export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const docId = (body.docId ?? "").trim();
  const keepId = (body.keepId ?? "").trim();
  const deleteIds = (body.deleteIds ?? []).map((s) => String(s).trim()).filter(Boolean);
  if (!docId || !keepId || deleteIds.length === 0) {
    return NextResponse.json(
      { error: "docId, keepId, and at least one deleteId are required." },
      { status: 400 },
    );
  }
  if (typeof body.extendedCost !== "number" || !Number.isFinite(body.extendedCost)) {
    return NextResponse.json({ error: "extendedCost (number) is required." }, { status: 400 });
  }

  if (!writesEnabled()) {
    return NextResponse.json({
      previewed: true,
      wrote: false,
      message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). Nothing was combined in JobTread.",
    });
  }

  const cfg = getPaveConfig();
  // Every line kept or deleted must sit on docId, and docId is frozen once it
  // is in QuickBooks — see src/lib/qboLock.ts.
  const locked = await qboLock(cfg, { docId, costItemIds: [keepId, ...deleteIds], billOnly: true });
  if (locked) return locked;
  const j = await openJournal("/api/combine-lines");
  // Combining DELETES lines, so each one that is about to go is snapshotted
  // first — same rule as /api/delete-line. Read in parallel; a failed read
  // costs a before-value, never the write.
  const doomed = await Promise.all(
    deleteIds.map(async (id) => ({ id, prior: await getLineJournalSnapshot(cfg, id) })),
  );
  const combineEvents = () => [
    {
      action: "line.combine",
      entity: "line",
      entityId: keepId,
      docId,
      jobId: doomed.find((d) => d.prior?.jobId)?.prior?.jobId ?? "",
      after: { name: body.name ?? "Line item", extendedCost: body.extendedCost },
      beforeSource: "none" as const,
      amount: body.extendedCost as number,
      meta: { absorbed: deleteIds.length },
    },
    ...doomed.map((d) => ({
      action: "line.delete",
      entity: "line",
      entityId: d.id,
      docId,
      jobId: d.prior?.jobId ?? "",
      before: d.prior ?? undefined,
      beforeSource: (d.prior ? "read" : "none") as "read" | "none",
      amount: d.prior?.cost ?? null,
      meta: { via: "combine", keptId: keepId },
    })),
  ];
  try {
    const { keptId, deleted, failedDeletes } = await combineLines(cfg, {
      docId,
      keepId,
      deleteIds,
      name: body.name ?? "Line item",
      extendedCost: body.extendedCost,
      jobCostItemId: body.jobCostItemId || undefined,
      description: body.description,
    });
    clearJobCostCaches(); // merging lines re-spreads cost across codes
    const failedById = new Map(failedDeletes.map((f) => [f.id, f.error]));
    await j.record(
      combineEvents().map((ev) =>
        ev.action === "line.delete" && failedById.has(ev.entityId)
          ? { ...ev, outcome: "error" as const, error: failedById.get(ev.entityId) }
          : ev,
      ),
    );
    // A line that would not delete still counts next to the combined total.
    const warning = failedDeletes.length
      ? `Combined, but ${failedDeletes.length} of ${deleteIds.length} merged line(s) could not be removed, so they ` +
        `count twice next to the combined line. Delete them by hand: ${failedDeletes.map((f) => f.id).join(", ")}.`
      : undefined;
    return NextResponse.json({ previewed: false, wrote: true, keptId, deleted, failedDeletes, warning });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    await j.record(
      combineEvents().map((ev) => ({ ...ev, outcome: "error" as const, error: message })),
    );
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
