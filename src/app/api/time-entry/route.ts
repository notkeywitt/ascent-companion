import { NextRequest, NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { refileLaborReportAfterWrite, ymOfJtInstant } from "@/lib/laborReport";
import {
  clearJobCostCaches,
  getJobBudget,
  getTimeEntryJournalSnapshot,
  orgLocalToJtIso,
  updateTimeEntry,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { diffFields, openJournal } from "@/lib/financialJournal";
import { entryForRole } from "@/lib/payRates";

/**
 * ONE time entry, edited in place — the write behind Tracking Sheets'
 * "Time & labor" panel.
 *
 * Labor Review's POST (/api/labor-review) recodes a BATCH of entries and edits
 * nothing else: it is the staged-then-synced twin of the bill board, so it only
 * ever sends `costItemId`. This route is the other shape — the office has one
 * entry open and is fixing what's wrong with it (wrong code, wrong day, wrong
 * hours, wrong job), so it writes that entry immediately and completely, the
 * same way the coding card's structural edits (combine, buyback, delete) write
 * rather than stage. Keeping them apart is deliberate: neither route has to
 * grow a mode flag, and Labor Review's staged math stays untouched.
 *
 * GET  ?jobId=…            → that job's budget leaves, so the panel can offer
 *                            legal cost codes for a job it is MOVING an entry
 *                            to (cost items are per-job — the board's own
 *                            budget is no use for another job).
 * POST { id, … }           → apply the edit.
 *
 * WALL CLOCKS IN, INSTANTS OUT. The panel sends `date` + `startTime` + `endTime`
 * as the org's local wall clock, because that is what the crew and the office
 * both read off JobTread's screen. orgLocalToJtIso() converts at this boundary —
 * sending a bare wall clock to the API lands the entry 7 hours early (see the
 * timestamp note in lib/jobtread.ts).
 *
 * THE APPROVAL MARK rides the same route. `isApproved` is a field on
 * updateTimeEntry, so "Approve time" is this POST with nothing but the id and
 * the flag — the panel sends it alone rather than folding it into Save, so a
 * press that approves the hours can never also rewrite them.
 *
 * THE LABOR RATE rides it too, and is the one field with its own ROLE check:
 * `type` is the pay type, and writing it recomputes the entry's cost (probed
 * 2026-09-08 — see updateTimeEntry). This route sits on the Tracking Sheets
 * gate, which leads can hold; rates live behind the office-only "labor-rates"
 * view everywhere else, so the field is refused for anyone below office here.
 *
 * ALL THREE EDIT WRITES ARE PROBE-CONFIRMED (2026-08-25, see the note on
 * updateTimeEntry in lib/jobtread.ts): a recode leaves the money alone, a
 * re-time makes JobTread recompute minutes and therefore cost, and a job move
 * is only legal WITH a cost item on the target job — `jobId` alone comes back
 * 400 "A job & cost item are required for this time entry". The guard below
 * refuses that pairing before the write rather than relaying JobTread's wording.
 */

export async function GET(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim();
  if (!jobId) return NextResponse.json({ error: "Pass jobId" }, { status: 400 });
  try {
    const budget = await getJobBudget(getPaveConfig(), jobId);
    return NextResponse.json({ jobId, budget });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unknown error" },
      { status: 502 },
    );
  }
}

interface EditBody {
  id?: string;
  /** The budget leaf to code the entry to. Required when `jobId` moves. */
  costItemId?: string;
  /** Move the entry to another job. Cost items are per-job, so it never travels alone. */
  jobId?: string;
  /** Org-local "YYYY-MM-DD". */
  date?: string;
  /** Org-local "HH:MM". */
  startTime?: string;
  /** Org-local "HH:MM"; may be on the NEXT day, which is inferred from the start. */
  endTime?: string;
  notes?: string;
  /** The payroll approval mark. Sent alone by the panel's "Approve time". */
  isApproved?: boolean;
  /**
   * The pay-type NAME — the labor rate. Writing it RE-RATES the entry (cost =
   * minutes × that type's rate), so it is office/admin only, matching the
   * "labor-rates" view that owns rates everywhere else.
   */
  type?: string;
}

// The answer is quick; the detached Labor Report refile (after()) waits a minute
// and then files the month, and the function must live that long.
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: EditBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const id = body.id?.trim();
  if (!id) return NextResponse.json({ error: "Pass the time entry id" }, { status: 400 });

  const fields: {
    startedAt?: string;
    endedAt?: string;
    costItemId?: string;
    jobId?: string;
    notes?: string;
    isApproved?: boolean;
    type?: string;
  } = {};

  // ---- the timestamps ----
  // A date change alone still rewrites BOTH ends: the entry keeps the hours it
  // has, moved to the new day. So the panel always sends the whole triple and
  // this only has to convert it.
  const date = body.date?.trim();
  const startTime = body.startTime?.trim();
  const endTime = body.endTime?.trim();
  if (date || startTime || endTime) {
    if (!date || !startTime) {
      return NextResponse.json(
        { error: "A time change needs both a date and a start time." },
        { status: 400 },
      );
    }
    const startedAt = orgLocalToJtIso(`${date}T${startTime}:00`);
    if (!startedAt) {
      return NextResponse.json({ error: `Unreadable start: ${date} ${startTime}` }, { status: 400 });
    }
    fields.startedAt = startedAt;
    if (endTime) {
      // An overnight shift ends at a clock time EARLIER than it started, on the
      // next day. Rolling the date forward is the only reading that isn't a
      // negative shift, so take it rather than rejecting the edit.
      const sameDay = orgLocalToJtIso(`${date}T${endTime}:00`);
      if (!sameDay) {
        return NextResponse.json({ error: `Unreadable end: ${date} ${endTime}` }, { status: 400 });
      }
      const next = new Date(`${date}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      fields.endedAt =
        Date.parse(sameDay) > Date.parse(startedAt)
          ? sameDay
          : orgLocalToJtIso(`${next.toISOString().slice(0, 10)}T${endTime}:00`);
    }
  }

  // ---- coding + job ----
  const jobId = body.jobId?.trim();
  const costItemId = body.costItemId?.trim();
  if (jobId && !costItemId) {
    return NextResponse.json(
      { error: "Moving an entry to another job needs a cost code on that job." },
      { status: 400 },
    );
  }
  if (jobId) {
    // Cost items are per-job, so a leaf from the OLD job would either be
    // rejected or strand the entry. Check the pair before writing rather than
    // finding out from JobTread's error text.
    const leaves = await getJobBudget(getPaveConfig(), jobId);
    if (!leaves.some((b) => b.id === costItemId)) {
      return NextResponse.json(
        { error: "That cost code doesn't belong to the job you're moving the entry to." },
        { status: 400 },
      );
    }
    fields.jobId = jobId;
  }
  if (costItemId) fields.costItemId = costItemId;
  if (typeof body.notes === "string") fields.notes = body.notes;

  // ---- the labor rate ----
  // The route rides the Tracking Sheets gate, which reaches further down the
  // roles than rates do (/labor-rates is office/admin). A lead may fix a day,
  // an hour or a cost code; changing what an hour is PAID at is the office's.
  // The panel hides the control for them; this is the half that can't be
  // bypassed by posting the field directly.
  const payType = body.type?.trim();
  if (payType) {
    const role = ((await auth())?.user as { role?: string } | undefined)?.role ?? "";
    if (role !== "admin" && role !== "office") {
      return NextResponse.json(
        { error: "Changing the labor rate on an entry is office-only." },
        { status: 403 },
      );
    }
    fields.type = payType;
  }

  // ---- the approval mark ----
  // The panel sends this on its own, so it is a write in its own right and not
  // a rider on an edit. A recode leaves it untouched (probe-confirmed), which
  // is why approving is a separate press rather than a side effect of Save.
  if (typeof body.isApproved === "boolean") fields.isApproved = body.isApproved;

  if (Object.keys(fields).length === 0) {
    return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
  }

  if (!writesEnabled()) {
    return NextResponse.json({
      previewed: true,
      wrote: false,
      message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). Nothing was sent to JobTread.",
      fields,
    });
  }

  // Attribution comes from the session, never the body — same rule as /api/code
  // — and it is now RECORDED rather than merely checked: this route rewrites a
  // labor cost in place, and JobTread keeps no history of the change.
  const session = await auth();
  const cfg = getPaveConfig();
  const j = await openJournal("/api/time-entry", {
    email: (session?.user?.email ?? "").trim().toLowerCase(),
    role: (session?.user as { role?: string } | undefined)?.role ?? "",
  });
  const prior = await getTimeEntryJournalSnapshot(cfg, id);
  const base = {
    action: "time-entry.update",
    entity: "time-entry",
    entityId: id,
    jobId: prior?.jobId ?? jobId ?? "",
    beforeSource: (prior ? "read" : "none") as "read" | "none",
    amount: prior?.cost ?? null,
    meta: { employee: prior?.userName ?? "", priorCode: prior?.code ?? "" },
  };
  // The snapshot's field names differ from the mutation's (`costItemId` vs the
  // entry's `costItem`), so the before-map is mapped onto the written names —
  // otherwise every field would read as a change from nothing.
  const priorAsWritten = prior
    ? {
        jobId: prior.jobId,
        costItemId: prior.costItemId,
        startedAt: prior.startedAt,
        endedAt: prior.endedAt,
        notes: prior.notes,
        isApproved: prior.isApproved,
        type: prior.type,
      }
    : undefined;

  try {
    const res = await updateTimeEntry(cfg, id, fields);
    // Hours and dollars moved between cost codes — and possibly between jobs —
    // so every cached per-code total is stale, on this board and Labor Review's.
    clearJobCostCaches();
    await j.record(diffFields(priorAsWritten, { ...fields }, base));
    // The month's Labor Report mirrors JobTread, so refile it — both the month
    // the entry was in and the one it moved to — after the answer is sent,
    // debounced across a burst of edits (src/lib/laborReport.ts).
    after(() =>
      refileLaborReportAfterWrite(
        [ymOfJtInstant(prior?.startedAt), ymOfJtInstant(fields.startedAt)],
        session?.user?.email ?? "",
      ),
    );
    // The answer carries the new rate and cost: office information.
    return NextResponse.json({
      previewed: false,
      wrote: true,
      entry: entryForRole(res, (session?.user as { role?: string } | undefined)?.role),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    await j.record(
      diffFields(priorAsWritten, { ...fields }, base).map((ev) => ({
        ...ev,
        outcome: "error" as const,
        error: message,
      })),
    );
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
