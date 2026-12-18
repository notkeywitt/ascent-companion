/** Leads page model: the lead types, sorting/derived signals, and the email
 *  and print builders. Shared by LeadsBoard, LeadDetail and LocalLeadPanel. */

import type { ChipTone } from "@/components/ui";
import type { InquiryFields } from "@/lib/leadInquiry";
import {
  daysSince,
  fmtDate,
  quietBand,
  today,
  type LeadQuietThresholds,
  type QuietBand,
} from "@/lib/leadBoard";

/* ------------------------------------------------------------------- types */

export interface Contact {
  id: string;
  name: string;
  title: string;
  email: string;
  phone: string;
}
export interface Tracking {
  stage: string;
  nextAction: string;
  nextActionDate: string;
  lastContactDate: string;
  estValue: string;
  /** What the job is, in our words — the one scope line every lead can have. */
  projectScope: string;
  notes: string;
  /** "" = undecided, "qualified", or "not_qualified" / "not_converted" (both go to the archive). */
  qualification: string;
  updatedAt: string;
}
/** The intake answers, as logged here. Present on a local lead, and on a
 *  JobTread lead that grew out of one. */
export interface Inquiry extends InquiryFields {
  id: string;
  loggedBy: string;
  loggedAt: string;
  jtAccountId: string;
  pushedAt: string;
  /** Arrived by itself from a website form submission, rather than typed in. */
  fromWebsite: boolean;
  sourceForm: string;
  files: { name: string; url: string }[];
  reviewedAt: string;
  reviewedBy: string;
}
export interface Lead {
  id: string; // JobTread account id, or "inq_…" for a lead logged here
  name: string;
  createdAt: string;
  source: string;
  customerType: string;
  notes: string;
  address: string;
  primaryContact: Contact | null;
  contacts: Contact[];
  jobs: { id: string; name: string; createdAt: string }[];
  tasks: { id: string; name: string; endDate: string; completed: boolean }[];
  tracking: Tracking;
  /** True while the lead exists only in the Companion — not yet in JobTread. */
  local: boolean;
  inquiry: Inquiry | null;
}
export interface Activity {
  id: number;
  accountId: string;
  kind: string;
  note: string;
  occurredAt: string;
  createdBy: string;
  createdAt: string;
}

export const STAGES: { id: string; label: string }[] = [
  { id: "new", label: "New" },
  { id: "contacted", label: "Contacted" },
  { id: "site_visit", label: "Site visit" },
  { id: "estimating", label: "Estimating" },
  { id: "proposal_sent", label: "Proposal sent" },
];
/** Qualifications that move a lead to the archive. */
export const isArchived = (q: string) => q === "not_qualified" || q === "not_converted";
export const stageLabel = (id: string) => STAGES.find((s) => s.id === id)?.label ?? id;

export const KINDS: { id: string; label: string }[] = [
  { id: "call", label: "Call" },
  { id: "email", label: "Email" },
  { id: "meeting", label: "Meeting" },
  { id: "site_visit", label: "Site visit" },
  { id: "note", label: "Note (no contact)" },
];
export const kindLabel = (id: string) => KINDS.find((k) => k.id === id)?.label ?? id;

/* ---------------------------------------------------------------- sorting */

export type SortMode = "attention" | "newest" | "oldest";

export const SORTS: { id: SortMode; label: string }[] = [
  { id: "attention", label: "Needs attention" },
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
];

/* -------------------------------------------------------------- derivation */

export type Urgency = "overdue" | "due" | "unset" | "ok";

export interface Derived {
  /** Days since the last logged touch, falling back to age in JobTread. */
  quietDays: number | null;
  /** True when quietDays is measured from account creation, not a real touch. */
  neverContacted: boolean;
  urgency: Urgency;
  /** Sort weight — biggest number floats to the top. */
  rank: number;
}

export function derive(lead: Lead): Derived {
  const t = lead.tracking;
  const contactDays = daysSince(t.lastContactDate);
  const ageDays = daysSince(lead.createdAt);
  const neverContacted = contactDays === null;
  const quietDays = neverContacted ? ageDays : contactDays;

  let urgency: Urgency;
  if (!t.nextAction.trim() && !t.nextActionDate) urgency = "unset";
  else if (t.nextActionDate && t.nextActionDate < today()) urgency = "overdue";
  else if (t.nextActionDate && t.nextActionDate === today()) urgency = "due";
  else urgency = "ok";

  // Overdue outranks everything, then no-plan, then due-today, then quiet time.
  // Adding quietDays inside each band keeps the oldest first within it.
  const band = urgency === "overdue" ? 30_000 : urgency === "unset" ? 20_000 : urgency === "due" ? 10_000 : 0;
  return { quietDays, neverContacted, urgency, rank: band + (quietDays ?? 0) };
}

/**
 * A website submission nobody has acknowledged yet. Only ever true for a lead
 * that arrived on its own — a lead someone typed in has been "reviewed" by
 * definition, and pushing one to JobTread counts as dealing with it.
 */
export function needsReview(lead: Lead): boolean {
  const inq = lead.inquiry;
  return Boolean(inq?.fromWebsite && !inq.reviewedAt && !inq.jtAccountId);
}

/** A horizontal rule for the plain-text email — the divider between leads, the
 *  closest a mail body gets to the invoice summary's hairline-ruled rows. */
export const EMAIL_RULE = "─".repeat(14);

/** The live leads board, linked at the top of a copied email so the reader can
 *  jump straight to it. */
export const LEADS_URL = "https://ascent-companion.vercel.app/leads";

/**
 * Format a phone into "(XXX) XXX-XXXX" when it's a plain 10-digit US number
 * (or 11 digits with a leading country 1). Anything else — an extension, a
 * foreign number, gibberish — is left exactly as entered rather than mangled.
 */
export function normalizePhone(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.length === 10) return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  if (d.length === 11 && d[0] === "1") return `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`;
  return raw.trim();
}

/** The free-text worth quoting for a lead: the scope we wrote first, then the
 *  project write-up they gave the website, then the location blurb, then whatever
 *  notes we have. `max` trims it (the email caps at
 *  600 so the mail body stays sane); the PDF passes no cap and prints it whole. */
export function leadDescription(lead: Lead, max = Infinity): string {
  const inq = lead.inquiry;
  const raw = (
    lead.tracking.projectScope ||
    inq?.projectDetails ||
    lead.address ||
    inq?.notes ||
    lead.notes ||
    ""
  ).trim();
  return raw.length > max ? `${raw.slice(0, max - 3).trimEnd()}…` : raw;
}

/** Where the lead came from, as a one-line caption under the name. */
export function leadProvenance(lead: Lead): string {
  if (lead.inquiry?.fromWebsite) return "Website Inquiry";
  if (lead.source) return lead.source;
  return lead.local ? "Logged lead" : "JobTread lead";
}

/**
 * Turn the leads on screen into a list to paste into an email — in BOTH forms:
 * `body` is plain text (rule lines between leads, the invoice summary's hairline
 * rows in ASCII), `html` is the same list with the email as a real mailto link
 * and normalized phones. copyEmailText puts both on the clipboard, so a rich
 * composer (Gmail, Apple Mail) shows the link and a plain box still gets the text.
 *
 * Formats exactly what's VISIBLE — filtered and in the current sort order.
 * One lead per block; a field is left out rather than shown empty.
 */
export function buildLeadsEmail(rows: { lead: Lead; d: Derived }[]): {
  subject: string;
  body: string;
  html: string;
} {
  const esc = (s: string) =>
    s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
  const dateStr = new Date().toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const count = `${rows.length} lead${rows.length === 1 ? "" : "s"}`;

  const text: string[] = [];
  const html: string[] = [];
  // Push one line to both outputs; `asHtml` overrides the HTML when it needs
  // markup (a link) rather than the escaped plain text.
  const push = (line: string, asHtml?: string) => {
    text.push(line);
    html.push(asHtml ?? esc(line));
  };

  push(LEADS_URL, `<a href="${LEADS_URL}">${LEADS_URL}</a>`);
  push("");
  push("Ascent Building Co. — Leads", "<strong>Ascent Building Co. — Leads</strong>");
  push(`${dateStr} · ${count}`);
  push(EMAIL_RULE);
  push("");

  for (const { lead, d } of rows) {
    const contact = lead.primaryContact ?? lead.contacts[0] ?? null;
    const age =
      d.quietDays !== null ? ` (${d.quietDays} day${d.quietDays === 1 ? "" : "s"})` : "";
    push(`${lead.name} — ${stageLabel(lead.tracking.stage)}${age}`);
    push(leadProvenance(lead));

    const desc = leadDescription(lead, 600);
    if (desc) {
      push("");
      push(desc);
    }

    push("");
    push(
      lead.tracking.nextAction
        ? `Next: ${lead.tracking.nextAction}${
            lead.tracking.nextActionDate ? ` (by ${fmtDate(lead.tracking.nextActionDate)})` : ""
          }`
        : "Next: (no next step set)",
    );

    if (contact && (contact.phone || contact.email)) {
      const phone = contact.phone ? normalizePhone(contact.phone) : "";
      const email = contact.email || "";
      const parts = [phone, email].filter(Boolean);
      const htmlParts = [
        phone && esc(phone),
        email && `<a href="mailto:${esc(email)}">${esc(email)}</a>`,
      ].filter(Boolean);
      push("");
      push(parts.join(" · "), htmlParts.join(" · "));
    }
    push("");
    push(EMAIL_RULE);
    push("");
  }

  const body = text.join("\n");
  const htmlBody = `<div style="white-space:pre-wrap;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.4">${html.join("<br>")}</div>`;
  return { subject: `Ascent leads — ${dateStr}`, body, html: htmlBody };
}

/**
 * A printable leads sheet — the same self-contained-HTML-then-print trick the
 * invoice summary uses (BillingSummary.printJob), with the same Ascent header,
 * hairline-ruled table and "Save as PDF" flow. Opened in a NEW top-level tab so
 * window.print() works even inside the JobTread side-panel iframe, and so the
 * browser's Save-as-PDF names the file after this tab's <title>.
 *
 * Each lead is one bordered row (name + provenance, stage, age, next step,
 * contact); the project write-up rides a full-width sub-row beneath it, matching
 * the invoice's grouped/sub-row look.
 */
export function printLeads(rows: { lead: Lead; d: Derived }[]): void {
  const esc = (s: string) =>
    String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] ?? c);
  const logoUrl = typeof window !== "undefined" ? `${window.location.origin}/icon-512.png` : "";
  const dateStr = new Date().toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const count = `${rows.length} lead${rows.length === 1 ? "" : "s"}`;

  const rowsHtml = rows
    .map(({ lead, d }) => {
      const age = d.quietDays !== null ? `${d.quietDays}d` : "—";
      const next = lead.tracking.nextAction
        ? esc(lead.tracking.nextAction) +
          (lead.tracking.nextActionDate
            ? ` <span class="dim">(by ${esc(fmtDate(lead.tracking.nextActionDate))})</span>`
            : "")
        : `<span class="dim">No next step set</span>`;
      const contact = lead.primaryContact ?? lead.contacts[0] ?? null;
      const contactStr = contact
        ? [contact.phone ? normalizePhone(contact.phone) : "", contact.email]
            .filter(Boolean)
            .map(esc)
            .join("<br/>")
        : `<span class="dim">—</span>`;
      const desc = leadDescription(lead);
      const descRow = desc ? `<tr class="desc"><td colspan="5">${esc(desc)}</td></tr>` : "";
      return `<tr>
        <td><div class="name">${esc(lead.name)}</div><div class="dim">${esc(leadProvenance(lead))}</div></td>
        <td>${esc(stageLabel(lead.tracking.stage))}</td>
        <td class="num">${esc(age)}</td>
        <td>${next}</td>
        <td>${contactStr}</td>
      </tr>${descRow}`;
    })
    .join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(`Ascent Leads - ${dateStr}`)}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #000; margin: 0.6in; }
  .head { display: flex; align-items: center; gap: 12px; }
  .logo { width: 48px; height: 48px; border-radius: 8px; flex: none; }
  .brand { font-size: 20px; font-weight: 700; }
  .doc-title { font-size: 16px; font-weight: 600; margin-top: 2px; }
  .meta { font-size: 13px; margin-top: 10px; color: #555; }
  table { width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 13px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #555; border-bottom: 1px solid #000; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .name { font-weight: 600; }
  .dim { color: #888; font-size: 12px; }
  /* The description rides directly under its lead: drop the divider between the
     two, keep it under the description so leads stay separated. Falls back to a
     line under every row where :has() is unsupported — still readable. */
  tr.desc td { padding-top: 2px; padding-left: 8px; color: #444; font-style: italic; }
  tr:has(+ tr.desc) td { border-bottom: none; }
  /* Only shows on the desktop new-tab fallback; hidden when actually printing. */
  .noprint-close { position: fixed; top: 10px; right: 10px; z-index: 9; padding: 8px 14px; font-size: 14px; font-weight: 600; border: 1px solid #ccc; border-radius: 8px; background: #fff; color: #000; cursor: pointer; }
  @media print { .noprint-close { display: none; } }
  @page { margin: 0.6in; }
</style>
</head>
<body onload="window.focus(); window.print();">
  <button type="button" class="noprint-close" onclick="window.close()">Close</button>
  <div class="head">
    ${logoUrl ? `<img class="logo" src="${logoUrl}" alt="Ascent Building Co." />` : ""}
    <div>
      <div class="brand">Ascent Building Co.</div>
      <div class="doc-title">Leads — ${esc(dateStr)}</div>
    </div>
  </div>
  <div class="meta">${esc(count)}</div>
  <table>
    <thead><tr><th>Lead</th><th>Stage</th><th class="num">Quiet</th><th>Next step</th><th>Contact</th></tr></thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;

  const framed = typeof window !== "undefined" && window.top !== window.self;

  // On a phone (or anywhere the app isn't inside JobTread's side panel), print
  // through a HIDDEN IFRAME rather than a new tab. A second tab on a phone opens
  // an in-app browser view with no close button, stranding the user; an iframe
  // opens nothing — the print/share sheet appears over the app and dismissing it
  // returns straight here. The iframe self-prints via the body's onload.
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
    setTimeout(remove, 60_000); // fallback: some mobile browsers never fire afterprint
    fw.document.open();
    fw.document.write(html);
    fw.document.close();
    return;
  }

  // Inside JobTread's desktop side panel, window.print() is blocked in-frame, so a
  // top-level tab is the only route — and a desktop tab (plus the page's own Close
  // button) can be dismissed normally.
  const win = window.open("", "_blank");
  if (!win) {
    window.print(); // popup blocked — best effort
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
}

/**
 * The quiet chip's tone, from the org's own thresholds (the "Colour thresholds"
 * control below). The banding itself is `quietBand` in lib/leadBoard.ts, shared
 * with the home page's Leads panel — so the chip here and the figure there
 * always turn amber and red on the same day.
 */
export const STALE_TONE: Record<QuietBand, ChipTone> = {
  unknown: "neutral",
  ok: "neutral",
  warn: "warning",
  alert: "danger",
};
export const staleTone = (days: number | null, t: LeadQuietThresholds): ChipTone =>
  STALE_TONE[quietBand(days, t)];

/** The saved fields of a tracking row, as one string — used to tell an edited
 *  form from the row it came from, without comparing updatedAt. */
export const trackingKey = (t: Tracking) =>
  [
    t.stage,
    t.projectScope,
    t.nextAction,
    t.nextActionDate,
    t.lastContactDate,
    t.estValue,
    t.notes,
  ].join("\u0000");
