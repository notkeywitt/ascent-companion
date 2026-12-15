/**
 * The links in the month's bookkeeper email, job by job, for the Bookkeeper
 * page. The same set the email lists (src/lib/invoicingEmail.ts): the job in
 * the app, its tracking sheet, its Drive folder, and each client invoice in
 * JobTread with where it stands. The tracking sheet PDF and the Invoicing
 * Summary PDF are made when the email is drafted, so they have no link yet.
 *
 * Pure: the page draws these and "Copy all links" prints them.
 */
import { APP_ORIGIN } from "./invoicingEmail";
import { hubPath } from "./hubUrl";
import { jobInvoices, jtDocumentUrl } from "./packageInvoices";
import { PAYMENT_LABEL, type InvoiceStatus } from "./invoiceStatus";
import { money } from "./money";

/** The fields of an Invoicing page job that the links read. */
export interface BookkeeperJob {
  jtJobId: string;
  customerLabel: string;
  jobLabel: string;
  include: boolean;
  note: string;
  invoiceNumber: string;
  invoices?: unknown;
  status?: InvoiceStatus | null;
  trackingSheetUrl: string;
  billingFolderUrl?: string;
  billingFolderFiles?: number;
  links: { jtInvoice: string };
}

export interface PackageLink {
  key: string;
  title: string;
  /** One plain line under the title. */
  desc: string;
  /** Opens in the app (a path) or on another site (a full address). */
  url: string;
  external: boolean;
  /** The full address, for Copy. */
  copyUrl: string;
}

/** One invoice's state in plain words: "Paid · $1,200.00 · In QuickBooks". */
function invoiceDesc(price: number, warranty: boolean, st: InvoiceStatus | null | undefined): string {
  if (warranty) return "Warranty record, $0";
  const parts: string[] = [];
  if (st) {
    parts.push(PAYMENT_LABEL[st.payment]);
    if (price > 0) parts.push(money(price));
    parts.push(st.inQbo ? "In QuickBooks" : "Not in QuickBooks yet");
  } else if (price > 0) {
    parts.push(money(price));
  }
  return parts.join(" · ") || "Status not read";
}

/** The month's jobs the email lists: left in, invoiced ones first. */
export function emailJobs<T extends BookkeeperJob>(jobs: T[]): T[] {
  const left = jobs.filter((j) => j.include);
  const billed = (j: T) => jobInvoices(j).length > 0;
  return [...left.filter(billed), ...left.filter((j) => !billed(j))];
}

/** `appLink: false` leaves out "Job in the app", for a reader who cannot open the Jobs page. */
export function jobPackageLinks(
  j: BookkeeperJob,
  ym: string,
  all: BookkeeperJob[],
  { appLink = true }: { appLink?: boolean } = {},
): PackageLink[] {
  const out: PackageLink[] = [];
  const hubJobs = all.filter((x) => x.include).map((x) => ({ id: x.jtJobId, name: x.jobLabel, customer: x.customerLabel }));
  const path = hubPath({ id: j.jtJobId, name: j.jobLabel, customer: j.customerLabel }, hubJobs, ym);
  if (appLink) out.push({
    key: "app",
    title: "Job in the app",
    desc: "The job's page for this month, with its bills and labor",
    url: path,
    external: false,
    copyUrl: APP_ORIGIN + path,
  });
  if (j.trackingSheetUrl) {
    out.push({
      key: "sheet",
      title: "Google Tracking Sheet",
      desc: "The job's live sheet for the month",
      url: j.trackingSheetUrl,
      external: true,
      copyUrl: j.trackingSheetUrl,
    });
  }
  if (j.billingFolderUrl) {
    const n = j.billingFolderFiles ?? -1;
    out.push({
      key: "folder",
      title: "Google Drive folder",
      desc: n >= 0 ? `${n} ${n === 1 ? "file" : "files"} filed for the month` : "The job's billing folder for the month",
      url: j.billingFolderUrl,
      external: true,
      copyUrl: j.billingFolderUrl,
    });
  }
  const list: { id: string; number: string; priceWithTax: number; warranty: boolean; status: InvoiceStatus | null }[] =
    Array.isArray(j.invoices) && j.invoices.length
      ? (j.invoices as { id?: string; number?: string; priceWithTax?: number; warranty?: boolean; status?: InvoiceStatus | null }[]).map((i) => ({
          id: String(i.id ?? ""),
          number: String(i.number ?? ""),
          priceWithTax: Number(i.priceWithTax) || 0,
          warranty: i.warranty === true,
          status: i.status ?? null,
        }))
      : jobInvoices(j).map((i) => ({ ...i, status: j.status ?? null }));
  for (const iv of list) {
    const url = iv.id ? jtDocumentUrl(j.jtJobId, iv.id) : j.links.jtInvoice;
    if (!url) continue;
    out.push({
      key: `invoice:${iv.number || iv.id}`,
      title: `JobTread invoice #${iv.number}`,
      desc: invoiceDesc(iv.priceWithTax, iv.warranty, iv.status),
      url,
      external: true,
      copyUrl: url,
    });
  }
  return out;
}

/** True when the job has a client invoice for the month. */
export const isInvoiced = (j: BookkeeperJob): boolean => jobInvoices(j).length > 0;

/** Every link of the month as plain text, one block per job, to paste anywhere. */
export function packageLinksText(
  title: string,
  jobs: BookkeeperJob[],
  ym: string,
  opts: { appLink?: boolean } = {},
): string {
  const blocks = emailJobs(jobs).map((j) => {
    const lines = jobPackageLinks(j, ym, jobs, opts).map((l) => `  ${l.title}: ${l.copyUrl}`);
    if (!isInvoiced(j)) lines.push("  No client invoice yet.");
    return [`${j.customerLabel} - ${j.jobLabel}`, ...lines].join("\n");
  });
  return [title, ...blocks].join("\n\n");
}
