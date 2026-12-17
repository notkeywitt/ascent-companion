import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { docProblem } from "@/lib/companyDetailsRules";
import { cleanFormUrl, WAIVER_FORM_KEYS, type WaiverFormKey, type WaiverKind } from "@/lib/lienWaivers";
import { deleteWaiver, readForms, readWaiverRows, saveForm, saveWaiver } from "@/lib/lienWaiverStore";

/**
 * Lien waivers (src/lib/lienWaivers.ts) — the Bills page's Lien Waivers tab.
 *
 *   GET                 → { today, since, rows: WaiverRow[], forms }
 *                         every tracked vendor's bills from the past year
 *   GET ?jobId=         → the same for one job, all its bills
 *   POST multipart (billId, kind, on, file?)  → { ok }  record a waiver
 *   POST { billId, kind, on: "" }             → { ok }  take it off
 *   POST { form, url }                        → { ok }  a blank form's link ("" clears)
 *
 * Reads JobTread bills, never writes them: every write here is the companion
 * database. Gated by the "lien-waivers" view (office + admin).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ID = /^[A-Za-z0-9]{6,32}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const asKind = (v: unknown): WaiverKind | null => (v === "conditional" || v === "unconditional" ? v : null);

/** Today in Pacific time, "YYYY-MM-DD". */
const todayPacific = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

export async function GET(req: NextRequest) {
  if (!hasGrant()) return fail("JT_GRANT_KEY is not set.");
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim() ?? "";
  if (jobId && !ID.test(jobId)) return fail("Pick a job.");
  const today = todayPacific();
  const d = new Date(today + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  const since = jobId ? "" : d.toISOString().slice(0, 10);
  try {
    const [rows, forms] = await Promise.all([
      readWaiverRows(getPaveConfig(), jobId ? { jobId } : { sinceIso: since }),
      readForms(),
    ]);
    return NextResponse.json({ today, since, rows, forms });
  } catch (e) {
    console.error("lien-waivers read failed:", e);
    return fail("JobTread didn't answer in time, so the lien waivers couldn't be loaded. Try again in a moment.", 502);
  }
}

export async function POST(req: NextRequest) {
  const by = (await auth())?.user?.email ?? "";
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return fail("Send the file as a form upload.");
    }
    const billId = String(form.get("billId") ?? "");
    const kind = asKind(form.get("kind"));
    const on = String(form.get("on") ?? "");
    if (!ID.test(billId) || !kind || !DATE.test(on)) return fail("Send billId, kind and the date it came in.");
    const file = form.get("file");
    let upload: { name: string; mime: string; bytes: Uint8Array } | undefined;
    if (file instanceof File && file.size > 0) {
      const problem = docProblem(file);
      if (problem) return fail(problem);
      upload = { name: file.name.slice(0, 200), mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
    }
    await saveWaiver({ billId, kind, on, file: upload, by });
    return NextResponse.json({ ok: true });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Body must be JSON.");
  }
  if ("form" in body) {
    const key = String(body.form ?? "");
    const url = cleanFormUrl(body.url);
    if (!WAIVER_FORM_KEYS.has(key)) return fail("No such form.");
    if (url === null) return fail("Paste a link that starts with https://");
    await saveForm(key as WaiverFormKey, url, by);
    return NextResponse.json({ ok: true });
  }
  const billId = String(body.billId ?? "");
  const kind = asKind(body.kind);
  const on = String(body.on ?? "");
  if (!ID.test(billId) || !kind) return fail("Send billId and kind.");
  if (on === "") await deleteWaiver(billId, kind);
  else if (DATE.test(on)) await saveWaiver({ billId, kind, on, by });
  else return fail("The date must be YYYY-MM-DD.");
  return NextResponse.json({ ok: true });
}
