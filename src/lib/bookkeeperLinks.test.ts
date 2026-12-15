import { describe, expect, it } from "vitest";
import { emailJobs, jobPackageLinks, packageLinksText, type BookkeeperJob } from "./bookkeeperLinks";

const job = (over: Partial<BookkeeperJob> = {}): BookkeeperJob => ({
  jtJobId: "job1",
  customerLabel: "Seely",
  jobLabel: "Apartment Remod",
  include: true,
  note: "",
  invoiceNumber: "",
  trackingSheetUrl: "https://docs.google.com/spreadsheets/d/abc",
  billingFolderUrl: "https://drive.google.com/drive/folders/xyz",
  billingFolderFiles: 3,
  links: { jtInvoice: "" },
  ...over,
});

const status = (over = {}) => ({
  payment: "paid" as const,
  amountPaid: 100,
  balance: 0,
  delivery: "opened" as const,
  sentTo: [],
  deliveryAt: "",
  viewedAt: "",
  bounced: false,
  inQbo: true,
  ...over,
});

describe("jobPackageLinks", () => {
  it("lists the app, sheet and folder for a job with no invoice", () => {
    const links = jobPackageLinks(job(), "2026-11", [job()]);
    expect(links.map((l) => l.key)).toEqual(["app", "sheet", "folder"]);
    expect(links[0].copyUrl.startsWith("https://ascent-companion.vercel.app/jobs-hub/")).toBe(true);
    expect(links[0].external).toBe(false);
    expect(links[2].desc).toBe("3 files filed for the month");
  });

  it("adds each invoice, saying where it stands in plain words", () => {
    const j = job({
      invoiceNumber: "134",
      invoices: [
        { id: "d1", number: "134", priceWithTax: 1200, warranty: false, status: status() },
        { id: "d2", number: "130", priceWithTax: 0, warranty: true, status: null },
      ],
    });
    const links = jobPackageLinks(j, "2026-11", [j]);
    const inv = links.filter((l) => l.key.startsWith("invoice:"));
    expect(inv.map((l) => l.title)).toEqual(["JobTread invoice #134", "JobTread invoice #130"]);
    expect(inv[0].url).toBe("https://app.jobtread.com/jobs/job1/documents/d1");
    expect(inv[0].desc).toBe("Paid · $1,200.00 · In QuickBooks");
    expect(inv[1].desc).toBe("Warranty record, $0");
  });

  it("leaves out a sheet or folder the job does not have", () => {
    const links = jobPackageLinks(job({ trackingSheetUrl: "", billingFolderUrl: "" }), "2026-11", [job()]);
    expect(links.map((l) => l.key)).toEqual(["app"]);
  });
});

describe("emailJobs / packageLinksText", () => {
  it("drops jobs left out and puts invoiced jobs first, as the email does", () => {
    const billed = job({ jtJobId: "b", jobLabel: "Billed", invoiceNumber: "7", invoices: [{ id: "d", number: "7", priceWithTax: 50, warranty: false, status: null }] });
    const unbilled = job({ jtJobId: "u", jobLabel: "Unbilled" });
    const out = job({ jtJobId: "o", jobLabel: "Left out", include: false });
    expect(emailJobs([unbilled, out, billed]).map((j) => j.jtJobId)).toEqual(["b", "u"]);
  });

  it("prints every link and says when a job has no invoice", () => {
    const text = packageLinksText("November '26 Invoicing Package - links", [job()], "2026-11");
    expect(text).toContain("Seely - Apartment Remod");
    expect(text).toContain("Google Tracking Sheet: https://docs.google.com/spreadsheets/d/abc");
    expect(text).toContain("No client invoice yet.");
  });
});
