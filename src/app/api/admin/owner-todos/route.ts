import { NextResponse } from "next/server";

import { getPaveConfig, hasGrant } from "@/lib/config";
import { OFFICE_JOB_ID, getJobSchedule } from "@/lib/jobtread";
import { isOwnerTodoName, type OwnerJtTodo } from "@/lib/ownerTodos";

/**
 * GET /api/admin/owner-todos → { todos: OwnerJtTodo[] }
 *
 * The Office job's to-dos whose names start "Owner: ", open AND done, for
 * Admin → Owner To-Dos. Read-only: it reuses `getJobSchedule` (AscentBot's
 * read of one job's tasks, which keeps done ones). The page's ticks and adds
 * write through the Office dashboard's own route, /api/office/todos, which
 * files every new to-do on the Office job and refuses an edit on any other.
 *
 * Gated by the `owner-todos` view (admin only, src/lib/views.ts).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  if (!hasGrant()) return NextResponse.json({ error: "JT_GRANT_KEY is not set." }, { status: 400 });
  try {
    const items = await getJobSchedule(getPaveConfig(), OFFICE_JOB_ID);
    const todos: OwnerJtTodo[] = items
      .filter((t) => t.isToDo && isOwnerTodoName(t.name))
      .map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        done: typeof t.progress === "number" && t.progress >= 1,
      }));
    return NextResponse.json({ todos });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 502 });
  }
}
