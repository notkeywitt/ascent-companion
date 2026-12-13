import { db, ensureDb } from "@/db";
import { vendorCoi } from "@/db/schema";
import { callAppsScriptOrThrow } from "@/lib/appsScript";
import { getPaveConfig, hasGrant } from "@/lib/config";
import { getVendorCoiFields, getVendorEmails } from "@/lib/jobtread";
import type { FindingInput } from "@/lib/findings";
import { coiFilesByVendor, coiNoExpiry, type CoiFile } from "@/lib/vendorCoi";

/** The Vendor COIs folder — VENDOR_COI_FOLDER_ID in ascent-appscript VendorCoi.js. */
export const COI_FOLDER_ID = "1plJrn5OyeTRFJiHyYY8C4pOFYWBQBFsJ";

const LIST_TTL_MS = 10 * 60 * 1000;
let listed: { at: number; files: Record<string, CoiFile>; truncated: boolean } | null = null;

/**
 * Every certificate filed in the Vendor COIs folder: ONE read-only listing,
 * held ten minutes (the COI dots on every bill list, the Vendors page and the
 * warnings all read it).
 */
export async function listCoiFiles(): Promise<{ files: Record<string, CoiFile>; truncated: boolean }> {
  if (listed && Date.now() - listed.at < LIST_TTL_MS) return listed;
  const r = await callAppsScriptOrThrow<{
    children?: { name: string; url?: string; modified?: string; isFolder: boolean }[];
    truncated?: boolean;
  }>({ action: "listDriveFolder", id: COI_FOLDER_ID }, { timeoutMs: 50_000 });
  listed = { at: Date.now(), files: coiFilesByVendor(r.children ?? []), truncated: !!r.truncated };
  return listed;
}

/** The warning rows: a certificate filed this year, the vendor has no expiry date. */
export async function coiNoExpiryFindings(today: string): Promise<FindingInput[]> {
  if (!hasGrant()) throw new Error("JT_GRANT_KEY is not set.");
  const cfg = getPaveConfig();
  await ensureDb();
  const [emails, fields, rows, { files }] = await Promise.all([
    getVendorEmails(cfg),
    getVendorCoiFields(cfg),
    db.select().from(vendorCoi),
    listCoiFiles(),
  ]);
  const local = new Map(rows.map((r) => [r.accountId, r]));
  const vendors = emails.map((v) => {
    const r = local.get(v.id);
    return {
      id: v.id,
      name: v.name,
      vendorType: fields[v.id]?.vendorType ?? "",
      coiExpires: fields[v.id]?.coiExpires ?? "",
      override: r?.coiNeeded == null ? null : r.coiNeeded === 1,
    };
  });
  return coiNoExpiry(vendors, files, Number(today.slice(0, 4))).map((v) => ({
    key: v.id,
    kind: "coi-no-expiry",
    subject: v.name,
    severity: "warning" as const,
    title: `${v.name}: certificate filed, add expiry date`,
    link: `/vendors?accountId=${encodeURIComponent(v.id)}`,
  }));
}
