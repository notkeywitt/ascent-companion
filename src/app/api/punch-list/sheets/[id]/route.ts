import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { getPaveConfig, hasGrant, writesEnabled } from "@/lib/config";
import { createToDo, findMemberByEmail, getOrgUsers } from "@/lib/jobtread";
import { requireOfficeLeadOrAdmin, requireOfficeOrAdmin, sessionRole } from "@/lib/officeOnly";
import { ADMIN_OPS, applySheetOp, asSheetOp, sheetDate, taskText, type PunchSheetState } from "@/lib/punchSheet";
import { compareOwner, forgetCaughtUp } from "@/lib/punchSheetOwner";
import { deleteSheet, loadSheet, mutateSheet, pullSheet, pushSheet, readSheet } from "@/lib/punchSheetStore";

/**
 * One imported punch list (src/lib/punchSheet.ts).
 *
 *   GET                       → { meta, state, version, me }  `me` = the caller's JobTread user id
 *   POST { op }               → { meta, state, version }  one change (set a cell, crew, add an
 *                               item, settle a conflict, remove a gone item; "setup" is
 *                               office/lead/admin). Saves the app's copy; the sheet gets it
 *                               on the next push.
 *   POST { action: "push" }   → sends every waiting change to the linked sheet
 *   POST { action: "pull" }   → brings the sheet's changes in ({ summary })
 *   POST { action: "rename", title?, jobId?, jobName? }   office/lead/admin
 *   POST { action: "owner" }  admin → { tabs, gid, tabTitle, read, meta, state, version }: the tab that mirrors
 *                               the owner's own sheet (picked with the "owner-tab" op), read
 *                               as is. The page compares it with the list
 *                               (src/lib/punchSheetOwner.ts), after forgetting the app changes
 *                               the owner's sheet now shows. No tab picked yet: just { tabs }.
 *                               The "adopt" and "owner-*" ops are admin only too.
 *   POST { action: "task", itemId, dueDate? }             office/lead/admin
 *                             → makes a JobTread to-do on the list's job, assigned to the
 *                               item's crew. A JobTread WRITE, behind writesEnabled().
 *   DELETE                    → removes the app's copy (office/lead/admin). The sheet is untouched.
 *
 * Writes the companion DB and, through Apps Script (writePunchSheet), the one
 * sheet the office linked. Gated by the "punch-list" view.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };
const ID = /^[A-Za-z0-9-]{8,64}$/;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function who() {
  const session = await auth();
  return (session?.user?.email ?? "").trim().toLowerCase();
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail("No such list.", 404);
  const found = await loadSheet(id);
  if (!found) return fail("No such list.", 404);
  const email = await who();
  const me = email && hasGrant() ? await findMemberByEmail(getPaveConfig(), email).catch(() => null) : null;
  return NextResponse.json({ ...found, me: me?.userId ?? "" });
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail("No such list.", 404);
  await deleteSheet(id);
  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail("No such list.", 404);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Body must be JSON.", 400);
  }
  const by = await who();

  try {
    if (body.op !== undefined) {
      const op = asSheetOp(body.op);
      if (!op) return fail("That change could not be read.", 400);
      if (op.op === "setup") {
        const denied = await requireOfficeOrAdmin();
        if (denied) return denied;
      }
      if (ADMIN_OPS.includes(op.op) && (await sessionRole()) !== "admin") {
        return fail("Only an admin can settle the owner's sheet.", 403);
      }
      const at = new Date().toISOString();
      const saved = await mutateSheet(id, by, (s) => applySheetOp(s, op, by, at, sheetDate()));
      return saved ? NextResponse.json(saved) : fail("No such list.", 404);
    }

    switch (body.action) {
      case "push": {
        const r = await pushSheet(id, by);
        return r ? NextResponse.json(r) : fail("No such list.", 404);
      }
      case "pull": {
        const denied = await requireOfficeOrAdmin();
        if (denied) return denied;
        const r = await pullSheet(id, by);
        return r ? NextResponse.json(r) : fail("No such list.", 404);
      }
      case "rename": {
        const denied = await requireOfficeOrAdmin();
        if (denied) return denied;
        const extra: { title?: string; jobId?: string; jobName?: string } = {};
        if (typeof body.title === "string" && body.title.trim()) extra.title = body.title.trim().slice(0, 200);
        if (typeof body.jobId === "string" && /^([A-Za-z0-9]{6,32})?$/.test(body.jobId)) {
          extra.jobId = body.jobId;
          extra.jobName = String(body.jobName ?? "").slice(0, 200);
        }
        const saved = await mutateSheet(id, by, (s) => s, extra);
        return saved ? NextResponse.json(saved) : fail("No such list.", 404);
      }
      case "task":
        return makeTask(id, by, body);
      case "owner":
        return ownerTab(id);
      default:
        return fail("Unknown action.", 400);
    }
  } catch (e) {
    return fail(message(e), 502);
  }
}

/** A JobTread to-do from one item, once. */
async function makeTask(id: string, by: string, body: Record<string, unknown>) {
  const denied = await requireOfficeLeadOrAdmin();
  if (denied) return denied;
  if (!hasGrant()) return fail("JT_GRANT_KEY is not set.", 400);
  const itemId = String(body.itemId ?? "");
  const dueDate = String(body.dueDate ?? "").trim();
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return fail("Unreadable due date.", 400);

  const found = await loadSheet(id);
  if (!found) return fail("No such list.", 404);
  if (!found.meta.jobId) return fail("Pick this list's job first (Settings).", 400);
  const item = found.state.items.find((i) => i.id === itemId);
  if (!item) return fail("No such item.", 404);
  if (item.taskId) return fail("This item already has a JobTread to-do.", 409);

  const { name, description } = taskText(found.state, item, found.meta.title);
  if (!writesEnabled()) {
    return NextResponse.json({ ok: true, previewed: true, message: "JobTread writes are off here. Nothing was sent.", name });
  }

  // Claim the item first, so a double tap cannot make two to-dos.
  const claim = `pending-${Date.now()}`;
  let claimed = false;
  const setTask = (value: string | undefined, only?: string) => (s: PunchSheetState) => ({
    ...s,
    items: s.items.map((i) => (i.id === itemId && (only === undefined ? !i.taskId : i.taskId === only) ? { ...i, taskId: value } : i)),
  });
  await mutateSheet(id, by, (s) => {
    const next = setTask(claim)(s);
    claimed = next.items.some((i) => i.id === itemId && i.taskId === claim);
    return claimed ? next : s;
  });
  if (!claimed) return fail("This item already has a JobTread to-do.", 409);

  try {
    const cfg = getPaveConfig();
    const users = item.crew.length ? await getOrgUsers(cfg) : [];
    const membershipIds = item.crew
      .map((u) => users.find((x) => x.id === u)?.membershipId)
      .filter((m): m is string => Boolean(m));
    const { id: taskId } = await createToDo(cfg, {
      name,
      description,
      jobId: found.meta.jobId,
      membershipIds,
      dueDate: dueDate || undefined,
    });
    const saved = await mutateSheet(id, by, setTask(taskId, claim));
    return NextResponse.json({ ...saved, ok: true, taskId });
  } catch (e) {
    await mutateSheet(id, by, setTask(undefined, claim)).catch(() => null);
    return fail(`JobTread did not take the to-do: ${message(e)}`, 502);
  }
}

/** Read the tab that mirrors the owner's own sheet. Admin only. */
async function ownerTab(id: string) {
  if ((await sessionRole()) !== "admin") return fail("Only an admin can compare with the owner's sheet.", 403);
  const found = await loadSheet(id);
  if (!found) return fail("No such list.", 404);
  const { spreadsheetId, gid: ownGid } = found.meta;
  const gid = found.state.owner?.gid ?? "";
  const r = await readSheet(spreadsheetId, gid || ownGid);
  const tabs = r.sheets.map((s) => ({ gid: String(s.gid), title: s.title })).filter((s) => s.gid !== ownGid);
  if (!gid) return NextResponse.json({ tabs, gid: "" });
  // The sheet answers with its first tab when the picked one is gone.
  if (String(r.gid) !== gid) return NextResponse.json({ tabs, gid, missing: true });
  const read = { values: r.values, options: r.options };
  // App changes the owner's sheet now shows leave the "copy to the owner" count.
  const saved = await mutateSheet(id, await who(), (s) => {
    const c = compareOwner(s, read, s.owner?.keep);
    return c.problem ? s : forgetCaughtUp(s, c);
  });
  return NextResponse.json({ tabs, gid, tabTitle: r.sheetTitle, read, ...(saved ?? {}) });
}
