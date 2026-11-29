import { NextRequest, NextResponse, after } from "next/server";
import { captureMessage } from "@sentry/nextjs";

import { auth } from "@/auth";
import { photoLimitError } from "@/lib/photoLimit";
import {
  createTimeEntry,
  updateTimeEntry,
  deleteTimeEntry,
  getTimeEntryJournalSnapshot,
  getTimeEntryOwner,
  getTimeEntrySpan,
  orgLocalToJtIso,
} from "@/lib/jobtread";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { callAppsScript } from "@/lib/appsScript";
import { blockingClock, readOpenClock, readRunningClocks } from "@/lib/employeeClock";
import { resolveTimeIdentity } from "@/lib/actingAs";
import { logName } from "@/lib/timeSubject";
import { openJournal } from "@/lib/financialJournal";
import { markWorkedDeleted } from "@/lib/timeSync";

/**
 * Clock in/out — the sibling of ../route.ts's one-shot "log a time range" form.
 * Clock-in creates an OPEN JobTread time entry (startedAt only); clock-out sets
 * its endedAt (+ the required note) via updateTimeEntry; cancel deletes a
 * mistaken clock-in.
 *
 * The RUNNING clock lives in JobTread, not here and not in one phone's storage:
 * an open entry (endedAt null) IS the fact that you're clocked in. GET returns
 * it, so opening the page on any device — a new phone, a cleared browser, the
 * office desktop — shows the live Clock Out button with the real start time and
 * job/cost context. The client still mirrors its own clock-in to localStorage,
 * but only as the offline fallback and to carry the one thing JobTread doesn't
 * hold (the log's idempotency key); on any disagreement JobTread wins. The POST ops themselves stay stateless per request.
 *
 * Gated by COMPANION_WRITES_ENABLED like the rest of this page: with writes off,
 * "in" skips createTimeEntry and returns an empty entryId (previewed:true) so the
 * whole flow can still be exercised — clock-out then just logs the Time Entries
 * row with no JobTread call to update. Such a preview clock exists ONLY in
 * localStorage, so GET can't see it (openEntry:null) — which is why the client
 * never lets a null answer clear a clock that has no JobTread id. A CANCEL never
 * logs anything (a cancelled clock-in never happened, same as Mileage's "Cancel
 * trip").
 *
 * ## CLOCKING OUT IS DETACHED, CLOCKING IN IS NOT
 *
 * "out" validates, answers `{ accepted: true }` at once, and finishes in
 * `after()` — the photos to Drive, the Time Entries row, then the JobTread
 * update. It is the slowest thing this page does and it happens at the end of a
 * day in a truck, where holding a request open for all of it meant a locked
 * screen or one dead bar killed the write mid-flight. The phone therefore hears
 * "accepted", not "pushed"; the outcome lands in the Time Entries row's
 * `jtStatus` and in this function's log, and a JobTread refusal is
 * self-correcting because the entry stays OPEN and the GET above offers the
 * Clock Out button back.
 *
 * "in" stays synchronous ON PURPOSE: its whole point is to hand back the new
 * JobTread entry id, which is what the later clock-out updates. It is one API
 * call with no upload behind it, so there is nothing slow to detach.
 *
 * GET  → { ok, openEntry: {entryId, startedAt, jobId, jobLabel, costItemId,
 *          costCode, costItemName, payType, employee} | null, openCount }
 *        startedAt is the org-LOCAL wall clock ("YYYY-MM-DDTHH:MM:SS"), the same
 *        shape the client sends at clock-in.
 * POST { op:"in",  userId, jobId, costItemId, payType, startTime, justClosed? }
 *      → { ok, previewed, entryId, jtStatus, jtError? }
 *      | 409 { ok:false, alreadyRunning:true, openEntry, error }
 *        Refused when JobTread already has a clock running for this person —
 *        JobTread would close it silently (lib/employeeClock.ts). `openEntry`
 *        is that clock, shaped like GET's, for the screen to show instead.
 *        `justClosed` lists entries this device clocked out a moment ago; see
 *        blockingClock.
 * POST { op:"out", entryId, userId, jobId, jobLabel?, costItemId, costCode?,
 *        payType?, employee?, startTime, startEdited?, endTime, note,
 *        photos:[{base64, mimeType, name}] }
 *      → { ok, accepted, previewed, jtEntryId, photoCount }
 *        `startEdited` means the crew member CORRECTED the clock-in time in the
 *        Clock out sheet; only then does the JobTread update write startedAt.
 *        The Time Entries log row always records the startTime as sent.
 *        Refused up front (403/404/409) unless the entry is the subject's own,
 *        still running and not approved; 413 for more than 8 photos or ~4 MB.
 *        A Sheet failure never blocks the JobTread update in after().
 * POST { op:"cancel", entryId, userId? } → { ok }   (own RUNNING entry only)
 * POST { op:"pause", entryId, userId, startTime, note? } → { ok, previewed, endedAt }
 *        Going on BREAK: closes the running entry at `startTime`. Coming back
 *        is an ordinary op:"in" at the moment work resumes, so the break is the
 *        GAP between two entries — the same shape JobTread's own "add break"
 *        leaves behind when it splits an entry.
 * POST { op:"note", entryId, note, userId? } → { ok, previewed }
 *        Saves the note in progress to the caller's own RUNNING entry, so it
 *        follows them to another device. Only `notes` changes. A closed entry
 *        is refused (409). See lib/clockNoteSync.ts.
 * POST { op:"switch", entryId, userId, jobId, costItemId, payType, startTime,
 *        breakMinutes?, note?, startEdited?, entryStart? }
 *      → { ok, previewed, entryId, startedAt }
 *        Changed work without clocking out: closes the running entry at
 *        `startTime` and opens a new one at the same instant on the new cost
 *        code, so the morning's hours stay on the morning's code. The returned
 *        `entryId` is the NEW running entry. `startEdited` + `entryStart`
 *        correct the CLOSING entry's start on the way out (the time bug's
 *        Start box), the same rule as clock-out's `startEdited`.
 * POST { op:"edit", entryId, jobId, costItemId, startTime, endTime, note }
 *      → { ok, previewed, wrote, jtStatus, minutes? }
 *        Edits an existing (closed) entry from the Timesheets tab — re-times it
 *        (JobTread recomputes minutes/cost from the new span), moves the job/cost
 *        code, and revises the note. Gated by COMPANION_WRITES_ENABLED like every
 *        other write here, and only ever on the caller's OWN entry: the owning
 *        user is re-read from JobTread and compared to the session identity, so a
 *        client-supplied entryId can't touch someone else's time. The pay type is
 *        NOT edited (its update shape is unverified, and changing it re-rates the
 *        entry) — it rides along for display only. An APPROVED entry is refused
 *        (409), and every edit is read into the financial journal first.
 * POST { op:"delete", entryId } → { ok, previewed, wrote }
 *        Deletes one of the caller's OWN closed entries (Split View). Same owner
 *        check as an edit. An APPROVED entry is refused: payroll has read it,
 *        so it is unapproved in JobTread first. The entry is read into the
 *        financial journal before it goes, and its Time Entries row is marked
 *        so the audit does not report the delete as a loss.
 */
export const dynamic = "force-dynamic";
// Room for the DETACHED clock-out work (Drive upload + Sheet append + JobTread
// update), which keeps this function alive after the response has gone out.
export const maxDuration = 300;

// "YYYY-MM-DDTHH:MM" (or with :SS) → a normalised local wall clock for the Time
// Entries log; the JobTread write converts it with orgLocalToJtIso. Mirrors
// ../route.ts's toLocalStamp.
function toLocalStamp(v: string): string {
  const t = (v ?? "").trim();
  const m = t.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return "";
  return `${m[1]}T${m[2]}:${m[3]}:${m[4] ?? "00"}`;
}

// The signed-in email → JobTread identity comes from the shared, DB-backed
// cache (lib/jtUserLink). It used to be a per-instance Map, which meant every
// cold lambda paid the ~3 s Apps Script round trip again. Always keyed by the
// AUTHENTICATED session email, never a client-supplied id.

/**
 * GET — the signed-in employee's RUNNING clock straight from JobTread, so the
 * page can resume it on a device that never saw the clock-in.
 */
export async function GET(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }

  // `?actingAs` reads SOMEONE ELSE's running clock — admin and office, refused
  // by resolveTimeIdentity for every other role. It is how the office sees that
  // a crew member is still clocked in, and closes the clock they left running.
  const actingAs = (req.nextUrl.searchParams.get("actingAs") ?? "").trim();
  const who = await resolveTimeIdentity(actingAs);
  if (!who.ok) {
    // A person with no JobTread link has no clock to look up. That is not an
    // error here: the bootstrap already tells them how to link, and the page
    // must still fall back to whatever it holds locally.
    if (who.status === 400 || who.unlinked) {
      return NextResponse.json({ ok: true, openEntry: null, openCount: 0, linked: false });
    }
    return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  }
  const userId = who.identity.jtUserId;
  const name = (who.identity.name ?? "").trim();

  try {
    const { openEntry, openCount } = await readOpenClock(userId, name);
    return NextResponse.json({
      ok: true,
      linked: true,
      openCount,
      openEntry,
      subject: { jtUserId: userId, name, acting: who.identity.acting },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Could not check your clock." },
      { status: 502 },
    );
  }
}

interface Photo {
  base64?: string;
  mimeType?: string;
  name?: string;
}
interface Body {
  op?: string;
  clientKey?: string;
  entryId?: string;
  userId?: string;
  employee?: string;
  jobId?: string;
  jobLabel?: string;
  costItemId?: string;
  costCode?: string;
  payType?: string;
  startTime?: string;
  startEdited?: boolean;
  endTime?: string;
  note?: string;
  photos?: Photo[];
  justClosed?: unknown;
  /** op "switch": the closing entry's corrected start, sent with startEdited. */
  entryStart?: string;
}


export async function POST(req: NextRequest) {
  if (!hasGrant()) {
    return NextResponse.json({ ok: false, error: "JT_GRANT_KEY is not set." }, { status: 400 });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: "Body must be JSON." }, { status: 400 });
  }

  const session = await auth();
  const email = session?.user?.email ?? "";
  const op = (body.op ?? "").trim();

  // -------------------------------------------------------------- clock IN --
  if (op === "in") {
    // Whose clock. Same rule as every other write here — your own always,
    // someone else's only as admin (src/lib/actingAs.ts).
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            who.status === 400
              ? "No JobTread user — pick who you are in JobTread first."
              : who.error,
        },
        { status: who.status },
      );
    }
    const userId = who.identity.jtUserId;
    const jobId = (body.jobId ?? "").trim();
    const costItemId = (body.costItemId ?? "").trim();
    const payType = (body.payType ?? "").trim();
    const startedAt = orgLocalToJtIso(toLocalStamp(body.startTime ?? ""));

    if (!jobId) return NextResponse.json({ ok: false, error: "Pick a job." }, { status: 400 });
    if (!costItemId) return NextResponse.json({ ok: false, error: "Pick a cost code." }, { status: 400 });
    if (!startedAt) return NextResponse.json({ ok: false, error: "Missing clock-in time." }, { status: 400 });

    if (!writesEnabled()) {
      return NextResponse.json({
        ok: true,
        previewed: true,
        entryId: "",
        jtStatus: "not pushed (writes off)",
      });
    }
    if (!payType) return NextResponse.json({ ok: false, error: "Pick a pay type." }, { status: 400 });

    // One running clock per person — see lib/employeeClock.ts. A JobTread read
    // that fails refuses the clock-in: a guess here is what cut shifts short.
    const justClosed = Array.isArray(body.justClosed)
      ? body.justClosed.filter((v): v is string => typeof v === "string").slice(0, 20)
      : [];
    let running;
    try {
      running = blockingClock(await readRunningClocks(userId, (who.identity.name ?? "").trim()), justClosed);
    } catch (e) {
      return NextResponse.json(
        {
          ok: false,
          error: `Couldn't check JobTread for a clock already running, so you were not clocked in. Try again. (${
            e instanceof Error ? e.message : "Unknown error"
          })`,
        },
        { status: 502 },
      );
    }
    if (running) {
      return NextResponse.json(
        {
          ok: false,
          alreadyRunning: true,
          openEntry: running,
          error: "JobTread already has a clock running for you, so a second one was not started.",
        },
        { status: 409 },
      );
    }

    try {
      const { id } = await createTimeEntry(getPaveConfig(), {
        userId,
        jobId,
        costItemId,
        startedAt,
        type: payType,
        notes: "",
        isApproved: false,
      });
      if (who.identity.acting) {
        const j = await openJournal("/api/employee-time/clock", {
          email: who.identity.email,
          role: who.identity.role,
        });
        await j.record([
          {
            action: "time-entry.create",
            entity: "time-entry",
            entityId: id,
            jobId,
            after: { userId, jobId, costItemId, startedAt, type: payType },
            beforeSource: "none",
            meta: { actingAs: who.identity.name, actingAsJtUserId: userId, op: "clock-in" },
          },
        ]);
      }
      return NextResponse.json({ ok: true, previewed: false, entryId: id, jtStatus: "pushed" });
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not clock in." },
        { status: 502 },
      );
    }
  }

  // ----------------------------------------------------------- clock CANCEL --
  if (op === "cancel") {
    const entryId = (body.entryId ?? "").trim();
    if (entryId && writesEnabled()) {
      // The entry id comes from the client, so this used to delete ANY entry it
      // was sent. Now: your own (or, for an admin, the person opened), and only
      // a RUNNING one — cancel undoes a clock-in, never finished time.
      const who = await resolveTimeIdentity((body.userId ?? "").trim());
      if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
      try {
        const cfg = getPaveConfig();
        const [owner, span] = await Promise.all([getTimeEntryOwner(cfg, entryId), getTimeEntrySpan(cfg, entryId)]);
        if (!owner || !span) return NextResponse.json({ ok: true }); // already gone
        if (owner !== who.identity.jtUserId) {
          return NextResponse.json({ ok: false, error: "You can only cancel your own clock-in." }, { status: 403 });
        }
        if (span.endedAt) {
          return NextResponse.json(
            { ok: false, error: "That entry is already clocked out, so it was not cancelled." },
            { status: 409 },
          );
        }
        await deleteTimeEntry(cfg, entryId);
      } catch (e) {
        // The client clears its local state either way — an undeleted entry is
        // an orphan the office can clean up in JobTread, not a blocking error.
        return NextResponse.json({
          ok: true,
          warning: `Clock-in cancelled here, but JobTread couldn't delete it: ${
            e instanceof Error ? e.message : "Unknown error"
          }`,
        });
      }
    }
    return NextResponse.json({ ok: true });
  }

  // ------------------------------------------------------------- clock OUT --
  if (op === "out") {
    // Whose clock. Same rule as clock-in; an admin may close a clock a crew
    // member left running, and the log records who really closed it.
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            who.status === 400
              ? "No JobTread user — pick who you are in JobTread first."
              : who.error,
        },
        { status: who.status },
      );
    }
    const entryId = (body.entryId ?? "").trim();
    const note = (body.note ?? "").trim();
    const startLocal = toLocalStamp(body.startTime ?? "");
    const endLocal = toLocalStamp(body.endTime ?? "");
    const startedAt = orgLocalToJtIso(startLocal);
    const endedAt = orgLocalToJtIso(endLocal);
    // The crew member corrected the clock-in time on the way out ("started at
    // 7, clocked in at 9"). Only then does the JobTread update carry startedAt.
    const startEdited = body.startEdited === true;
    // Idempotency key for the clock-out log — the phone generates it at clock-in
    // and resends it on every clock-out retry (bad service drops the response,
    // not the work). Falls back to a per-request id for older clients.
    const clientKey = (body.clientKey ?? "").trim() || `te-${crypto.randomUUID()}`;

    if (!note) return NextResponse.json({ ok: false, error: "A note is required." }, { status: 400 });
    if (!startedAt || !endedAt) {
      return NextResponse.json({ ok: false, error: "Missing clock-in/out time." }, { status: 400 });
    }
    if (endedAt <= startedAt) {
      return NextResponse.json({ ok: false, error: "Stop time must be after the start time." }, { status: 400 });
    }
    const pushable = !!entryId && writesEnabled();
    const pendingStatus = !writesEnabled()
      ? "not pushed (writes off)"
      : entryId
        ? "pending push"
        : "not pushed (no JobTread clock-in id)"; // clock-in never got an id
    const photos = (body.photos ?? []).filter((p) => p && p.base64);
    const photoErr = photoLimitError(photos);
    if (photoErr) return NextResponse.json({ ok: false, error: photoErr }, { status: 413 });

    // The entry id comes from the client, so check it before anything is
    // filed: your own (or, acting, the subject's), still running, not approved.
    if (pushable) {
      const cfg = getPaveConfig();
      let owner: string | null;
      let prior: Awaited<ReturnType<typeof getTimeEntryJournalSnapshot>>;
      try {
        [owner, prior] = await Promise.all([
          getTimeEntryOwner(cfg, entryId),
          getTimeEntryJournalSnapshot(cfg, entryId),
        ]);
      } catch (e) {
        return NextResponse.json(
          { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
          { status: 502 },
        );
      }
      if (!owner) {
        return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
      }
      if (owner !== who.identity.jtUserId) {
        return NextResponse.json({ ok: false, error: "You can only clock out your own clock." }, { status: 403 });
      }
      // The entry exists, so a null snapshot is a failed read, not a missing entry.
      if (!prior || prior.isApproved === null) {
        return NextResponse.json({ ok: false, error: "Could not check that entry. Try again." }, { status: 502 });
      }
      if (prior.isApproved) {
        return NextResponse.json(
          { ok: false, error: "This entry is approved. Unapprove it in JobTread before you change it." },
          { status: 409 },
        );
      }
      // Already closed = a retry whose first try landed (bad service drops the
      // response, not the work). Answer as that try did; file nothing twice.
      if (prior.endedAt) {
        return NextResponse.json({
          ok: true,
          accepted: true,
          alreadyClosed: true,
          previewed: false,
          jtEntryId: entryId,
          photoCount: 0,
        });
      }
    }

    // Your own RUNNING, unapproved entry only. The entry id comes from the
    // client, so the owner and state are re-read from JobTread before the
    // detached work starts — same rule as "edit", "cancel" and "note". A read
    // that fails refuses the clock-out; the entry stays open and can be retried.
    if (pushable) {
      try {
        const cfg = getPaveConfig();
        const [owner, span] = await Promise.all([getTimeEntryOwner(cfg, entryId), getTimeEntrySpan(cfg, entryId)]);
        if (!owner || !span) {
          return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
        }
        if (owner !== who.identity.jtUserId) {
          return NextResponse.json({ ok: false, error: "You can only clock out your own clock." }, { status: 403 });
        }
        if (span.isApproved) {
          return NextResponse.json(
            { ok: false, error: "That entry is already approved, so it was not changed." },
            { status: 409 },
          );
        }
        if (span.endedAt) {
          return NextResponse.json(
            { ok: false, closed: true, error: "That entry is already clocked out." },
            { status: 409 },
          );
        }
      } catch (e) {
        return NextResponse.json(
          { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
          { status: 502 },
        );
      }
    }

    // DETACHED — see the note at the top of this file. Clocking out is the
    // slowest thing this page does (photos to Drive, a Sheet append, then the
    // JobTread update) and it happens where service is worst, so the phone is
    // answered now and the work finishes on the server.
    after(async () => {
      // Reserve the record first, keyed by clientKey — a retry returns this row
      // instead of appending a second one, and we skip the JobTread update below.
      const reserved = await callAppsScript({
        action: "logTimeEntry",
        clientKey,
        // The row is about the subject; `loggedBy` below is who really filed it.
        employee: logName(who.identity, body.employee, session?.user?.name, email),
        employeeEmail: who.identity.acting ? who.identity.subjectEmail : email,
        jtUserId: who.identity.jtUserId,
        jobLabel: body.jobLabel ?? "",
        jobId: (body.jobId ?? "").trim(),
        costCode: body.costCode ?? "",
        costItemId: (body.costItemId ?? "").trim(),
        payType: body.payType ?? "",
        startTime: startLocal,
        endTime: endLocal,
        note,
        jtEntryId: pushable ? "" : entryId, // no-push rows still record the clock-in id if any
        jtStatus: pendingStatus,
        loggedBy: email,
        photos,
      });
      const l = (reserved.data ?? {}) as {
        ok?: boolean;
        error?: string;
        duplicate?: boolean;
      };
      // Already handled under this key — the outcome is on the row; never
      // update JobTread twice.
      if (!reserved.error && l.duplicate) return;
      // A Sheet failure or timeout never blocks the JobTread clock-out: a clock
      // left open runs overnight. The up-front closed check stops a retry from
      // updating JobTread twice when this dedupe could not run.
      const sheetError = reserved.error ?? (l.ok === false ? l.error || "refused" : "");
      if (sheetError) {
        console.error(`[clock-out] ${clientKey}: could not file the record, closing the JobTread clock anyway:`, sheetError);
        captureMessage(`[clock-out] Time Entries record not filed: ${sheetError}`, "error");
      }

      // First time for this key: set endedAt on the open JobTread entry, then
      // record the outcome back onto the reserved row.
      if (!pushable) return;
      let jtStatus = "pending push";
      try {
        // startedAt only rides along when the crew member CORRECTED it on the
        // way out. Left alone, the entry keeps the instant its clock-in wrote.
        await updateTimeEntry(getPaveConfig(), entryId, {
          endedAt,
          notes: note,
          ...(startEdited ? { startedAt } : {}),
        });
        jtStatus = "pushed";
        if (who.identity.acting) {
          const j = await openJournal("/api/employee-time/clock", {
            email: who.identity.email,
            role: who.identity.role,
          });
          await j.record([
            {
              action: "time-entry.update",
              entity: "time-entry",
              entityId: entryId,
              jobId: (body.jobId ?? "").trim(),
              after: { endedAt, notes: note, ...(startEdited ? { startedAt } : {}) },
              beforeSource: "none",
              meta: {
                actingAs: who.identity.name,
                actingAsJtUserId: who.identity.jtUserId,
                op: "clock-out",
              },
            },
          ]);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "Unknown error";
        jtStatus = "JobTread error: " + message;
        // A clock-out JobTread refuses leaves the entry OPEN in JobTread, which
        // is self-correcting: the GET above finds it again and the page offers
        // the Clock Out button back.
        console.error(`[clock-out] ${clientKey}: JobTread refused the clock-out:`, message);
      }
      await callAppsScript({ action: "finalizeTimeEntryLog", clientKey, jtEntryId: entryId, jtStatus });
    });

    return NextResponse.json({
      ok: true,
      accepted: true,
      previewed: !writesEnabled(),
      jtEntryId: entryId,
      photoCount: photos.length,
    });
  }

  // ------------------------------------------------------------- pause ------
  // GOING ON BREAK. JobTread has no "break" field on a time entry — its own
  // "add break" control takes a start time and a duration and SPLITS the entry
  // in two, so a break IS the gap between two entries. This closes the running
  // entry at the moment the break starts; coming back from the break is an
  // ordinary clock-in (op "in") at the moment work resumes.
  //
  // We tried to model a break as a deduction first (`endNow: { breakDuration }`)
  // and JobTread simply kept the full span — 2026-09-17, on two live test
  // entries. Don't go back to it.
  if (op === "pause") {
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            who.status === 400
              ? "No JobTread user — pick who you are in JobTread first."
              : who.error,
        },
        { status: who.status },
      );
    }
    const entryId = (body.entryId ?? "").trim();
    const note = (body.note ?? "").trim();
    const atLocal = toLocalStamp(body.startTime ?? "");
    const at = orgLocalToJtIso(atLocal);
    if (!at) return NextResponse.json({ ok: false, error: "Missing the break time." }, { status: 400 });

    // Writes off, or a clock that never reached JobTread: the break is a local
    // fact only, exactly like the preview clock it belongs to.
    if (!writesEnabled() || !entryId) {
      return NextResponse.json({ ok: true, previewed: true, endedAt: atLocal });
    }

    // Your own clock only — the entry id comes from the client (same rule as
    // "edit" and "switch").
    let owner: string | null;
    try {
      owner = await getTimeEntryOwner(getPaveConfig(), entryId);
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
        { status: 502 },
      );
    }
    if (!owner) {
      return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
    }
    if (owner !== who.identity.jtUserId) {
      return NextResponse.json({ ok: false, error: "You can only pause your own clock." }, { status: 403 });
    }

    try {
      await updateTimeEntry(getPaveConfig(), entryId, {
        endedAt: at,
        ...(note ? { notes: note } : {}),
      });
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not start your break." },
        { status: 502 },
      );
    }

    if (who.identity.acting) {
      const j = await openJournal("/api/employee-time/clock", {
        email: who.identity.email,
        role: who.identity.role,
      });
      await j.record([
        {
          action: "time-entry.update",
          entity: "time-entry",
          entityId: entryId,
          jobId: (body.jobId ?? "").trim(),
          after: { endedAt: at, notes: note },
          beforeSource: "none",
          meta: { actingAs: who.identity.name, actingAsJtUserId: who.identity.jtUserId, op: "break-start" },
        },
      ]);
    }

    return NextResponse.json({ ok: true, previewed: false, endedAt: atLocal });
  }

  // -------------------------------------------------------------- note ------
  // The note in progress, saved to the RUNNING entry as it is typed, so it
  // follows the crew member to another device (lib/clockNoteSync.ts). Changes
  // only `notes`. Clock-out still writes the final note itself.
  if (op === "note") {
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
    const entryId = (body.entryId ?? "").trim();
    if (!entryId) return NextResponse.json({ ok: false, error: "Missing the entry." }, { status: 400 });
    // Not trimmed: the box is saved as typed, so a trailing space or new line
    // does not make the next read look like an edit from another device.
    const note = typeof body.note === "string" ? body.note.slice(0, 5000) : "";
    if (!writesEnabled()) return NextResponse.json({ ok: true, previewed: true });

    // Your own RUNNING entry only — the id comes from the client, and a closed
    // entry's note is the one its clock-out wrote.
    try {
      const cfg = getPaveConfig();
      const [owner, span] = await Promise.all([getTimeEntryOwner(cfg, entryId), getTimeEntrySpan(cfg, entryId)]);
      if (!owner || !span) {
        return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
      }
      if (owner !== who.identity.jtUserId) {
        return NextResponse.json({ ok: false, error: "You can only change your own note." }, { status: 403 });
      }
      if (span.endedAt) {
        return NextResponse.json({ ok: false, closed: true, error: "That entry is already clocked out." }, { status: 409 });
      }
      await updateTimeEntry(cfg, entryId, { notes: note });
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not save the note." },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, previewed: false });
  }

  // ------------------------------------------------------------ switch ------
  // Move to different work WITHOUT clocking out. The running entry is CLOSED at
  // this moment on the old cost code and a fresh one OPENS on the new one, so
  // the hours already worked stay costed where they were worked. (Re-coding the
  // whole entry instead would move the morning's hours onto the afternoon's
  // code — the office's answer to that is the Timesheets edit, not this.)
  //
  // Synchronous like clock-in, and for the same reason: the phone needs the new
  // entry id back to keep clocking against it.
  if (op === "switch") {
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            who.status === 400
              ? "No JobTread user — pick who you are in JobTread first."
              : who.error,
        },
        { status: who.status },
      );
    }
    const userId = who.identity.jtUserId;
    const entryId = (body.entryId ?? "").trim();
    const jobId = (body.jobId ?? "").trim();
    const costItemId = (body.costItemId ?? "").trim();
    const payType = (body.payType ?? "").trim();
    const note = (body.note ?? "").trim();
    // The switch instant: one wall clock, used as the old entry's end AND the
    // new one's start, so the day has no gap and no overlap.
    const atLocal = toLocalStamp(body.startTime ?? "");
    const at = orgLocalToJtIso(atLocal);
    if (!costItemId) return NextResponse.json({ ok: false, error: "Pick a cost code." }, { status: 400 });
    if (!jobId) return NextResponse.json({ ok: false, error: "Missing the job." }, { status: 400 });
    if (!at) return NextResponse.json({ ok: false, error: "Missing the switch time." }, { status: 400 });
    // A corrected start for the entry being closed. Only an edited one is
    // written; left alone, the entry keeps the instant its clock-in wrote.
    const entryStart = body.startEdited === true ? orgLocalToJtIso(toLocalStamp(body.entryStart ?? "")) : "";
    if (body.startEdited === true && (!entryStart || entryStart >= at)) {
      return NextResponse.json(
        { ok: false, error: "The start time must be before the switch time." },
        { status: 400 },
      );
    }

    if (!writesEnabled()) {
      return NextResponse.json({
        ok: true,
        previewed: true,
        entryId: "",
        startedAt: atLocal,
        jtStatus: "not pushed (writes off)",
      });
    }
    if (!entryId) {
      return NextResponse.json(
        { ok: false, error: "This clock has no JobTread entry to switch — clock out and back in." },
        { status: 400 },
      );
    }
    if (!payType) return NextResponse.json({ ok: false, error: "Pick a pay type." }, { status: 400 });

    // Same rule as an edit: the entry id comes from the client, so the owner is
    // re-read from JobTread and compared to the resolved subject.
    let owner: string | null;
    try {
      owner = await getTimeEntryOwner(getPaveConfig(), entryId);
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
        { status: 502 },
      );
    }
    if (!owner) {
      return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
    }
    if (owner !== userId) {
      return NextResponse.json({ ok: false, error: "You can only switch your own clock." }, { status: 403 });
    }

    const notes = note;
    try {
      await updateTimeEntry(getPaveConfig(), entryId, {
        endedAt: at,
        ...(notes ? { notes } : {}),
        ...(entryStart ? { startedAt: entryStart } : {}),
      });
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not close the running entry." },
        { status: 502 },
      );
    }

    let newId = "";
    try {
      const created = await createTimeEntry(getPaveConfig(), {
        userId,
        jobId,
        costItemId,
        startedAt: at,
        type: payType,
        notes: "",
        isApproved: false,
      });
      newId = created.id;
    } catch (e) {
      // The old half is already closed, so say exactly that — the crew member
      // is NOT on the clock any more and has to start the new one by hand.
      return NextResponse.json(
        {
          ok: false,
          closed: true,
          error: `Your old entry was closed, but the new one didn't start: ${
            e instanceof Error ? e.message : "Unknown error"
          }. Clock in again on the new cost code.`,
        },
        { status: 502 },
      );
    }

    if (who.identity.acting) {
      const j = await openJournal("/api/employee-time/clock", {
        email: who.identity.email,
        role: who.identity.role,
      });
      await j.record([
        {
          action: "time-entry.update",
          entity: "time-entry",
          entityId: entryId,
          jobId,
          after: { endedAt: at, notes, ...(entryStart ? { startedAt: entryStart } : {}) },
          beforeSource: "none",
          meta: { actingAs: who.identity.name, actingAsJtUserId: userId, op: "switch-close" },
        },
        {
          action: "time-entry.create",
          entity: "time-entry",
          entityId: newId,
          jobId,
          after: { userId, jobId, costItemId, startedAt: at, type: payType },
          beforeSource: "none",
          meta: { actingAs: who.identity.name, actingAsJtUserId: userId, op: "switch-open" },
        },
      ]);
    }

    return NextResponse.json({
      ok: true,
      previewed: false,
      entryId: newId,
      startedAt: atLocal,
      jtStatus: "pushed",
    });
  }

  // -------------------------------------------------------------- edit ------
  // Revise an existing (closed) entry from the Timesheets tab. Same field set as
  // "Log a range", but it UPDATES the entry in place rather than creating a new
  // one — so the hourly JobTread→Sheet mirror carries the change without a
  // competing companion write. No Time Entries log row is appended (that log is
  // for clock-outs / one-shot logs, not edits of time JobTread already holds).
  if (op === "edit") {
    // Whose entry this may be. An admin editing someone else passes their id;
    // everyone else gets their own and nothing more (src/lib/actingAs.ts).
    const who = await resolveTimeIdentity((body.userId ?? "").trim());
    if (!who.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            who.status === 400
              ? "No linked JobTread user for your login — an admin can link you on the Employees page."
              : who.error,
        },
        who.status === 400 ? undefined : { status: who.status },
      );
    }
    const userId = who.identity.jtUserId;

    const entryId = (body.entryId ?? "").trim();
    const jobId = (body.jobId ?? "").trim();
    const costItemId = (body.costItemId ?? "").trim();
    const note = (body.note ?? "").trim();
    const startLocal = toLocalStamp(body.startTime ?? "");
    const endLocal = toLocalStamp(body.endTime ?? "");
    const startedAt = orgLocalToJtIso(startLocal);
    const endedAt = orgLocalToJtIso(endLocal);

    if (!entryId) return NextResponse.json({ ok: false, error: "Missing the time entry to edit." }, { status: 400 });
    if (!jobId) return NextResponse.json({ ok: false, error: "Pick a job." }, { status: 400 });
    if (!costItemId) return NextResponse.json({ ok: false, error: "Pick a cost code." }, { status: 400 });
    if (!note) return NextResponse.json({ ok: false, error: "A note is required." }, { status: 400 });
    if (!startedAt || !endedAt) {
      return NextResponse.json({ ok: false, error: "Missing start/stop time." }, { status: 400 });
    }
    if (endedAt <= startedAt) {
      return NextResponse.json({ ok: false, error: "Stop time must be after the start time." }, { status: 400 });
    }

    if (!writesEnabled()) {
      return NextResponse.json({
        ok: true,
        previewed: true,
        wrote: false,
        jtStatus: "not pushed (writes off)",
      });
    }

    // Only time you may act on. The entry id is client-supplied, so re-read the
    // owner from JobTread and compare it to the resolved subject — your own
    // JobTread user, or, for an admin, the person they opened.
    let owner: string | null;
    try {
      owner = await getTimeEntryOwner(getPaveConfig(), entryId);
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
        { status: 502 },
      );
    }
    if (!owner) {
      return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
    }
    if (owner !== userId) {
      return NextResponse.json(
        {
          ok: false,
          error: who.identity.acting
            ? "That entry belongs to someone else — reopen the person whose time it is."
            : "You can only edit your own time.",
        },
        { status: 403 },
      );
    }

    // Read BEFORE the edit: JobTread rewrites the entry in place and keeps no
    // history, so this is the only record of what it held. Payroll has read an
    // approved entry, so it is unapproved in JobTread first (same rule as delete).
    // Fail closed: an unread approval is treated as approved.
    const prior = await getTimeEntryJournalSnapshot(getPaveConfig(), entryId).catch(() => null);
    if (!prior || prior.isApproved === null) {
      return NextResponse.json(
        { ok: false, error: "Could not verify whether this entry is approved — try again." },
        { status: 502 },
      );
    }
    if (prior.isApproved) {
      return NextResponse.json(
        { ok: false, error: "This entry is approved. Unapprove it in JobTread before you edit it." },
        { status: 409 },
      );
    }

    // jobId + costItemId are sent together: JobTread rejects a job move without
    // a cost item (cost items are per-job). Re-timing recomputes minutes/cost.
    try {
      const res = await updateTimeEntry(getPaveConfig(), entryId, {
        jobId,
        costItemId,
        startedAt,
        endedAt,
        notes: note,
      });
      // Every edit is journaled, not only an admin's: it moves labor cost.
      const j = await openJournal("/api/employee-time/clock", {
        email: who.identity.email,
        role: who.identity.role,
      });
      await j.record([
        {
          action: "time-entry.update",
          entity: "time-entry",
          entityId: entryId,
          jobId,
          before: prior ?? undefined,
          beforeSource: prior ? "read" : "none",
          after: { jobId, costItemId, startedAt, endedAt, notes: note },
          meta: {
            op: "timesheet-edit",
            ...(who.identity.acting ? { actingAs: who.identity.name, actingAsJtUserId: userId } : {}),
          },
        },
      ]);
      return NextResponse.json({
        ok: true,
        previewed: false,
        wrote: true,
        jtStatus: "pushed",
        minutes: res.minutes,
      });
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not save your changes." },
        { status: 502 },
      );
    }
  }

  // ----------------------------------------------------------- DELETE one --
  if (op === "delete") {
    // Your own entry only — no `userId` is read, so not even an admin acts as
    // someone else here.
    const who = await resolveTimeIdentity("");
    if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
    const entryId = (body.entryId ?? "").trim();
    if (!entryId) return NextResponse.json({ ok: false, error: "Missing the time entry to delete." }, { status: 400 });
    if (!writesEnabled()) return NextResponse.json({ ok: true, previewed: true, wrote: false });

    const cfg = getPaveConfig();
    let owner: string | null;
    try {
      owner = await getTimeEntryOwner(cfg, entryId);
    } catch (e) {
      return NextResponse.json(
        { ok: false, error: e instanceof Error ? e.message : "Could not check that entry." },
        { status: 502 },
      );
    }
    if (!owner) return NextResponse.json({ ok: false, error: "That time entry no longer exists." }, { status: 404 });
    if (owner !== who.identity.jtUserId) {
      return NextResponse.json({ ok: false, error: "You can only delete your own time." }, { status: 403 });
    }

    // Read BEFORE the delete: afterwards nothing anywhere says what it held.
    // Fail closed: an unread approval is treated as approved.
    const prior = await getTimeEntryJournalSnapshot(cfg, entryId).catch(() => null);
    if (!prior || prior.isApproved === null) {
      return NextResponse.json(
        { ok: false, error: "Could not verify whether this entry is approved — try again." },
        { status: 502 },
      );
    }
    if (prior.isApproved) {
      return NextResponse.json(
        { ok: false, error: "This entry is approved. Unapprove it in JobTread before you delete it." },
        { status: 409 },
      );
    }
    if (prior && !prior.endedAt) {
      return NextResponse.json(
        { ok: false, error: "This entry is still running. Clock out or cancel it on the Time clock." },
        { status: 409 },
      );
    }

    const j = await openJournal("/api/employee-time/clock", { email: who.identity.email, role: who.identity.role });
    const event = {
      action: "time-entry.delete",
      entity: "time-entry",
      entityId: entryId,
      jobId: prior?.jobId ?? "",
      before: prior ?? undefined,
      beforeSource: (prior ? "read" : "none") as "read" | "none",
      amount: prior?.cost ?? null,
      meta: { op: "split-view-delete" },
    };
    try {
      await deleteTimeEntry(cfg, entryId);
      await j.record([event]);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not delete the entry.";
      await j.record([{ ...event, outcome: "error" as const, error: message }]);
      return NextResponse.json({ ok: false, error: message }, { status: 502 });
    }
    // The sheet read costs seconds, so it finishes after the answer.
    after(() =>
      markWorkedDeleted(entryId).catch((e) =>
        console.error(`[employee-time] ${entryId}: deleted, but the Time Entries row was not marked:`, e),
      ),
    );
    return NextResponse.json({ ok: true, previewed: false, wrote: true });
  }

  return NextResponse.json({ ok: false, error: `Unknown op: ${op}` }, { status: 400 });
}
