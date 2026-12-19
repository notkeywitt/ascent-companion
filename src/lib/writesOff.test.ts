import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { WRITES_OFF_MESSAGE, writesOffResponse } from "./writesOff";

/**
 * QBO_MONEY_AUDIT 2.11: these routes write JobTread through Apps Script, and
 * used to skip the preview's writes switch. Each must check `writesEnabled()`
 * before it calls Apps Script. A static check, so a later edit cannot drop it.
 */
const ROUTES = [
  "reassign-job",
  "change-vendor",
  "uncaptured",
  "email",
  "needs-project",
  "historical-cost",
  "actions",
  "jt-sync",
  // Phase 1 audit finding 4: the one route 2.11 missed.
  "jobs-hub/scan-bills",
  // Slice 5 audit (2026-12-19): gated already, now locked here too.
  "bill-void",
  "invoice-draft",
  "lswdd",
  "vendor-create",
  // Slice 9 (2026-12-19): bill-clone was gated, stuck-vendors gated now.
  "bill-clone",
  "stuck-vendors",
];

// POST makes sheet-only Apps Script calls (dismiss, link, forget) before its
// gate. For these the last POST call, the JobTread push, must follow the gate.
// Every other route: no Apps Script call in POST may come before the gate.
const SHEET_CALLS_BEFORE_GATE = new Set(["uncaptured", "needs-project", "lswdd"]);

const src = (r: string) => readFileSync(join(__dirname, "..", "app", "api", r, "route.ts"), "utf8");

// The POST handler's source: from its export to the next top-level export.
const postOf = (s: string) => {
  const at = s.search(/export async function POST\b/);
  if (at < 0) return "";
  const next = s.slice(at + 1).search(/\nexport /);
  return next < 0 ? s.slice(at) : s.slice(at, at + 1 + next);
};

describe("Apps Script write routes check the writes switch", () => {
  it("locks 15 routes", () => expect(ROUTES).toHaveLength(15));

  it.each(ROUTES)("/api/%s calls writesEnabled() in POST before Apps Script", (r) => {
    const s = src(r);
    expect(s).toMatch(/import \{[^}]*\bwritesEnabled\b[^}]*\} from "@\/lib\/config"/);
    const post = postOf(s);
    expect(post).not.toBe("");
    const gate = post.indexOf("writesEnabled()");
    expect(gate).toBeGreaterThan(-1);
    // A GET read (listTasks, listStuckVendors) may call Apps Script anywhere;
    // only the POST handler is checked.
    const calls = [...post.matchAll(/callAppsScript(?:Response|OrThrow)?(?:<[^(\n]*>)?\(/g)].map((m) => m.index ?? -1);
    if (SHEET_CALLS_BEFORE_GATE.has(r)) {
      expect(Math.max(-1, ...calls)).toBeGreaterThan(gate);
    } else {
      for (const c of calls) expect(c).toBeGreaterThan(gate);
    }
  });
});

describe("writesOffResponse", () => {
  it("is a refusal every page shows as an error, never a success", async () => {
    const r = writesOffResponse();
    expect(r.status).toBe(409);
    const j = await r.json();
    expect(j).toMatchObject({ ok: false, previewed: true, wrote: false, error: WRITES_OFF_MESSAGE });
  });
});
