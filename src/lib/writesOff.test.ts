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
];

const src = (r: string) => readFileSync(join(__dirname, "..", "app", "api", r, "route.ts"), "utf8");

describe("Apps Script write routes check the writes switch", () => {
  it.each(ROUTES)("/api/%s calls writesEnabled() before Apps Script", (r) => {
    const s = src(r);
    expect(s).toMatch(/import \{[^}]*\bwritesEnabled\b[^}]*\} from "@\/lib\/config"/);
    const gate = s.indexOf("writesEnabled()");
    expect(gate).toBeGreaterThan(-1);
    // The write call comes after the gate. (A read such as GET listTasks may
    // come before it; the last Apps Script call in each file is the write.)
    const calls = [...s.matchAll(/callAppsScript(?:Response|OrThrow)?(?:<[^(\n]*>)?\(/g)].map((m) => m.index ?? -1);
    const lastCall = Math.max(-1, ...calls);
    expect(lastCall).toBeGreaterThan(gate);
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
