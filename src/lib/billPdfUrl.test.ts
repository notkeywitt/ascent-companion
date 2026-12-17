import { describe, expect, it } from "vitest";
import { billPdfName, isBillPdfUrl, namedPdfHref } from "./billPdfUrl";
import { contentDisposition } from "./pdfFileName";

const NAME = "01 00 00 - $8595.46 - Links Trailer Sales Ascent UNMATCHED FROM JT.pdf";
const CDN = "https://cdn.jobtread.com/izqAeyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9abc123.pdf";

describe("billPdfName", () => {
  it("uses the stored name, not the token in the link", () => {
    expect(billPdfName(NAME, CDN)).toBe(NAME);
  });
  it("undoes a name that was encoded twice", () => {
    expect(billPdfName(encodeURIComponent(NAME), CDN)).toBe(NAME);
  });
  it("never saves under the token when no name is stored", () => {
    expect(billPdfName("", CDN)).toBe("Bill.pdf");
    expect(billPdfName(null, CDN)).toBe("Bill.pdf");
  });
  it("adds .pdf to a stored name without one", () => {
    expect(billPdfName("Acme invoice 44", CDN)).toBe("Acme invoice 44.pdf");
  });
});

describe("namedPdfHref", () => {
  it("opens through the app with the name attached", () => {
    const h = namedPdfHref({ url: CDN, name: NAME }, false);
    const q = new URL(h, "https://x.test").searchParams;
    expect(h.startsWith("/api/bill/pdf?")).toBe(true);
    expect(q.get("url")).toBe(CDN);
    expect(q.get("name")).toBe(NAME);
    expect(q.get("download")).toBeNull();
  });
  it("asks for a download when told to", () => {
    expect(new URL(namedPdfHref({ url: CDN, name: NAME }, true), "https://x.test").searchParams.get("download")).toBe("1");
  });
  it("is empty with no file link", () => {
    expect(namedPdfHref({ name: NAME }, true)).toBe("");
  });
});

describe("download header", () => {
  it("saves under the stored name", () => {
    const h = contentDisposition(billPdfName(NAME, CDN), true);
    expect(h).toContain(`attachment; filename="${NAME}"`);
    expect(h).not.toContain("izqAey");
  });
  it("opens inline when not downloading", () => {
    expect(contentDisposition(billPdfName(NAME, CDN), false).startsWith("inline;")).toBe(true);
  });
});

describe("isBillPdfUrl", () => {
  it("allows only JobTread's file host", () => {
    expect(isBillPdfUrl(CDN)).toBe(true);
    expect(isBillPdfUrl("https://evil.example.com/a.pdf")).toBe(false);
    expect(isBillPdfUrl("http://cdn.jobtread.com/a.pdf")).toBe(false);
  });
});

describe("bill download header", () => {
  it("saves under the Drive name, not the token", () => {
    const name = billPdfName(NAME, CDN);
    const h = contentDisposition(name, true);
    expect(h.startsWith("attachment;")).toBe(true);
    expect(h).toContain(`filename*=UTF-8''${encodeURIComponent(NAME).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
    expect(h).not.toContain("izqAey");
  });
  it("opens inline when not a download", () => {
    expect(contentDisposition(billPdfName(NAME, CDN), false).startsWith("inline;")).toBe(true);
  });
  it("strips only unsafe characters from the stored name", () => {
    expect(billPdfName('A/B "x" $5 & Co', CDN)).toBe("A-B x $5 & Co.pdf");
  });
});
