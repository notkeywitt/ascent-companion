"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";

import { Button, Label, Loading, inputCls, Select } from "@/components/ui";

// The QR scanner pulls in jsQR (a sizeable pure-JS decoder) and only appears after a
// "Scan a tool" tap, so load it on demand — this keeps jsQR out of the initial /tools
// bundle. ssr:false: it's a camera/DOM component with nothing to server-render.
export const QrScanner = dynamic(() => import("@/components/QrScanner").then((m) => m.QrScanner), {
  ssr: false,
  loading: () => <Loading label="Starting scanner…" />,
});

export interface Tool {
  id: string;
  name: string;
  type: string;
  condition: string;
  toolGroup: string;
  serial: string;
  accessories: string;
  location: string; // ProjectID
  locationLabel: string; // "Customer - Project"
  lastscan: string;
  lastScanEmail: string;
  photoLink: string; // raw Drive share URL
  photoUrl: string; // renderable thumbnail
}

export interface Project {
  id: string;
  label: string;
  lat: number | null;
  lng: number | null;
}

export type EditableKey =
  | "name"
  | "type"
  | "condition"
  | "toolGroup"
  | "serial"
  | "accessories"
  | "location";

export const TEXT_FIELDS: { key: Exclude<EditableKey, "location">; label: string; wide?: boolean }[] = [
  { key: "name", label: "Name" },
  { key: "toolGroup", label: "Tool group" },
  { key: "type", label: "Type" },
  { key: "condition", label: "Condition" },
  { key: "serial", label: "Serial number" },
  { key: "accessories", label: "Related accessories", wide: true },
];
export const FIELD_WORDS = Object.fromEntries(TEXT_FIELDS.map((f) => [f.key, f.label])) as Record<string, string>;

export const conditionClass = (c: string) => {
  const k = c.toLowerCase();
  if (k === "new" || k === "good")
    return "text-ok bg-green-100 dark:bg-green-950/50";
  if (k === "fair") return "text-warn bg-amber-100 dark:bg-amber-950/50";
  if (k === "poor" || k === "broken" || k === "retired")
    return "text-danger bg-red-100 dark:bg-red-950/50";
  return "text-neutral-600 bg-neutral-200 dark:text-neutral-300 dark:bg-neutral-800";
};

// Downscale a picked image to <= maxDim on its long edge and return a JPEG data
// URL — keeps phone photos small so the base64 upload through Apps Script is fast.
export function downscaleToDataUrl(file: File, maxDim = 1600, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the image."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not decode the image."));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas unavailable."));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

// Last good page payload, kept per browser session so a return visit paints the
// inventory immediately instead of waiting on the Apps Script round-trip. It is a
// display cache only: the page always re-fetches behind it and replaces what it
// shows, and every write posts to the server, never to this. Bump the version
// suffix if the payload shape changes, so an old entry can't be read as a new one.
const BOOTSTRAP_CACHE_KEY = "tools:bootstrap:v1";

export interface Bootstrap {
  tools: Tool[];
  projects: Project[];
  conditions: string[];
  toolGroups: string[];
}

export function readCachedBootstrap(): Bootstrap | null {
  try {
    const raw = sessionStorage.getItem(BOOTSTRAP_CACHE_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Bootstrap;
    return Array.isArray(b?.tools) && Array.isArray(b?.projects) ? b : null;
  } catch {
    return null; // private mode, blocked storage, or a half-written entry
  }
}

export function writeCachedBootstrap(b: Bootstrap): void {
  try {
    sessionStorage.setItem(BOOTSTRAP_CACHE_KEY, JSON.stringify(b));
  } catch {
    /* quota or blocked storage — the page just loads from the network next time */
  }
}

// An empty tool record — the starting point when a scan hits a ToolId that isn't
// in the inventory yet (the QR value becomes the new row's id).
// The next free ToolId for a tool added by hand: one past the highest number
// among ids shaped like the stickers ("tool087" → "tool088"), keeping their
// prefix and zero padding. Only a suggestion — the field stays editable.
export function nextToolId(tools: Tool[]): string {
  let best = { prefix: "tool", n: 0, width: 3 };
  for (const t of tools) {
    const m = t.id.match(/^([a-z]*)(\d+)$/i);
    if (!m) continue;
    const n = Number(m[2]);
    if (n > best.n) best = { prefix: m[1] || "tool", n, width: m[2].length };
  }
  return best.prefix + String(best.n + 1).padStart(best.width, "0");
}

export function blankTool(id: string): Tool {
  return {
    id,
    name: "",
    type: "",
    condition: "",
    toolGroup: "",
    serial: "",
    accessories: "",
    location: "",
    locationLabel: "",
    lastscan: "",
    lastScanEmail: "",
    photoLink: "",
    photoUrl: "",
  };
}

// Photograph a tool's label and let the OCR endpoint read its serial number.
// Shared by the edit modal and the new-tool form. Returns "" if nothing legible.
export async function ocrSerialFromFile(file: File): Promise<string> {
  // Higher res than the photo path — serial text is small.
  const dataUrl = await downscaleToDataUrl(file, 2000, 0.85);
  const res = await fetch("/api/ocr-serial", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ imageBase64: dataUrl, mimeType: "image/jpeg" }),
  });
  const json = await res.json();
  if (!res.ok || json.ok === false) throw new Error(json.error || "OCR failed.");
  return (json.serial || "").toString().trim();
}

// The tool id a QR sticker encodes. A sticker holds either the bare id or a URL
// like ?tool=tool087. Returns "" for a code that carries neither.
export function toolIdFromQr(text: string): string {
  const raw = text.trim();
  return (raw.match(/tool=([^&\s]+)/i)?.[1] ?? raw).trim();
}

// The Tool ID field. The id IS the QR sticker's value, so the field fills from a
// scan as well as by typing. The scanner opens inline, inside the dialog.
export function ToolIdField({
  id,
  value,
  onChange,
  scanning,
  onScanStart,
  onScanCancel,
  onDetect,
  onScanError,
  msg,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  scanning: boolean;
  onScanStart: () => void;
  onScanCancel: () => void;
  onDetect: (text: string) => void;
  onScanError: (message: string) => void;
  msg?: string;
}) {
  return (
    <div>
      <Label htmlFor={id}>Tool ID (QR code)</Label>
      <div className="flex gap-2">
        <input
          id={id}
          value={value}
          onChange={(ev) => onChange(ev.target.value)}
          className={inputCls + " flex-1"}
        />
        <Button
          variant="secondary"
          size="sm"
          onClick={scanning ? onScanCancel : onScanStart}
          title="Scan the tool's QR sticker with the camera"
        >
          {scanning ? "Cancel" : "Scan QR"}
        </Button>
      </div>
      {scanning && (
        <div className="mt-2">
          <QrScanner onDetect={onDetect} onError={onScanError} />
        </div>
      )}
      {msg && <p className="mt-1 text-xs text-neutral-500">{msg}</p>}
    </div>
  );
}

// A dropdown for an editable option list (Condition / Tool group). Options come from
// the sheet's "Lists" tab; the trailing "＋ Add new…" entry lets a user type a value
// that isn't in the list yet — it's set as this tool's value and, once saved, becomes
// a reusable option (it's then "in use", so it comes back in the list next load). The
// current value stays selectable even if it isn't in the option list.
export function OptionSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  const inList = value !== "" && options.some((o) => o.toLowerCase() === value.toLowerCase());
  return (
    <Select
      value={value}
      onChange={(e) => {
        if (e.target.value === "__add__") {
          const v = window.prompt("Add a new option:")?.trim();
          if (v) onChange(v);
          return; // keep prior value if they cancelled or entered nothing
        }
        onChange(e.target.value);
      }}
    >
      <option value="">— Select —</option>
      {value !== "" && !inList && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      <option value="__add__">＋ Add new…</option>
    </Select>
  );
}

// Drive's thumbnail endpoint takes the pixel width in its `sz` param, and the
// back end hands us a w800 URL. A list row renders it at 44px, so asking for
// w800 there downloads roughly 30x the bytes the phone can show — across a whole
// inventory that is the page's biggest cost. Re-ask for the size actually needed.
function thumbAt(url: string, width: number): string {
  return url.replace(/([?&]sz=)w\d+/, "$1w" + width);
}

// Two ways to supply a tool photo: the camera, or a photo already on the phone.
// `capture` forces the camera on a phone, so the library needs its own input.
// Each input is cleared after a pick, so choosing the same file again still fires.
export function PhotoPicker({
  hasPhoto,
  onPick,
}: {
  hasPhoto: boolean;
  onPick: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    onPick(e);
    e.target.value = "";
  };
  return (
    <div className="flex flex-wrap gap-2">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={pick}
        className="hidden"
      />
      <input ref={libraryRef} type="file" accept="image/*" onChange={pick} className="hidden" />
      <Button variant="secondary" size="sm" onClick={() => cameraRef.current?.click()}>
        {hasPhoto ? "Retake photo" : "Take photo"}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => libraryRef.current?.click()}>
        Choose from phone
      </Button>
    </div>
  );
}

export function ToolPhoto({
  url,
  className,
  width = 800,
}: {
  url: string;
  className: string;
  width?: number;
}) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div
        className={
          className +
          " flex items-center justify-center bg-neutral-100 text-[10px] text-neutral-400 dark:bg-white/5"
        }
      >
        no photo
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={thumbAt(url, width)}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className + " object-cover"}
    />
  );
}
