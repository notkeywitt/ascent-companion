import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { callAppsScript, callAppsScriptOrThrow } from "@/lib/appsScript";
import {
  JOBS_FOLDER_ID,
  clientShortName,
  jobFolderName,
  nextJobSeq,
  parseJobFolderName,
  pickJobFolder,
} from "@/lib/jobFolder";
import { orgDay } from "@/lib/orgTime";
import { requireOfficeOrAdmin } from "@/lib/officeOnly";
import { addJobSource, listJobSources } from "@/lib/specDocs";

/**
 * A job's Drive folder, made from the job template (the Jobs page's "Make job
 * folder" button, src/components/JobFolderButton.tsx).
 *
 *   GET  ?jobId=                   → { folder: { id, name, url } | null }
 *   GET  ?jobId=&customer=<name>   → also { suggested: "2026-04 Berger" }: the
 *                                    next number this year, from the folders
 *                                    in "6) Projects/Jobs" (read-only listing)
 *   POST { jobId, jobName, name }  → Apps Script `createJobFolder` makes it
 *                                    (appscript JobFolders.js), then it is
 *                                    linked to the job in job_sources — the
 *                                    same list House Manual and Specs show.
 *                                    No JobTread write.
 *
 * Office + admin: the "office" view (src/lib/views.ts) and the role, here.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const JOB_ID = /^[A-Za-z0-9]{6,32}$/;

export async function GET(req: NextRequest) {
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim() ?? "";
  if (!JOB_ID.test(jobId)) return NextResponse.json({ error: "Pick a job." }, { status: 400 });
  const found = pickJobFolder(await listJobSources(jobId));
  const folder = found ? { id: found.id, name: found.name, url: found.url } : null;
  const customer = req.nextUrl.searchParams.get("customer");
  if (customer === null || folder) return NextResponse.json({ folder });

  const year = Number(orgDay(new Date().toISOString()).slice(0, 4));
  const client = clientShortName(customer);
  // Read-only, so a failed listing still suggests a name: number 01.
  const r = await callAppsScript<{ ok?: boolean; children?: { name: string; isFolder: boolean }[] }>(
    { action: "listDriveFolder", id: JOBS_FOLDER_ID },
    { timeoutMs: 50_000 },
  );
  const names = r.data?.ok ? (r.data.children ?? []).filter((c) => c.isFolder).map((c) => c.name) : [];
  return NextResponse.json({ folder, suggested: jobFolderName(year, nextJobSeq(names, year), client) });
}

export async function POST(req: NextRequest) {
  const denied = await requireOfficeOrAdmin();
  if (denied) return denied;
  let body: { jobId?: unknown; jobName?: unknown; name?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const jobId = String(body.jobId ?? "").trim();
  if (!JOB_ID.test(jobId)) return NextResponse.json({ error: "Pick a job." }, { status: 400 });
  const parts = parseJobFolderName(String(body.name ?? ""));
  if (!parts) return NextResponse.json({ error: "Name it like 2026-04 Berger." }, { status: 400 });
  if (pickJobFolder(await listJobSources(jobId))) {
    return NextResponse.json({ error: "This job already has a folder." }, { status: 409 });
  }
  try {
    // A write: never retried (createJobFolder is not a list/get action).
    const r = await callAppsScriptOrThrow<{ folder: { id: string; name: string; url: string } }>(
      { action: "createJobFolder", jobName: String(body.jobName ?? ""), ...parts },
      { timeoutMs: 55_000 },
    );
    const session = await auth();
    await addJobSource(jobId, { ...r.folder, isFolder: true }, session?.user?.email ?? "");
    return NextResponse.json({ folder: r.folder });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    // A name already used is the one refusal the office can fix; the rest
    // (including an Apps Script deploy that predates the action) read the same.
    const error = /already exists/i.test(m) ? m : "";
    return NextResponse.json({ error }, { status: 502 });
  }
}
