import { NextRequest, NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { refileLaborReportAfterWrite } from "@/lib/laborReport";
import {
  clearJobCostCaches,
  createTimeEntry,
  getJobBudget,
  getOrgTimeEntryTypeNames,
  getOrgUsers,
  getTimeEntryJournalSnapshot,
  getUserTimeEntries,
  jtIsoToOrgLocal,
  orgLocalToJtIso,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { openJournal } from "@/lib/financialJournal";
import { canSeePayRates, rosterForRole } from "@/lib/payRates";
import { clockPayType } from "@/lib/payTypeMatch";
import { listClockPayTypeRules } from "@/lib/payTypeRules";
import { clockOf, overlappingEntry } from "@/lib/timeProblems";

/**
 * A NEW time entry, logged for somebody else — the write behind Tracking
 * Sheets' "Add time" dialog.
 *
 * The office half of /api/employee-time's POST. That route is the crew's own
 * page: it attributes the entry to the signed-in person, reserves an auditable
 * "Time Entries" sheet row (with photos) before it touches JobTread, and rides
 * the Field gate. This one is the office fixing the month's labor while it
 * codes the month's bills — one employee at a time, no photos, no sheet row —
 * and it sits under /api/time-entry so it rides the SAME Tracking Sheets gate
 * as the panel that edits an entry (see views.ts). The two never share a body
 * shape, so they stay apart rather than growing a mode flag.
 *
 * WALL CLOCKS IN, INSTANTS OUT — same rule as the sibling POST: the dialog
 * sends the org's local wall clock and orgLocalToJtIso() converts here. A bare
 * wall clock lands the entry 7 hours early.
 *
 * A PAY TYPE IS REQUIRED. JobTread 400s a createTimeEntry without one (the cost
 * is minutes × that type's rate), so the dialog picks it and this refuses the
 * write without it.
 *
 * GET  → { ok, users, orgTypes }   employees + their pay types for the picker
 * POST { userId, jobId, costItemId, payType, date, startTime, endTime, notes? }
 *      → { ok, previewed, wrote, jtEntryId }
 */
export const dynamic = "force-dynamic";
// The answer is quick; the detached Labor Report refile (after()) waits a minute
// and then files the month, and the function must live that long.
export const maxDuration = 300;

export async function GET() {
  if (!hasGrant()) {
    return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  const cfg = getPaveConfig();
  const [session, users, orgTypes] = await Promise.all([
    auth(),
    getOrgUsers(cfg).catch(() => []),
    // Fallback list, for when the grant can't read each member's own pay types
    // (per-member types 403 → getOrgUsers leaves them undefined).
    getOrgTimeEntryTypeNames(cfg).catch(() => [] as string[]),
  ]);
  const role = (session?.user as { role?: string } | undefined)?.role;
  return NextResponse.json({ ok: true, users: rosterForRole(users, role), orgTypes });
}

interface CreateBody {
  userId?: string;
  jobId?: string;
  costItemId?: string;
  payType?: string;
  /** Org-local "YYYY-MM-DD". */
  date?: string;
  /** Org-local "HH:MM". */
  startTime?: string;
  /** Org-local "HH:MM"; may be on the NEXT day, which is inferred from the start. */
  endTime?: string;
  notes?: string;
  /** The entry this one is the second half of (the board's Split). */
  splitOf?: string;
}

export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }
  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const userId = body.userId?.trim() ?? "";
  const jobId = body.jobId?.trim() ?? "";
  const costItemId = body.costItemId?.trim() ?? "";
  const payType = body.payType?.trim() ?? "";
  const date = body.date?.trim() ?? "";
  const startTime = body.startTime?.trim() ?? "";
  const endTime = body.endTime?.trim() ?? "";
  const notes = body.notes?.trim() ?? "";

  if (!userId) return NextResponse.json({ error: "Pick an employee." }, { status: 400 });
  if (!jobId) return NextResponse.json({ error: "Pick a job." }, { status: 400 });
  if (!costItemId) return NextResponse.json({ error: "Pick a cost code." }, { status: 400 });
  if (!date || !startTime || !endTime) {
    return NextResponse.json({ error: "Enter a date, a start and a stop time." }, { status: 400 });
  }
  if (!payType) return NextResponse.json({ error: "Pick a pay type." }, { status: 400 });

  const startedAt = orgLocalToJtIso(`${date}T${startTime}:00`);
  if (!startedAt) {
    return NextResponse.json({ error: `Unreadable start: ${date} ${startTime}` }, { status: 400 });
  }
  // An overnight shift ends at a clock time EARLIER than it started, on the next
  // day — the same reading the edit panel takes rather than rejecting it.
  const sameDay = orgLocalToJtIso(`${date}T${endTime}:00`);
  if (!sameDay) {
    return NextResponse.json({ error: `Unreadable end: ${date} ${endTime}` }, { status: 400 });
  }
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const endedAt =
    Date.parse(sameDay) > Date.parse(startedAt)
      ? sameDay
      : orgLocalToJtIso(`${next.toISOString().slice(0, 10)}T${endTime}:00`);

  // Cost items are per-job. A leaf from another job is either rejected by
  // JobTread or strands the entry, so check the pair here — same guard the job
  // move in the sibling POST uses.
  const leaves = await getJobBudget(getPaveConfig(), jobId);
  const leaf = leaves.find((b) => b.id === costItemId);
  if (!leaf) {
    return NextResponse.json(
      { error: "That cost code doesn't belong to the job you picked." },
      { status: 400 },
    );
  }

  // THE LABOR RATE is the office's, as on the edit route: the pay type sets
  // what the hours cost. Below office, a new entry files the pay type the time
  // clock would pick. The second half of a split may keep the type of the
  // entry it was cut from, when that entry is this person's.
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role ?? "";
  if (!canSeePayRates(role)) {
    const splitOf = body.splitOf?.trim() ?? "";
    const [rules, users, split] = await Promise.all([
      listClockPayTypeRules(userId),
      getOrgUsers(getPaveConfig()).catch(() => []),
      splitOf ? getTimeEntryJournalSnapshot(getPaveConfig(), splitOf) : null,
    ]);
    const types = users.find((u) => u.id === userId)?.types?.map((t) => t.name);
    const allowed = clockPayType(rules, { jtUserId: userId, jobId, costCode: leaf.number }, types);
    const splitType = split && split.userId === userId ? split.type : "";
    if (payType !== allowed && payType !== splitType) {
      return NextResponse.json(
        { error: `Only the office can pick the pay type. Here it is "${allowed}".` },
        { status: 403 },
      );
    }
  }

  // One person can't work two shifts at once. An overlap means this hour is
  // already in JobTread, and adding it again pays it twice. Look back a day so
  // a long shift that began before this one still counts.
  const prior = await getUserTimeEntries(getPaveConfig(), userId, {
    sinceIso: new Date(Date.parse(startedAt) - 86_400_000).toISOString(),
    untilIso: endedAt,
  });
  const clash = overlappingEntry(prior, startedAt, endedAt);
  if (clash) {
    const from = jtIsoToOrgLocal(clash.startedAt);
    const to = clash.endedAt ? clockOf(jtIsoToOrgLocal(clash.endedAt)) : "still running";
    return NextResponse.json(
      {
        error:
          `This employee already has ${from.slice(0, 10)} ${clockOf(from)}–${to} on ` +
          `${clash.jobName || "a job"}${clash.costItemName ? ` (${clash.costItemName})` : ""}. ` +
          `Edit that entry, or pick times that don't overlap it.`,
      },
      { status: 409 },
    );
  }

  if (!writesEnabled()) {
    return NextResponse.json({
      previewed: true,
      wrote: false,
      message: "Writes are OFF (COMPANION_WRITES_ENABLED not set). Nothing was sent to JobTread.",
      entry: { userId, jobId, costItemId, payType, startedAt, endedAt, notes },
    });
  }

  // Attribution comes from the session, never the body — same rule as the
  // sibling POST and /api/code — and it is recorded, because a hand-entered
  // time entry adds labor cost to a job with no other trace of who added it.
  const j = await openJournal("/api/time-entry/create", {
    email: (session?.user?.email ?? "").trim().toLowerCase(),
    role,
  });
  const entry = { userId, jobId, costItemId, type: payType, startedAt, endedAt, notes };

  try {
    const { id } = await createTimeEntry(getPaveConfig(), { ...entry, isApproved: false });
    // New hours and dollars against a cost code — every cached per-code total
    // on this board and Labor Review's is stale.
    clearJobCostCaches();
    await j.record([
      {
        action: "time-entry.create",
        entity: "time-entry",
        entityId: id,
        jobId,
        after: entry,
        beforeSource: "none",
      },
    ]);
    // The month's Labor Report mirrors JobTread, so refile it — after the
    // answer is sent, debounced across a burst of edits (src/lib/laborReport.ts).
    after(() => refileLaborReportAfterWrite([date.slice(0, 7)], session?.user?.email ?? ""));
    return NextResponse.json({ previewed: false, wrote: true, jtEntryId: id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    await j.record([
      {
        action: "time-entry.create",
        entity: "time-entry",
        jobId,
        after: entry,
        beforeSource: "none",
        outcome: "error",
        error: message,
      },
    ]);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
