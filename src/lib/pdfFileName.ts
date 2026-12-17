/**
 * The name a downloaded PDF is saved under.
 *
 * The clean name lives in Google Drive ("01 00 00 - $8595.46 - Links Trailer
 * Sales Ascent UNMATCHED FROM JT.pdf"). Every PDF the app hands back uses that
 * name, never a token or an opaque id. Only characters that break a file path
 * or a download header are changed; spaces, "$", "#", "&" and the like stay.
 */

/** Drive ids, signed tokens and hashes: one long unbroken run of letters and digits. */
function looksOpaque(name: string): boolean {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  if (/\s/.test(base)) return false;
  if (/^[0-9a-f]{16,}$/i.test(base)) return true;
  return base.length >= 24 && /^[\w-]+$/.test(base) && /\d/.test(base) && /[A-Za-z]/.test(base);
}

/** Strips only what a path or header can't carry: / \ quotes and control characters. */
export function cleanFileName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[/\\]+/g, "-")
    .replace(/["\u201c\u201d]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 180)
    .trim();
}

/**
 * Picks the first usable name (Drive's own file name first), cleans it and makes
 * sure it ends in `.pdf`. With none, `fallback` (a plain title like "Spec list")
 * is used instead.
 */
export function resolvePdfFileName(candidates: Array<string | null | undefined>, fallback = "Document"): string {
  const pick = (list: Array<string | null | undefined>) => {
    for (const c of list) {
      const n = cleanFileName(typeof c === "string" ? c : "");
      if (n && !looksOpaque(n)) return n;
    }
    return "";
  };
  const name = pick(candidates) || pick([fallback]) || "Document";
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

/**
 * Content-Disposition for a file: a plain fallback for old browsers and the full
 * UTF-8 name in `filename*`. `download` saves it; otherwise it opens in the browser.
 */
export function contentDisposition(fileName: string, download: boolean): string {
  const name = cleanFileName(fileName) || "Document.pdf";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
