import { describe, expect, it } from "vitest";
import { cleanFileName, contentDisposition, resolvePdfFileName } from "./pdfFileName";

const DRIVE = "01 00 00 - $8595.46 - Links Trailer Sales Ascent UNMATCHED FROM JT.pdf";

describe("cleanFileName", () => {
  it("keeps spaces, dollar signs and punctuation", () => {
    expect(cleanFileName(DRIVE)).toBe(DRIVE);
  });
  it("removes only slashes, quotes and control characters", () => {
    expect(cleanFileName('a/b\\c "d"\n e.pdf')).toBe("a-b-c d e.pdf");
  });
});

describe("resolvePdfFileName", () => {
  it("uses the Drive name as is", () => {
    expect(resolvePdfFileName([DRIVE, "other.pdf"])).toBe(DRIVE);
  });
  it("adds .pdf when the Drive name has none", () => {
    expect(resolvePdfFileName(["Invoice $12.50 - Acme"])).toBe("Invoice $12.50 - Acme.pdf");
  });
  it("skips empty names and takes the next one", () => {
    expect(resolvePdfFileName(["", null, undefined, "Spec list.pdf"])).toBe("Spec list.pdf");
  });
  it("never uses a token or Drive id as the name", () => {
    expect(resolvePdfFileName(["1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", "9f86d081884c7d659a2feaa0c55ad015"], "Bill backup")).toBe("Bill backup.pdf");
  });
  it("falls back to a plain title, then to Document", () => {
    expect(resolvePdfFileName([], "Sunset Statements 2026-12")).toBe("Sunset Statements 2026-12.pdf");
    expect(resolvePdfFileName([null])).toBe("Document.pdf");
  });
});

describe("contentDisposition", () => {
  it("sets both filename and filename* for a download", () => {
    const h = contentDisposition(DRIVE, true);
    expect(h).toContain(`attachment; filename="${DRIVE}"`);
    expect(h).toContain("filename*=UTF-8''01%2000%2000%20-%20%248595.46%20-%20Links%20Trailer");
  });
  it("is inline when not downloading", () => {
    expect(contentDisposition("A.pdf", false).startsWith("inline;")).toBe(true);
  });
  it("keeps header-safe ASCII while the encoded name keeps the accents", () => {
    const h = contentDisposition("Café “Plan”.pdf", true);
    expect(h).toContain('filename="Caf_ Plan.pdf"');
    expect(h).toContain("Caf%C3%A9%20Plan.pdf");
  });
});
