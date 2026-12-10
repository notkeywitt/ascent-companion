import { NextRequest, NextResponse, after } from "next/server";

import { auth } from "@/auth";
import { callAppsScript } from "@/lib/appsScript";
import { reverseGeocode } from "@/lib/mileageRoute";
import { readJtUserLink, resolveJtUserLink } from "@/lib/jtUserLink";
import { dbMileageList, mileageDbReads, mileageDbWrites, mirrorMileageWrite } from "@/lib/sheetTables";
import { scopeMileageList, seesAllMileage, type MileageList } from "@/lib/mileageScope";
import { claimSave, closeOpenTrip, finishSave } from "@/lib/mileageSaves";
import { logDriver } from "@/lib/mileageDriver";
import type { Role } from "@/lib/views";

// Proxy to the Apps Script web app's mileage actions. The one-tap flow captures
// two GPS points + timestamps on the phone; this route turns them into an
// auditable trip: it calls the Routes API for driving miles (+ a best-effort
// reverse geocode for the start/end addresses), stamps the signed-in user, then
// forwards the finished trip to Apps Script, which appends one row to the
// Project Database "Mileage" tab. Apps Script holds the Sheets grant; the secret
// + the Maps key stay server-side.
//
// Env (secret shared with /api/email, /api/employees, /api/tool-tracker):
//   APPS_SCRIPT_SYNC_URL    — the Apps Script web-app /exec URL
//   APPS_SCRIPT_SYNC_SECRET — must equal Script Property SYNC_TRIGGER_SECRET
//   GOOGLE_MAPS_API_KEY     — Maps Platform key; enable the Routes API (miles)
//                             and, for addresses, the Geocoding API
//
//   GET  → { ok, headers, trips }                              (history view)
//   POST { startLat,startLng,startTime, endLat,endLng,endTime,
//          jobId?, jobLabel?, purpose?, driver? }              (GPS trip)
//        → { ok, tripId, miles, date, startAddress, endAddress, warning? }
//   POST { manual:true, miles, date?, jobId?, jobLabel?, purpose?, driver?,
//          startAddress?, endAddress?, roundTrip? }
//        → { ok, tripId, miles, date }                         (hand-entered — no GPS)
//        The addresses come from /api/mileage/route-miles when the driver had
//        Google figure the miles. A round trip saves as From → To → From.
//
// ONE ROW PER TRIP. The phone keeps a save it has not seen confirmed and sends
// it again later (lib/mileageOutbox.ts), so a POST with a `clientKey` is
// claimed first (lib/mileageSaves.ts): a key already saved answers the first
// reply again (200), a key still saving answers 409, and a key whose first save
// ended unknown is looked up on the sheet before anything is written.
//
// Distance is the route Google would drive between the two endpoints — accurate
// for a simple A→B trip, not a traced path. If Directions is unavailable the
// trip STILL saves (miles null) with a warning, so no data is lost.
export const dynamic = "force-dynamic";

type LatLng = { lat: number; lng: number };

interface DirectionsResult {
  miles: number | null;
  startAddress: string;
  endAddress: string;
  via: string; // intermediate stop addresses joined " → " (best-effort)
  polyline: string; // encoded route geometry for the static map
  warning?: string;
}

// Driving distance via the Routes API (the legacy Directions API is being
// retired and most projects can no longer enable it). Street addresses come
// from a best-effort reverse geocode (Geocoding API), so the miles still work
// even if only the Routes API is enabled. Never throws — on failure it returns
// miles null + a warning so the trip is still logged.
async function drivingDistance(
  origin: LatLng,
  dest: LatLng,
  intermediates: LatLng[] = [],
  stopsForVia: LatLng[] = [],
): Promise<DirectionsResult> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) {
    return { miles: null, startAddress: "", endAddress: "", via: "", polyline: "", warning: "GOOGLE_MAPS_API_KEY is not set — miles not computed." };
  }

  // Addresses are optional; fetch start/end + the driver's MARKED stops (not the
  // auto-tracked breadcrumbs) alongside the distance, and never let them block
  // the result.
  const [startAddress, endAddress, ...viaAddrs] = await Promise.all([
    reverseGeocode(origin, key),
    reverseGeocode(dest, key),
    ...stopsForVia.map((p) => reverseGeocode(p, key)),
  ]);
  const via = viaAddrs.filter(Boolean).join(" → ");

  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.polyline.encodedPolyline",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: dest.lat, longitude: dest.lng } } },
        // Stops the driver marked along the way — the route (and its total
        // distance) runs origin → stop → … → destination as one trip.
        intermediates: intermediates.map((p) => ({
          location: { latLng: { latitude: p.lat, longitude: p.lng } },
        })),
        travelMode: "DRIVE",
      }),
    });
    const data = (await res.json()) as {
      routes?: { distanceMeters?: number; polyline?: { encodedPolyline?: string } }[];
      error?: { message?: string; status?: string };
    };
    if (data.error || !data.routes?.[0]) {
      const msg = data.error?.message || data.error?.status || "no route found";
      return { miles: null, startAddress, endAddress, via, polyline: "", warning: `Routes API: ${msg} — trip saved without miles.` };
    }
    const meters = data.routes[0].distanceMeters ?? 0;
    const polyline = data.routes[0].polyline?.encodedPolyline ?? "";
    return { miles: Math.round((meters / 1609.344) * 10) / 10, startAddress, endAddress, via, polyline };
  } catch (e) {
    return {
      miles: null,
      startAddress,
      endAddress,
      via,
      polyline: "",
      warning: `Routes request failed (${e instanceof Error ? e.message : "unknown"}) — trip saved without miles.`,
    };
  }
}

// The From/To of a hand-entered trip, in the sheet's Start/Via/End columns. A
// round trip goes out and comes back, so it reads From → To → From.
function manualRoute(body: Record<string, unknown>) {
  const from = String(body.startAddress ?? "").trim().slice(0, 300);
  const to = String(body.endAddress ?? "").trim().slice(0, 300);
  if (!from && !to) return {};
  if (body.roundTrip === true && from && to) return { startAddress: from, via: to, endAddress: from };
  return { startAddress: from, endAddress: to };
}

// Stage 7 copy, off by default (lib/sheetTables.ts). It re-reads the sheet:
// `logMileage` does not answer with the row it wrote. After the reply, unless
// the history reads the DB: then it is awaited so the next read shows the trip,
// and a failed copy comes back as a warning (the trip is saved on the sheet).
const COPY_WARNING = "Trip saved, but it may take a few minutes to show in your history.";
async function copyToDb(data: unknown, requesterEmail: string): Promise<string | undefined> {
  if (!mileageDbWrites() || (data as { ok?: boolean } | null)?.ok === false) return;
  if (!mileageDbReads()) {
    after(() => mirrorMileageWrite(requesterEmail));
    return;
  }
  return (await mirrorMileageWrite(requesterEmail)) ? undefined : COPY_WARNING;
}
const withWarning = (data: unknown, warning?: string) =>
  warning ? { ...((data ?? {}) as Record<string, unknown>), warning } : data;

export async function GET(req: NextRequest) {
  // The requester's identity is taken from the session server-side; the client
  // cannot spoof it. Apps Script scopes by its own admin email list; the
  // companion role then narrows it again (lib/mileageScope): only admin and
  // office see every driver. The user filter is honored only for them. With the
  // Stage 7 read flip on, the DB answers and only the companion role scopes it.
  const session = await auth();
  const requesterEmail = session?.user?.email ?? "";
  const role = session?.user?.role;
  const all = seesAllMileage(role);
  const month = req.nextUrl.searchParams.get("month") ?? "";
  const user = all ? (req.nextUrl.searchParams.get("user") ?? "") : "";

  const out = await readScopedList(role, requesterEmail, month, user);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out.list, { status: 200 });
}

/** The trip list this person may see (companion role applied on top of Apps Script's own scope). */
async function readScopedList(role: Role | undefined, requesterEmail: string, month: string, user: string) {
  const all = seesAllMileage(role);
  if (mileageDbReads()) {
    const link = all ? null : await readJtUserLink(requesterEmail);
    return { list: await dbMileageList({ all, email: requesterEmail, myName: link?.name ?? "" }, { month, user }) };
  }
  const [result, link] = await Promise.all([
    callAppsScript({ action: "listMileage", requesterEmail, month, user }),
    all ? Promise.resolve(null) : readJtUserLink(requesterEmail),
  ]);
  if (result.error) return { error: result.error, status: result.status };
  return {
    list: scopeMileageList((result.data ?? {}) as MileageList, { role, email: requesterEmail, myName: link?.name ?? "" }),
  };
}

// PATCH { tripId, clientKey?, fields:{ date?, jobId?, jobLabel?, purpose?,
//         miles?, startAddress?, endAddress? } } → { ok, trip }
// Edits one logged trip from the history list. Apps Script decides who may
// edit it (an admin: any trip; anyone else: their own), from the session email.
const EDIT_KEYS = ["date", "jobId", "jobLabel", "purpose", "miles", "startAddress", "endAddress"] as const;

export async function PATCH(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const session = await auth();
  const requesterEmail = session?.user?.email ?? "";
  if (!requesterEmail) return NextResponse.json({ error: "Sign in to edit a trip." }, { status: 401 });

  const tripId = String(body.tripId ?? "").trim();
  if (!tripId) return NextResponse.json({ error: "tripId is required." }, { status: 400 });
  const raw = (body.fields ?? {}) as Record<string, unknown>;
  const fields: Record<string, string | number> = {};
  for (const k of EDIT_KEYS) {
    if (raw[k] === undefined) continue;
    fields[k] = k === "miles" ? Number(raw[k]) : String(raw[k] ?? "");
  }
  if ("miles" in fields && !(Number.isFinite(fields.miles) && (fields.miles as number) > 0)) {
    return NextResponse.json({ error: "Enter the miles driven (greater than 0)." }, { status: 400 });
  }

  // Apps Script decides "admin" from its own email list. The companion role is the second lock:
  // only office and admin edit another driver's trip; everyone else must find it in their own list.
  const role = session?.user?.role;
  if (!seesAllMileage(role)) {
    const mine = await readScopedList(role, requesterEmail, "", "");
    if ("error" in mine) return NextResponse.json({ error: mine.error }, { status: mine.status });
    if (!(mine.list.trips ?? []).some((t) => String(t["TripID"] ?? "").trim() === tripId)) {
      return NextResponse.json({ error: "You can only edit your own trips." }, { status: 403 });
    }
  }

  const result = await callAppsScript({
    action: "updateMileage",
    requesterEmail,
    tripId,
    clientKey: String(body.clientKey ?? ""),
    fields,
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(withWarning(result.data, await copyToDb(result.data, requesterEmail)), { status: 200 });
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON." }, { status: 400 });
  }

  // Attribute the trip to the signed-in user, not to anything the client sends.
  const session = await auth();
  const loggedBy = session?.user?.email ?? "";
  // The driver is the signed-in person's roster name. Only office and admin may name another driver.
  const role = session?.user?.role;
  const rosterName = seesAllMileage(role) ? "" : ((await resolveJtUserLink(loggedBy))?.name ?? "");
  const driver = logDriver(role, body.driver, rosterName);

  const clientKey = String(body.clientKey ?? "").trim();

  // Manual entry: miles typed by hand, no GPS — no Directions call, just log it.
  if (body.manual === true) {
    const miles = Number(body.miles);
    if (!Number.isFinite(miles) || miles <= 0) {
      return NextResponse.json({ error: "Enter the miles driven (greater than 0)." }, { status: 400 });
    }
    const early = await claimed(clientKey, loggedBy, body);
    if (early) return early;
    const manual = await callAppsScript({
      action: "logMileage",
      manual: true,
      miles,
      date: body.date ?? "",
      driver: body.driver ?? "",
      loggedBy,
      jobId: body.jobId ?? "",
      jobLabel: body.jobLabel ?? "",
      purpose: body.purpose ?? "",
      ...manualRoute(body),
      clientKey: String(body.clientKey ?? ""),
    });
    if (manual.error) {
      await finishSave(clientKey, "failed");
      return NextResponse.json({ error: manual.error }, { status: manual.status });
    }
    await settled(clientKey, loggedBy, manual.data);
    return NextResponse.json(withWarning(manual.data, await copyToDb(manual.data, loggedBy)), { status: 200 });
  }

  const startLat = Number(body.startLat);
  const startLng = Number(body.startLng);
  const endLat = Number(body.endLat);
  const endLng = Number(body.endLng);
  if (![startLat, startLng, endLat, endLng].every(Number.isFinite)) {
    return NextResponse.json({ error: "Valid start/end coordinates are required." }, { status: 400 });
  }

  // Route-shaping points in travel order — the driver's marked stops plus any
  // auto-tracked trail breadcrumbs (already downsampled by the client to fit the
  // Routes API's intermediate cap). Keep only valid coordinates.
  const waypoints: LatLng[] = (Array.isArray(body.waypoints) ? body.waypoints : [])
    .map((w) => ({ lat: Number((w as Record<string, unknown>)?.lat), lng: Number((w as Record<string, unknown>)?.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  // "Stops" (stored) = the meaningful stops the driver marked, sent explicitly;
  // the trail breadcrumbs shape the route but aren't counted as stops.
  const stopsRaw = Number(body.stops);
  const stops = Number.isFinite(stopsRaw) ? stopsRaw : waypoints.length;

  // Only the marked stops get reverse-geocoded for the "Via" text (not every
  // auto-tracked breadcrumb).
  const stopPoints: LatLng[] = (Array.isArray(body.stopPoints) ? body.stopPoints : [])
    .map((w) => ({ lat: Number((w as Record<string, unknown>)?.lat), lng: Number((w as Record<string, unknown>)?.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  const early = await claimed(clientKey, loggedBy, body);
  if (early) return early;

  const dir = await drivingDistance({ lat: startLat, lng: startLng }, { lat: endLat, lng: endLng }, waypoints, stopPoints);

  const result = await callAppsScript({
    action: "logMileage",
    driver: body.driver ?? "",
    loggedBy,
    jobId: body.jobId ?? "",
    jobLabel: body.jobLabel ?? "",
    purpose: body.purpose ?? "",
    startTime: body.startTime ?? "",
    endTime: body.endTime ?? "",
    startLat,
    startLng,
    endLat,
    endLng,
    startAddress: dir.startAddress,
    endAddress: dir.endAddress,
    miles: dir.miles,
    distanceSource: dir.miles == null ? "unavailable" : "google_routes",
    stops,
    via: dir.via,
    polyline: dir.polyline,
    clientKey,
  });
  if (result.error) {
    await finishSave(clientKey, "failed");
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  const copyWarning = await copyToDb(result.data, loggedBy);

  // Merge the computed address/miles/stops + any warning into the reply so the
  // summary screen can show them (and its map) without a second round-trip.
  const data = (result.data ?? {}) as Record<string, unknown>;
  const reply = {
    ...data,
    startAddress: dir.startAddress,
    endAddress: dir.endAddress,
    via: dir.via,
    stops,
    polyline: dir.polyline,
    warning: [dir.warning, copyWarning].filter(Boolean).join(" ") || undefined,
  };
  await settled(clientKey, loggedBy, reply);
  return NextResponse.json(reply, { status: 200 });
}

/** The reply for a key that must not be saved again, or null to go ahead. */
async function claimed(clientKey: string, email: string, body: Record<string, unknown>) {
  const c = await claimSave(clientKey, email, body);
  if (c.kind === "saved") {
    await closeOpenTrip(email, clientKey);
    return NextResponse.json(c.result, { status: 200 });
  }
  if (c.kind === "busy") {
    return NextResponse.json({ error: "This trip is still saving.", busy: true }, { status: 409 });
  }
  if (c.kind === "unchecked") return NextResponse.json({ error: c.error }, { status: 503 });
  return null;
}

/** Record the outcome of an Apps Script save that answered. */
async function settled(clientKey: string, email: string, data: unknown) {
  if ((data as { ok?: boolean } | null)?.ok === false) {
    await finishSave(clientKey, "failed");
    return;
  }
  await finishSave(clientKey, "saved", data);
  await closeOpenTrip(email, clientKey);
}
