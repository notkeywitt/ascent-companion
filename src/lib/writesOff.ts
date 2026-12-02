/**
 * The answer a write route gives when JobTread writes are off (`writesEnabled()`
 * in src/lib/config.ts — the phone preview turns them off).
 *
 * Routes that write through Apps Script used to skip the switch, so a tap on
 * the preview changed live JobTread (QBO_MONEY_AUDIT 2.11). Every one of them
 * now returns this before it calls Apps Script.
 *
 * A 409 with `ok: false` and an `error`, so every page that already shows an
 * Apps Script error shows this one, and none mistakes it for a success.
 */
import { NextResponse } from "next/server";

export const WRITES_OFF_MESSAGE =
  "JobTread writes are off on this version of the app (a preview), so nothing was changed.";

export function writesOffResponse(extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json(
    { ok: false, previewed: true, wrote: false, error: WRITES_OFF_MESSAGE, ...extra },
    { status: 409 },
  );
}
