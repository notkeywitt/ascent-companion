import { eq, inArray } from "drizzle-orm";

import { db, ensureDb } from "@/db";
import { companyDetails, leadInquiries, leadInquiryDismissals } from "@/db/schema";
import { callAppsScript } from "@/lib/appsScript";
import { canPostLater, postToChat } from "@/lib/googleChatPost";
import { ALERT_MAX_AGE_MS, LEAD_ALERT_SPACE_KEY, leadAlertText, type AlertLead } from "@/lib/leadAlert";

/**
 * File every website form submission as a lead — the one capture, run by the
 * Leads page (POST /api/leads/ingest) and twice a day by the scheduled run
 * (/api/digest/run).
 *
 * The public site emails each submission to the office; Apps Script (which is
 * the half of the system with Gmail access — see WebInquiries.js there) parses
 * them and hands them over. This decides which are new and writes those into
 * `lead_inquiries`, where they appear on the leads board marked for review.
 *
 * NOTHING GOES TO JOBTREAD HERE. An ingested lead is a Companion record like any
 * hand-logged one; creating the customer stays a deliberate click on the lead
 * (POST /api/leads/push).
 *
 * IDEMPOTENT, BY DESIGN. De-duplication is keyed on the Gmail message id
 * (`source_message_id`, a partial unique index), and the insert is
 * onConflictDoNothing, so:
 *  • a re-scan of the same window files nothing twice,
 *  • two scans racing each other can't both win,
 *  • and no Gmail label is ever READ to decide what to file.
 * That is what makes it safe for the leads page to scan on every visit.
 *
 * EACH NEW LEAD IS ANNOUNCED ONCE. A lead this call inserted is posted by
 * AscentBot to the office Chat space (src/lib/leadAlert.ts). Only the call that
 * wins the insert posts, so the insert is the record and no lead is posted
 * twice. A failed post is logged and not retried; the lead is on the board
 * either way.
 *
 * TAGGING RUNS LAST, AND ONLY OUTWARD. Once a submission is on the board, this
 * asks Apps Script to put the `_Lead Captured` label on its thread, so the
 * office mailbox shows which inquiries the app already holds. The label is
 * written, never read: the database stays the only answer to "have we seen
 * this", and a label deleted by hand re-files nothing. A submission that was
 * ingested and then DELETED is deliberately left untagged — the delete takes the
 * label off again (see /api/leads/inquiries).
 *
 * A tagging or Chat failure is not an ingest failure. The leads are already
 * filed by then, so each is reported (`tagError`, `alertError`) and never thrown.
 *
 * An ALREADY-FILED submission is deliberately NOT updated: once it's on the
 * board, the office may have edited it, and a re-scan must not overwrite that.
 *
 * Server-only.
 */

/** How far back to look when the caller doesn't say. */
const DEFAULT_DAYS = 120;

/** The tag call is the optional one, so it gets a short budget. */
const TAG_TIMEOUT_MS = 20_000;

interface ScriptFile {
  name?: string;
  url?: string;
}
interface ScriptSubmission {
  messageId?: string;
  threadId?: string;
  /** Does the thread already carry the captured label? Only false ones are tagged. */
  captured?: boolean;
  receivedAt?: string;
  subject?: string;
  form?: string;
  error?: string;
  fields?: Record<string, unknown>;
  files?: ScriptFile[];
  notes?: string;
}
interface ScriptResponse {
  ok?: boolean;
  error?: string;
  count?: number;
  scanned?: number;
  submissions?: ScriptSubmission[];
}

/** What the tagging half answers with. `missing` counts ids Gmail no longer knows. */
interface TagResponse {
  ok?: boolean;
  error?: string;
  tagged?: number;
  alreadyTagged?: number;
  missing?: number;
}

export type IngestResult =
  | { ok: false; error: string; status: number }
  | {
      ok: true;
      scanned: number;
      added: number;
      skipped: number;
      unreadable: number;
      names: string[];
      tagged: number;
      tagError?: string;
      /** How many new leads AscentBot posted to the office Chat space. */
      alerted: number;
      alertError?: string;
    };

const str = (v: unknown): string => String(v ?? "").trim();

/** The Chat space new web leads are posted in, "" when none is chosen. */
export async function leadAlertSpace(): Promise<string> {
  await ensureDb();
  const [row] = await db.select().from(companyDetails).where(eq(companyDetails.key, LEAD_ALERT_SPACE_KEY));
  return row?.value ?? "";
}

/** Choose the space new web leads are posted in ("" = stop posting). AscentBot's `post_new_leads_here`. */
export async function setLeadAlertSpace(space: string, by: string): Promise<void> {
  await ensureDb();
  const row = { value: space, updatedAt: new Date().toISOString(), updatedBy: by };
  await db
    .insert(companyDetails)
    .values({ key: LEAD_ALERT_SPACE_KEY, ...row })
    .onConflictDoUpdate({ target: companyDetails.key, set: row });
}

/**
 * Post each new lead to the office space. Quiet when the space or the bot's
 * sign-in is not set up. Returns how many were posted, and the first error.
 */
async function announce(leads: (AlertLead & { receivedAt: string })[], oidcToken: string) {
  const fresh = leads.filter((l) => Date.now() - Date.parse(l.receivedAt) < ALERT_MAX_AGE_MS);
  if (!fresh.length) return { alerted: 0 };
  const space = await leadAlertSpace();
  if (!space) return { alerted: 0, alertError: "No Chat space is chosen for new leads yet." };
  if (!canPostLater(oidcToken)) return { alerted: 0, alertError: "AscentBot cannot post on its own here." };
  let alerted = 0;
  let alertError = "";
  for (const lead of fresh) {
    try {
      await postToChat(space, "", leadAlertText(lead), oidcToken);
      alerted++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error(`[leads] Chat post for ${lead.id} failed: ${message}`);
      alertError ||= message;
    }
  }
  return alertError ? { alerted, alertError } : { alerted };
}

export async function ingestWebLeads(opts: {
  days?: number;
  limit?: number;
  /** Vercel's signed token for this request, so AscentBot can post (see googleChatPost.ts). */
  oidcToken: string;
}): Promise<IngestResult> {
  const res = await callAppsScript<ScriptResponse>({
    action: "listFormSubmissions",
    days: Number(opts.days) || DEFAULT_DAYS,
    limit: Number(opts.limit) || 50,
  });
  if (res.error) return { ok: false, error: res.error, status: res.status };
  if (!res.data?.ok) {
    const raw = res.data?.error ?? "Apps Script could not read the mailbox.";
    // The one failure with a specific, actionable cause: the script is deployed,
    // but at a version that predates this action. Say so in those terms rather
    // than passing "Unknown action: …" through to a leads board.
    const error = /unknown action/i.test(raw)
      ? "The Apps Script web app doesn't know how to read website form submissions yet — it needs a `clasp push` and a new web-app deployment."
      : raw;
    return { ok: false, error, status: 502 };
  }

  const submissions = res.data.submissions ?? [];
  const usable = submissions.filter((s) => s.messageId && !s.error);
  const unreadable = submissions.filter((s) => s.error).length;

  await ensureDb();

  // Which of these are already accounted for — either still on the board, OR
  // ingested-then-deleted (a tombstone). Both must skip: the unique index stops a
  // live duplicate, but a deleted inquiry left no row, so only the tombstone keeps
  // a thrown-away submission from being re-filed on the next scan.
  const ids = usable.map((s) => str(s.messageId));
  const [existing, dismissed] = ids.length
    ? await Promise.all([
        db
          .select({ sourceMessageId: leadInquiries.sourceMessageId })
          .from(leadInquiries)
          .where(inArray(leadInquiries.sourceMessageId, ids)),
        db
          .select({ sourceMessageId: leadInquiryDismissals.sourceMessageId })
          .from(leadInquiryDismissals)
          .where(inArray(leadInquiryDismissals.sourceMessageId, ids)),
      ])
    : [[], []];
  const onBoard = new Set(existing.map((r) => r.sourceMessageId));
  const known = new Set([...onBoard, ...dismissed.map((r) => r.sourceMessageId)]);

  const now = new Date().toISOString();
  let added = 0;
  const names: string[] = [];
  const newLeads: (AlertLead & { receivedAt: string })[] = [];

  for (const sub of usable) {
    const messageId = str(sub.messageId);
    if (known.has(messageId)) continue;
    const f = sub.fields ?? {};
    const name = str(f.name) || str(f.email) || "Website inquiry";
    const files = (sub.files ?? [])
      .filter((x) => str(x.url))
      .map((x) => ({ name: str(x.name) || "file", url: str(x.url) }));
    // The submission's arrival is the lead's own created date, so the board ages
    // it from when the customer actually wrote in — not from when we scanned.
    const receivedAt = str(sub.receivedAt) || now;
    const id = `inq_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

    const inserted = await db
      .insert(leadInquiries)
      .values({
        id,
        name,
        email: str(f.email),
        phone: str(f.phone),
        contactMethod: str(f.contactMethod),
        residency: str(f.residency),
        address: str(f.address),
        services: str(f.services),
        projectDetails: str(f.projectDetails),
        designStatus: str(f.designStatus),
        budget: str(f.budget),
        startDate: str(f.startDate),
        targetDate: str(f.targetDate),
        // Every one of these came through the website, which is exactly what
        // JobTread's "Lead Source" option means — so a push files it correctly
        // with nobody having to remember.
        leadSource: "Website",
        customerType: "",
        notes: str(sub.notes),
        sourceMessageId: messageId,
        sourceForm: str(sub.form) || str(sub.subject),
        relatedFiles: files.length ? JSON.stringify(files) : "",
        createdBy: "website",
        createdAt: receivedAt,
        updatedAt: now,
      })
      // Belt and braces with the unique index: a concurrent scan that filed this
      // submission a millisecond ago must not make this request fail.
      .onConflictDoNothing()
      .returning({ id: leadInquiries.id });
    if (inserted.length) {
      added++;
      names.push(name);
      onBoard.add(messageId);
      newLeads.push({
        id,
        name,
        services: str(f.services),
        projectDetails: str(f.projectDetails),
        address: str(f.address),
        receivedAt,
      });
    }
  }

  // Everything the board now holds, minus what Gmail already shows as captured.
  // A dismissed submission is NOT in `onBoard`, so a lead thrown away stays
  // untagged however many times this runs.
  const toTag = usable
    .filter((s) => !s.captured && onBoard.has(str(s.messageId)))
    .map((s) => str(s.messageId));

  const tagging = (async () => {
    if (!toTag.length) return { tagged: 0, tagError: "" };
    // Retry is safe here and nowhere else in this capture: the action only adds
    // a Gmail label, so running it twice lands in exactly the same place.
    const tag = await callAppsScript<TagResponse>(
      { action: "markFormSubmissionsCaptured", messageIds: toTag },
      { retry: true, timeoutMs: TAG_TIMEOUT_MS },
    );
    return {
      tagged: tag.data?.tagged ?? 0,
      tagError: tag.error ?? (tag.data?.ok ? "" : (tag.data?.error ?? "Could not tag the emails.")),
    };
  })();
  const [{ tagged, tagError }, alert] = await Promise.all([tagging, announce(newLeads, opts.oidcToken)]);

  return {
    ok: true,
    scanned: res.data.scanned ?? submissions.length,
    added,
    skipped: usable.length - added,
    unreadable,
    names,
    tagged,
    ...(tagError ? { tagError } : {}),
    ...alert,
  };
}
