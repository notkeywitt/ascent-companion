/**
 * The photo cap on the two time routes (/api/employee-time and its ./clock).
 * The phone (EmployeeTimeClient MAX_PHOTOS) and appscript (TET_MAX_PHOTOS)
 * both allow 8, and the phone shrinks each to a 1600px JPEG first. Vercel
 * refuses a body over 4.5 MB before a route runs; 4 MB of base64 leaves room
 * for the rest of the JSON.
 */
export const MAX_PHOTOS = 8;
export const MAX_PHOTO_CHARS = 4_000_000;

/** The refusal for a photo set past the cap, else null. */
export function photoLimitError(photos: { base64?: string }[]): string | null {
  const chars = photos.reduce((n, p) => n + String(p.base64 ?? "").length, 0);
  return photos.length > MAX_PHOTOS || chars > MAX_PHOTO_CHARS
    ? "Too many or too large photos. Send up to 8, about 4 MB in all. Remove a photo and try again."
    : null;
}
