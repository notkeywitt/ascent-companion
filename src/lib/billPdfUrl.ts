import { resolvePdfFileName } from "@/lib/pdfFileName";

/**
 * Links for a bill's PDF that save and open under the stored file name.
 *
 * JobTread's own link (cdn.jobtread.com/<long token>) has no file name in it, so
 * a phone saves it under the token ("izqAeyJ...pdf"). These links go through the
 * app instead, which hands the same bytes back with the real name in the header.
 */

/** The app link for a bill's PDF. `download` saves it; otherwise it opens in the browser. */
export function namedPdfHref(file: { url?: string; name?: string }, download: boolean): string {
  if (!file.url) return "";
  const q = new URLSearchParams({ url: file.url });
  if (file.name) q.set("name", file.name);
  if (download) q.set("download", "1");
  return `/api/bill/pdf?${q.toString()}`;
}

/** Percent-escapes that survived a double encode ("%2520" for a space) are undone, once. */
function decodeOnce(s: string): string {
  if (!/%[0-9a-f]{2}/i.test(s)) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The name to save under: the stored file name, else the last piece of the link
 * if that is a real name (not a token), else "Bill".
 */
export function billPdfName(name: string | null | undefined, url: string): string {
  let last = "";
  try {
    last = decodeOnce(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    /* no usable link name */
  }
  return resolvePdfFileName([name ? decodeOnce(name) : "", last], "Bill");
}

/** Only JobTread's own file host may be fetched for a bill PDF. */
export const isBillPdfUrl = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "cdn.jobtread.com";
  } catch {
    return false;
  }
};
