import { NextRequest, NextResponse } from "next/server";
import { callAppsScript } from "@/lib/appsScript";
import { writesEnabled } from "@/lib/config";

/**
 * SUNSET JOB RULES — "this Sunset account always bills to this job." Edited from
 * the Sunset Statements page; gated with it (the `payments` view covers
 * /api/sunset-statements).
 *
 *   GET                             → { rules, jobs } — appscript `listSunsetJobRules`
 *   POST { rules:[{account, jobId}] } → appscript `saveSunsetJobRules`: replaces the list
 *
 * The rules sit on the config spreadsheet's "Sunset Job Rules" tab. Ingestion
 * reads them when a Sunset invoice names an account with more than one job, and
 * pushes the bill to the ruled job instead of holding it for a pick. Saving is a
 * sheet write, not a JobTread write, but it decides where future bills land in
 * JobTread, so POST rides `writesEnabled()`.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NEEDS_DEPLOY =
  "The Apps Script web app does not have Sunset job rules yet. Deploy ascent-appscript, then try again.";

interface SunsetJobRule {
  account: string;
  projectId: string;
  job: string;
  jtJobId: string;
}
interface SunsetRuleJob {
  jobId: string;
  projectId: string;
  name: string;
  customer: string;
}

function refused(raw: string) {
  return NextResponse.json({ error: /unknown action/i.test(raw) ? NEEDS_DEPLOY : raw }, { status: 502 });
}

export async function GET() {
  const r = await callAppsScript<{ ok?: boolean; rules?: SunsetJobRule[]; jobs?: SunsetRuleJob[]; error?: string }>(
    { action: "listSunsetJobRules" },
    { timeoutMs: 25_000 },
  );
  if (r.error) return NextResponse.json({ error: r.error }, { status: r.status });
  if (!r.data?.ok) return refused(String(r.data?.error || "Could not read the Sunset job rules."));
  return NextResponse.json({ rules: r.data.rules ?? [], jobs: r.data.jobs ?? [] });
}

export async function POST(req: NextRequest) {
  if (!writesEnabled()) {
    return NextResponse.json({ error: "Writes are off in this copy of the app." }, { status: 403 });
  }
  let body: { rules?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  if (!Array.isArray(body.rules)) {
    return NextResponse.json({ error: "Pass a list of rules." }, { status: 400 });
  }
  const rules = body.rules.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return { account: String(o.account ?? "").trim(), jobId: String(o.jobId ?? "").trim() };
  });
  const r = await callAppsScript<{ ok?: boolean; rules?: SunsetJobRule[]; error?: string }>(
    { action: "saveSunsetJobRules", rules },
    { timeoutMs: 25_000, retry: false },
  );
  if (r.error) return NextResponse.json({ error: r.error }, { status: r.status });
  if (!r.data?.ok) return refused(String(r.data?.error || "Could not save the Sunset job rules."));
  return NextResponse.json({ ok: true, rules: r.data.rules ?? [] });
}
