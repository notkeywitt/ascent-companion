import { callAppsScriptResponse } from "@/lib/appsScript";
import { writesEnabled } from "@/lib/config";
import { writesOffResponse } from "@/lib/writesOff";

// "Check for Bills": runs the Apps Script `_JT Invoice ...` Gmail scan now instead of
// waiting for its 15-minute trigger. Each tagged email becomes a draft bill. A write,
// so appsScript.ts never retries it (the action is not a get/list), and the
// writes switch stops it like every other Apps Script write route (src/lib/writesOff.ts).
export const maxDuration = 300;

export async function POST() {
  if (!writesEnabled()) return writesOffResponse();
  return callAppsScriptResponse({ action: "scanInvoiceTags" }, { timeoutMs: 280_000 });
}
