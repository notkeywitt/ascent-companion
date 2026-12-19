"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { btn } from "@/components/ui";
import { SaveFileLink } from "@/components/SaveFileLink";
import { billPdfName, isBillPdfUrl, namedPdfHref } from "@/lib/billPdfUrl";

/**
 * THE INVOICE VIEWER — how a bill's attached scan is shown, everywhere.
 *
 * ONE RULE: never put the scan in an `<iframe>` on a page. An iframed PDF hands
 * the browser's own viewer a scrollbox inside the page, and the wheel belongs to
 * whatever the pointer happens to be over. Scroll down the /bill page or the
 * recode panel, cross the invoice, and the page stops moving while the PDF
 * scrolls instead. That is the whole reason this file exists.
 *
 * So a scan renders as a flat `<img>`, in the page flow, capped so it cannot set
 * the height of the thing around it. JobTread rasterises the PDF for us — see
 * `flatImageSrc`. Tapping it opens the lightbox: the same image, full screen,
 * with a fit/actual-size toggle. The lightbox is a dialog with nothing behind it
 * to scroll, so scrolling a zoomed image there is the point rather than a trap.
 *
 * MULTI-PAGE. `?page=N` on the rasteriser URL renders page N, 1-based, and
 * answers HTTP 400 past the last page (probed live 2026-09-07 against a 3-page
 * bill: pages 1-3 are JPEG, page 4 is a 400). Nothing in the Pave schema says
 * how many pages a file has, so `usePageCount` asks for the next one until the
 * CDN says no. The pages then sit in a horizontal snap strip — swipe or scroll
 * sideways for page 2 — and the lightbox opens on whichever page you tapped.
 *
 * The original PDF is still one click away, for printing and for anything the
 * rasteriser will not render.
 */

/** A file attached to a bill. Structurally the `BillFile` both callers already
 *  hold — see src/lib/jobtread.ts, which is where `imageUrl` is selected. */
export interface InvoiceFile {
  id: string;
  name?: string;
  type?: string;
  url?: string;
  imageUrl?: string | null;
  /** `imageUrl` renders page 1 only and ignores `?page=` (a Drive thumbnail), so
   *  do not probe for more pages — every probe would answer page 1 again. */
  singlePage?: boolean;
  /** The name Download saves under, when the host knows a better one than
   *  JobTread's (the bill's filed Drive name). */
  saveName?: string;
}

export const isImageFile = (f: InvoiceFile) =>
  /^image\//i.test(f.type ?? "") || /\.(png|jpe?g|gif|webp)$/i.test(f.name ?? "");

/**
 * The src that shows an attachment as a FLAT IMAGE — no viewer, no scrollbox.
 *
 * A scan is already an image, so it is its own answer. A PDF gets JobTread's
 * own rasterised page 1: `file.url({size})` answers `image/jpeg` off the same
 * CDN, `access-control-allow-origin: *` (probe-confirmed 2026-09-03). "" for
 * anything JobTread will not rasterise and that is not an image — that gets a
 * link, not a viewer.
 */
export const flatImageSrc = (f: InvoiceFile) => f.imageUrl || (isImageFile(f) ? f.url : "") || "";

/**
 * The same rasteriser URL, for page `n` (1-based). `imageUrl` already carries
 * `?size=`, so this is always an extra parameter. An actual image has one page
 * and ignores this.
 */
export const pageSrc = (f: InvoiceFile, n: number) => {
  const base = flatImageSrc(f);
  if (!base || n <= 1 || isImageFile(f)) return base;
  return `${base}${base.includes("?") ? "&" : "?"}page=${n}`;
};

// ponytail: a scan longer than this stops at 20 pages rather than probing on
// forever. Raise it if a real vendor ever sends a longer bill.
const MAX_PAGES = 20;

/**
 * How many pages the rasteriser will give us for this file.
 *
 * There is no page count in the Pave schema, and `?page=N` past the end is a
 * 400 — so ask for the next page and believe the answer. Each probe is the very
 * image the strip then shows, so the browser cache makes the second request
 * free.
 */
function usePageCount(file: InvoiceFile) {
  const src = flatImageSrc(file);
  const isPdf = !isImageFile(file) && !file.singlePage;
  const [count, setCount] = useState(1);

  useEffect(() => {
    setCount(1);
    if (!src || !isPdf) return;
    let alive = true;
    const probe = (n: number) => {
      if (!alive || n > MAX_PAGES) return;
      const img = new Image();
      img.onload = () => {
        if (!alive) return;
        setCount(n);
        probe(n + 1);
      };
      // A 400 is the expected end of the document, not a failure to report.
      img.onerror = () => {};
      img.src = pageSrc(file, n);
    };
    probe(2);
    return () => {
      alive = false;
    };
    // `file` is re-created each render by its caller; the URL is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, isPdf]);

  return count;
}

/* --------------------------------------------------------------------- print */

const escHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Print the bill: every rasterised page, one per sheet. The original PDF lives
 * on JobTread's CDN, a different origin, so the browser will not let this page
 * print it directly. The 2048px page images print cleanly at letter size.
 *
 * Same route as the leads sheet (LeadsBoard.printLeads): a hidden iframe on a
 * phone or a plain tab, a new top-level tab inside JobTread's side panel, where
 * window.print() is blocked in-frame. The page prints from `onload`, which waits
 * for every image.
 *
 * A file the rasteriser will not render has no images to print, so its
 * original opens in a new tab and the browser's own viewer prints it.
 */
export function printInvoice(file: InvoiceFile, pages: number) {
  if (!flatImageSrc(file)) {
    if (file.url) window.open(file.url, "_blank", "noopener");
    return;
  }
  const title = escHtml(file.name || "Invoice");
  const imgs = Array.from(
    { length: pages },
    (_, i) => `<img src="${escHtml(pageSrc(file, i + 1))}" alt="page ${i + 1}">`,
  ).join("\n");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
  @page { margin: 0.25in; }
  html, body { margin: 0; padding: 0; background: #fff; }
  img { display: block; width: 100%; height: auto; max-height: 10.4in; object-fit: contain; margin: 0 auto; break-after: page; page-break-after: always; }
  img:last-child { break-after: auto; page-break-after: auto; }
</style></head>
<body onload="window.focus(); window.print();">
${imgs}
</body></html>`;

  const framed = window.top !== window.self;
  if (!framed) {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(frame);
    const fw = frame.contentWindow;
    if (!fw) {
      frame.remove();
      return;
    }
    const remove = () => {
      if (frame.parentNode) frame.remove();
    };
    fw.addEventListener("afterprint", () => setTimeout(remove, 300));
    setTimeout(remove, 60_000); // some mobile browsers never fire afterprint
    fw.document.open();
    fw.document.write(html);
    fw.document.close();
    return;
  }
  const win = window.open("", "_blank");
  if (!win) {
    if (file.url) window.location.assign(file.url); // popup blocked — best effort
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

/**
 * Where "open" and "download" go. A JobTread file goes through the app so it
 * keeps its name; any other link (a Drive PDF) is used as it is, because the
 * app's PDF route only fetches JobTread files and answers anything else with
 * an error page.
 */
const pdfHref = (file: InvoiceFile, download: boolean) => {
  if (!file.url) return "";
  if (isBillPdfUrl(file.url)) return namedPdfHref(file, download);
  const drive = /drive\.google\.com\/file\/d\/([\w-]+)/.exec(file.url);
  return download && drive ? `https://drive.google.com/uc?export=download&id=${drive[1]}` : file.url;
};

/**
 * The Download button for a PDF: saves it under its filed name. A phone, and
 * above all the app on an iPhone home screen, opens a download in a bare viewer
 * with no way out, so there SaveFileLink opens the share sheet (Save to Files)
 * instead. The bytes are JobTread's; only the name is the Drive one.
 */
function PdfDownload({ file }: { file: InvoiceFile }) {
  const named = { url: file.url, name: file.saveName || file.name };
  const href = pdfHref({ ...file, name: named.name }, true);
  if (!href) return null;
  return (
    <SaveFileLink
      href={href}
      name={billPdfName(named.name, file.url ?? "")}
      className={`${btn("secondary", "sm")} shrink-0`}
    >
      Download
    </SaveFileLink>
  );
}

/* ------------------------------------------------------------------ lightbox */

/**
 * The scan, full screen. Fit-to-screen by default; click to jump to actual size
 * and scroll around it. Escape or the backdrop closes it, and the page behind is
 * frozen while it is open so dismissing it puts you back where you were.
 *
 * `page` is which page of a multi-page PDF to open on — the one that was tapped
 * in the strip. ← and → walk the rest.
 *
 * DOCKED. Given `dockLeftOf` (the coding panel), the lightbox fills only the
 * screen to the LEFT of that element, so the bill's lines stay in view beside
 * the scan for coding. The page is not frozen then: the panel still scrolls.
 * With too little room to its left (a phone, a narrow window) it goes full
 * screen as before.
 */
export function InvoiceLightbox({
  file,
  page = 1,
  onClose,
  dockLeftOf,
}: {
  file: InvoiceFile;
  page?: number;
  onClose: () => void;
  dockLeftOf?: RefObject<HTMLElement | null>;
}) {
  const [actual, setActual] = useState(false);
  const [n, setN] = useState(page);
  const pages = usePageCount(file);
  const src = pageSrc(file, n);
  const isPdf = !isImageFile(file);
  /** px from the viewport's right edge to the docked lightbox's right edge, or null for full screen. */
  const [dockRight, setDockRight] = useState<number | null>(null);

  useEffect(() => {
    const measure = () => {
      const left = dockLeftOf?.current?.getBoundingClientRect().left ?? 0;
      // ponytail: 420px is the narrowest scan worth reading beside the panel.
      setDockRight(left >= 420 ? window.innerWidth - left + 8 : null);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [dockLeftOf]);
  const docked = dockRight !== null;

  // A page change re-fits: actual size on page 1 says nothing about page 2.
  useEffect(() => setActual(false), [n]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      // Arrows inside a field move the caret — docked, the panel's fields are live.
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowRight") setN((v) => Math.min(v + 1, pages));
      if (e.key === "ArrowLeft") setN((v) => Math.max(v - 1, 1));
    };
    window.addEventListener("keydown", onKey);
    // Freeze the page underneath: without this the wheel falls through to the
    // page once a fit-to-screen image has no scroll of its own to consume.
    // Not when docked — the panel beside it scrolls with the page.
    const prev = document.body.style.overflow;
    if (!docked) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose, pages, docked]);

  const stepBtn =
    "shrink-0 rounded-control px-2 py-1 text-sm leading-none text-white/80 hover:text-white disabled:opacity-30 disabled:hover:text-white/80";

  // Into <body>: drawn inside the sticky bill pane, the pane's own layer kept
  // it under the lists beside it on the Jobs page.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-black/85"
      style={docked ? { left: "var(--rail-w)", right: dockRight } : undefined}
      role="dialog"
      aria-modal={!docked}
      aria-label={file.name ?? "Invoice"}
      onClick={onClose}
    >
      {/* The bar carries the two things the image cannot: which file this is,
          and the way to the rest of a multi-page PDF. */}
      <div
        className="flex shrink-0 items-center gap-3 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="min-w-0 flex-1 truncate text-xs" title={file.name}>
          {file.name || "Invoice"}
        </span>
        {/* Page stepping, only when there IS another page. ← and → do the same
            thing, so a keyboard never needs the buttons. */}
        {pages > 1 && (
          <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-white/80">
            <button
              type="button"
              className={stepBtn}
              onClick={() => setN((v) => Math.max(v - 1, 1))}
              disabled={n <= 1}
              aria-label="Previous page"
            >
              ‹
            </button>
            page {n} / {pages}
            <button
              type="button"
              className={stepBtn}
              onClick={() => setN((v) => Math.min(v + 1, pages))}
              disabled={n >= pages}
              aria-label="Next page"
            >
              ›
            </button>
          </span>
        )}
        {file.url && (
          <a
            href={isPdf ? pdfHref(file, false) : file.url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 rounded-control px-2 py-1 text-xs font-semibold text-white/90 underline underline-offset-2 hover:text-white"
          >
            {isPdf ? "Open the full PDF ↗" : "Open the original ↗"}
          </a>
        )}
        {file.url && isPdf && (
          <PdfDownload file={file} />
        )}
        {(src || file.url) && (
          <button
            type="button"
            onClick={() => printInvoice(file, pages)}
            aria-label="Print"
            title={pages > 1 ? `Print all ${pages} pages` : "Print"}
            className="shrink-0 rounded-control p-1.5 text-white/80 hover:text-white"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M6 9V3h12v6" />
              <rect x="3" y="9" width="18" height="8" rx="2" />
              <path d="M6 14h12v7H6z" />
            </svg>
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 rounded-control px-2 py-1 text-lg leading-none text-white/80 hover:text-white"
        >
          ✕
        </button>
      </div>

      {/* `items-start` once zoomed, so a tall image starts at its top edge
          instead of being centred with its head off screen. */}
      <div
        className={`flex min-h-0 flex-1 justify-center overflow-auto overscroll-contain p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${
          actual ? "items-start" : "items-center"
        }`}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={n}
            src={src}
            alt={pages > 1 ? `${file.name ?? "invoice"} page ${n}` : (file.name ?? "invoice")}
            onClick={(e) => {
              e.stopPropagation();
              setActual((a) => !a);
            }}
            className={
              actual
                ? "h-auto w-auto max-w-none cursor-zoom-out"
                : "max-h-full max-w-full cursor-zoom-in object-contain"
            }
          />
        ) : (
          <p className="self-center text-sm text-white/70">
            This attachment can&rsquo;t be shown as an image.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------------------------------------- attachment */

/**
 * One attachment, in the page flow: the flat image, the lightbox behind a tap,
 * and the link out. `maxHClass` is the caller's cap — the scan must never be
 * what decides how tall the surrounding card is.
 */
export function InvoiceAttachment({
  file,
  maxHClass = "max-h-[32rem]",
  radiusClass = "rounded-control",
  dockLeftOf,
  hideLink = false,
}: {
  file: InvoiceFile;
  maxHClass?: string;
  radiusClass?: string;
  /** Open the lightbox beside this element instead of over it. See InvoiceLightbox. */
  dockLeftOf?: RefObject<HTMLElement | null>;
  /** Drop the "Open <file> ↗" link — for a host that offers it elsewhere. */
  hideLink?: boolean;
}) {
  /** The page the lightbox opens on, or 0 for closed — pages are 1-based. */
  const [open, setOpen] = useState(0);
  const close = useCallback(() => setOpen(0), []);
  const src = flatImageSrc(file);
  const isPdf = !isImageFile(file);
  const pages = usePageCount(file);
  // The preview image failed to load (a Drive PDF the server could not turn
  // into a picture): show a plain note instead of a broken-image icon.
  const [failedSrc, setFailedSrc] = useState("");
  const previewFailed = !!src && failedSrc === src;

  // Nothing to show and nowhere to send them: just name the file.
  if (!file.url) {
    return <span className="text-xs text-neutral-500 dark:text-neutral-400">{file.name}</span>;
  }

  return (
    <div>
      {previewFailed ? (
        <p className={`${radiusClass} border border-line bg-ink px-3 py-6 text-center text-xs text-neutral-500 dark:text-neutral-400`}>
          No preview for this PDF. Use the link below to open it.
        </p>
      ) : src ? (
        <>
          {/* ONE PAGE PER SCREENFUL, scrolled sideways. Each page is `w-full
              shrink-0`, so a single-page bill is exactly what it was before —
              no scrollbar, no snap to fight — and a three-page one swipes.
              Horizontal only: the vertical wheel still belongs to the panel,
              which is the whole point of this file. */}
          <div
            className={`flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain ${
              pages > 1 ? "gap-2" : ""
            }`}
          >
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setOpen(n)}
                title={pages > 1 ? `View page ${n} full screen` : "View full screen"}
                className="block w-full shrink-0 snap-start"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pageSrc(file, n)}
                  onError={() => n === 1 && setFailedSrc(src)}
                  alt={pages > 1 ? `${file.name ?? "invoice"} page ${n}` : (file.name ?? "invoice")}
                  className={`${maxHClass} ${radiusClass} w-full cursor-zoom-in border border-line object-contain dark:border-neutral-800`}
                />
              </button>
            ))}
          </div>
          {pages > 1 && (
            <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
              {pages} pages · scroll sideways
            </p>
          )}
        </>
      ) : null}
      {isPdf && !hideLink && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <a
            href={pdfHref(file, false)}
            target="_blank"
            rel="noreferrer"
            className="inline-block text-xs font-semibold text-accent dark:text-accent-soft"
          >
            Open {file.name || "the PDF"} ↗
          </a>
          <PdfDownload file={file} />
        </div>
      )}
      {open > 0 && <InvoiceLightbox file={file} page={open} onClose={close} dockLeftOf={dockLeftOf} />}
    </div>
  );
}
