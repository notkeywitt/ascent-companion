import { describe, expect, it } from "vitest";

import { OCR_MAX_BYTES, ocrImageProblem } from "./ocrImageRules";

describe("ocrImageProblem", () => {
  it("accepts a normal photo", () => {
    expect(ocrImageProblem("image/jpeg", 300_000)).toBe("");
    expect(ocrImageProblem("image/HEIC", 300_000)).toBe("");
  });
  it("rejects other types, empty and oversize", () => {
    expect(ocrImageProblem("application/pdf", 100)).not.toBe("");
    expect(ocrImageProblem("text/html", 100)).not.toBe("");
    expect(ocrImageProblem("image/jpeg", 0)).toBe("Empty image.");
    expect(ocrImageProblem("image/png", OCR_MAX_BYTES + 1)).toMatch(/too large/);
  });
});
