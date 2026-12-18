import type { TripPoint } from "@/lib/mileageTrip";
import type { SaveReply } from "@/lib/mileageOutbox";
import { placeLabel, type PlaceMatch } from "@/lib/mileagePlace";

export interface Employee {
  name: string;
  position: string;
  id: string;
  email?: string;
}

export interface JobRef {
  id: string;
  name: string;
  customer?: string;
  address?: string;
  lat?: number | null;
  lng?: number | null;
  phase?: string | null;
}

export interface Project {
  id: string;
  label: string;
  lat: number | null;
  lng: number | null;
}

export type MileageTab = "record" | "manual" | "history";

export interface StartFix {
  startLat: number;
  startLng: number;
  startTime: string; // ISO
}

export type Waypoint = TripPoint;

export interface Summary {
  miles: number | null;
  startAddress: string;
  endAddress: string;
  via: string;
  stops: number;
  durationMin: number;
  jobLabel: string;
  purpose: string;
  startLatLng: string; // "lat,lng" for the route map
  endLatLng: string;
  polyline: string;
  warning?: string;
}

export interface TripResult {
  ok?: boolean;
  tripId?: string;
  miles?: number | null;
  date?: string;
  startAddress?: string;
  endAddress?: string;
  via?: string;
  stops?: number;
  polyline?: string;
  warning?: string;
  error?: string;
}

// A job site farther from the GPS fix than this is not "nearest".
export const MAX_SITE_KM = 1;

// Where this device's last hand-entered trip started. It is the From field's
// default next time — most drives start at the shop or at home.
const LS_LAST_FROM = "mileage.lastFrom";

export function readLastFrom(): string {
  try {
    return localStorage.getItem(LS_LAST_FROM) ?? "";
  } catch {
    return "";
  }
}

export function saveLastFrom(place: string) {
  if (!place || isLatLng(place.replace(/\s+/g, ""))) return;
  try {
    localStorage.setItem(LS_LAST_FROM, place);
  } catch {}
}

/** A job's street address without Google's trailing ", USA". */
// A From/To field's text as Google should route it: a named job becomes its
// address. An ambiguous name or a job with no address is an error to show.
export function routeTarget(field: string, text: string, match: PlaceMatch): { place: string; error: string } {
  if (match.kind === "ambiguous") {
    const names = match.jobs.slice(0, 4).map(placeLabel).join("; ");
    return { place: "", error: `${field}: "${text.trim()}" fits ${match.jobs.length} jobs (${names}). Type more of the name.` };
  }
  if (match.kind === "named" && !match.address) {
    return { place: "", error: `${field}: ${match.label} has no address in JobTread. Type the address instead.` };
  }
  return { place: match.kind === "named" ? match.address : text.trim(), error: "" };
}

// What the trip log records: a named place reads "Shop — 4223 Center Rd, …".
export function savedPlace(text: string, match: PlaceMatch): string {
  if (match.kind !== "named") return text.trim();
  return match.address ? `${match.label} — ${match.address}` : match.label;
}

export const jobAddr = (j: JobRef | null | undefined) => (j?.address ?? "").replace(/,\s*USA$/i, "").trim();

// Auto-tracking: drop a breadcrumb only when it's this far from the last one (km)
// — filters GPS jitter and idling. The Routes API caps intermediates at 25, so
// we downsample the trail to this many before requesting the route.
export const TRAIL_MIN_GAP_KM = 0.08;
export const MAX_INTERMEDIATES = 23;

// How long to sit on a change before mirroring the open trip to the server, and
// the longest the debounce may hold it back while breadcrumbs keep arriving.
export const SERVER_DEBOUNCE_MS = 4000;
export const SERVER_MAX_WAIT_MS = 45000;

// Great-circle distance in km — reused from the tools page to label the nearest
// job site (display only; the billed miles come from Google Directions).
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function getPosition(opts: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This device can't share its location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, opts);
  });
}

/**
 * The fix for a trip endpoint, in two attempts. First ask for a fresh
 * high-accuracy one. If the phone cannot produce it in time — a metal shop, a
 * garage, a canyon, a cold GPS chip — fall back to a coarse fix up to a minute
 * old rather than losing the whole trip. A DENIED permission is never retried:
 * that is an answer, not a timeout.
 */
export async function getTripFix(): Promise<GeolocationPosition> {
  try {
    return await getPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  } catch (e) {
    if ((e as GeolocationPositionError)?.code === 1) throw e;
    return getPosition({ enableHighAccuracy: false, timeout: 12000, maximumAge: 60000 });
  }
}

export function geoError(e: unknown): string {
  const err = e as GeolocationPositionError | Error | undefined;
  if (err && "code" in err) {
    if (err.code === 1) return "Location permission was denied. Allow location for this site, then try again.";
    if (err.code === 2) return "Location is unavailable right now — move to open sky and try again.";
    if (err.code === 3) return "Getting your location timed out — try again.";
  }
  return err instanceof Error ? err.message : "Could not get your location.";
}

export function fmtDuration(min: number): string {
  if (!Number.isFinite(min) || min < 0) return "";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}h ${m}m` : `${m} min`;
}

export const jobRefLabel = (j: JobRef) => (j.customer ? `${j.customer} - ${j.name}` : j.name);

const LATLNG_RE = /^-?\d{1,3}(\.\d+)?,-?\d{1,3}(\.\d+)?$/;
export const isLatLng = (s: string) => LATLNG_RE.test(s);

// Local date as YYYY-MM-DD for the manual-entry <input type="date"> default.
export function today(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// The Record tab's one-tap purposes, under the Purpose box.
export const PURPOSE_CHIPS = ["Material pickup", "Site visit", "Shop", "Dump run"];

// Current month as YYYY-MM for the history month dropdown default.
export function thisMonth(): string {
  return today().slice(0, 7);
}

// A stable per-trip key so a save that's retried (e.g. after a dropped signal)
// doesn't create a duplicate — the server dedupes on it.
export function genKey(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {}
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// The sheet's Date cell as YYYY-MM-DD. Sheets often re-reads the written
// "2026-07-22" as a date and shows it as "7/22/2026"; both come back here.
// Same rule as _mlgMonthKey in the Apps Script Mileage.js.
export function isoDate(display: string): string {
  const s = display.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return "";
}

export const monthOf = (display: string) => isoDate(display).slice(0, 7);

// What a logged trip shows after it is saved: the miles, the map for a GPS
// trip, and the From / Via / To / Job / Purpose lines.
// The summary screen for a save that landed, built from what was sent and what
// came back — the same for a save sent here and one the outbox sent later.
export function summaryFrom(body: Record<string, unknown>, reply: SaveReply): Summary {
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const st = Date.parse(str(body.startTime));
  const et = Date.parse(str(body.endTime));
  const durationMin = Number.isFinite(st) && Number.isFinite(et) ? Math.max(0, Math.round((et - st) / 60000)) : 0;
  const miles = typeof reply.miles === "number" ? reply.miles : null;
  const common = { durationMin, jobLabel: str(body.jobLabel), purpose: str(body.purpose) };
  if (body.manual === true) {
    // The zero-mile trip, saved as a round trip: From → To → From.
    const from = str(body.startAddress);
    return {
      ...common,
      miles: miles ?? (Number(body.miles) || null),
      startAddress: from,
      endAddress: from,
      via: str(body.endAddress),
      stops: 0,
      startLatLng: "",
      endLatLng: "",
      polyline: "",
    };
  }
  return {
    ...common,
    miles,
    startAddress: str(reply.startAddress),
    endAddress: str(reply.endAddress),
    via: str(reply.via),
    stops: typeof reply.stops === "number" ? reply.stops : Number(body.stops) || 0,
    startLatLng: `${body.startLat},${body.startLng}`,
    endLatLng: `${body.endLat},${body.endLng}`,
    polyline: str(reply.polyline),
    warning: typeof reply.warning === "string" && reply.warning ? reply.warning : undefined,
  };
}
