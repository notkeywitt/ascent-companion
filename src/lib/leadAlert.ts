/**
 * AscentBot's "new web lead" message in the office's Google Chat space.
 *
 * One short message per website lead, sent the moment the lead is first filed
 * (src/lib/leadIngest.ts). Filing happens once per email — the insert is keyed
 * on the Gmail message id — so the insert IS the record that the lead was
 * announced, and no lead is posted twice. Spam-screened submissions never reach
 * the filing step (Apps Script WebInquiries.js holds them back), so they are
 * never posted.
 *
 * The space is chosen in Chat: someone who may read the office mailbox asks
 * AscentBot, in that space, to post new web leads there (the bot's
 * `post_new_leads_here`, googleChat.ts). It is kept in company_details, key
 * LEAD_ALERT_SPACE_KEY. None chosen = no messages; the leads are filed either
 * way. Pure.
 */
import { APP_ORIGIN } from "./invoicingEmail";

/** A submission older than this is filed quietly. Guards against a flood of
 *  messages if old mail is ever re-filed (a database restore, a wider scan). The
 *  scheduled run checks twice a day, so a real new lead is always inside it. */
export const ALERT_MAX_AGE_MS = 3 * 24 * 3600 * 1000;

/** The company_details row that holds the chosen space ("spaces/AAAA…"). */
export const LEAD_ALERT_SPACE_KEY = "lead_alert_space";

export interface AlertLead {
  id: string;
  name: string;
  services: string;
  projectDetails: string;
  address: string;
}

/** Chat reads `<…>` as a link and `*_~` as styling; keep a customer's words plain. */
function plain(s: string): string {
  return s.replace(/[<>]/g, "").replace(/[*_~`]/g, "").replace(/\s+/g, " ").trim();
}

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * The town out of a "Project Location" answer, or "" when none is given.
 * "12 Ferry Rd, Lopez Island, WA 98261" → "Lopez Island"; "Orcas" → "Orcas";
 * "12 Ferry Rd" (a street only) → "".
 */
export function townOf(address: string): string {
  const parts = address
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean)
    // State, zip and country carry no town.
    .filter((p) => !/^(wa|washington|usa|us|united states)?\s*(\d{5}(-\d{4})?)?$/i.test(p));
  for (let i = parts.length - 1; i >= 0; i--) {
    if (!/^\d/.test(parts[i])) return parts.length === 1 && /\d/.test(parts[i]) ? "" : parts[i];
  }
  return "";
}

/** What they asked for, on one line: the services they ticked, else the start of their message. */
export function askedFor(lead: Pick<AlertLead, "services" | "projectDetails">): string {
  const services = plain(lead.services);
  if (services) return clip(services, 120);
  const firstLine = lead.projectDetails.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return clip(plain(firstLine), 120);
}

/** The message text. */
export function leadAlertText(lead: AlertLead): string {
  const lines = [`New web lead: *${plain(lead.name) || "Website inquiry"}*`];
  const wants = askedFor(lead);
  if (wants) lines.push(`Wants: ${wants}`);
  const town = plain(townOf(lead.address));
  if (town) lines.push(`Town: ${clip(town, 60)}`);
  lines.push(`<${APP_ORIGIN}/leads#${encodeURIComponent(lead.id)}|Open the lead>`);
  return lines.join("\n");
}
