import { describe, expect, it } from "vitest";
import { MAX_PHOTO_CHARS, photoLimitError } from "@/lib/photoLimit";

describe("photoLimitError", () => {
  it("passes up to 8 photos within 4 MB", () => {
    expect(photoLimitError([])).toBeNull();
    expect(photoLimitError(Array(8).fill({ base64: "x".repeat(MAX_PHOTO_CHARS / 8) }))).toBeNull();
  });
  it("refuses a 9th photo, or more than 4 MB in all", () => {
    expect(photoLimitError(Array(9).fill({ base64: "x" }))).toMatch(/up to 8/);
    expect(photoLimitError([{ base64: "x".repeat(MAX_PHOTO_CHARS + 1) }])).toMatch(/4 MB/);
  });
});
