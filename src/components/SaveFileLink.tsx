"use client";

import { useRef, useState } from "react";

/**
 * A link to a stored file that saves it under `name`.
 *
 * On a computer the browser downloads it. On a phone, and above all in the
 * app installed on an iPhone home screen, a download opens a bare viewer with
 * no buttons, so there the tap fetches the file and opens the phone's share
 * sheet instead (Save to Files, Print, Mail, AirDrop). iPhones only allow the
 * share sheet right after a tap; when the fetch takes too long for that, the
 * row asks for a second tap, which shares the file already fetched.
 */
export function SaveFileLink({
  href,
  name,
  className,
  children,
}: {
  href: string;
  name: string;
  className: string;
  children: React.ReactNode;
}) {
  const ready = useRef<File | null>(null);
  const [state, setState] = useState<"" | "loading" | "tap" | "failed">("");

  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file], title: name });
      setState("");
      ready.current = null;
    } catch (e) {
      // A closed share sheet lands here too: say nothing for that.
      if (e instanceof DOMException && e.name === "NotAllowedError") setState("tap");
      else setState("");
    }
  };

  const onClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!canShareFiles() || !prefersShare()) return; // a plain download
    e.preventDefault();
    if (ready.current) return share(ready.current);
    if (state === "loading") return;
    setState("loading");
    try {
      const res = await fetch(href);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const file = new File([blob], name, { type: blob.type || "application/octet-stream" });
      if (!navigator.canShare({ files: [file] })) {
        setState("");
        window.location.href = href;
        return;
      }
      ready.current = file;
      await share(file);
    } catch {
      setState("failed");
    }
  };

  return (
    <a href={href} download={name} onClick={onClick} className={className}>
      {children}
      <span aria-live="polite" className="shrink-0 text-[12px] font-semibold text-accent empty:hidden">
        {state ? STATE_TEXT[state] : null}
      </span>
    </a>
  );
}

const STATE_TEXT = {
  loading: "Opening…",
  tap: "Tap again to save",
  failed: "Couldn't open. Try again.",
} as const;

function canShareFiles(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.canShare === "function";
}

/** A phone or tablet (a touch screen without a mouse), where a download has no good place to land. */
function prefersShare(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}
