import { describe, expect, it } from "vitest";
import { clientShortName, jobFolderName, nextJobSeq, parseJobFolderName, pickJobFolder } from "./jobFolder";

describe("job folder names", () => {
  it("reads and builds the owner's format", () => {
    expect(parseJobFolderName("2026-04 Berger")).toEqual({ year: 2026, seq: 4, client: "Berger" });
    expect(parseJobFolderName("Berger")).toBeNull();
    expect(parseJobFolderName("*Job Template 2026*")).toBeNull();
    expect(parseJobFolderName("2026-4 Berger")).toBeNull();
    expect(parseJobFolderName("2026-00 Berger")).toBeNull();
    expect(jobFolderName(2026, 4, "Berger")).toBe("2026-04 Berger");
    expect(jobFolderName(2026, 12, "Moon Spring Farm")).toBe("2026-12 Moon Spring Farm");
  });

  it("numbers the next job of the year, starting at 01", () => {
    const names = ["Berger", "Seely", "*Job Template 2026*", "2025-09 Old", "2026-02 Smith", "2026-03 Lee"];
    expect(nextJobSeq(names, 2026)).toBe(4);
    expect(nextJobSeq(names, 2027)).toBe(1);
    expect(nextJobSeq([], 2026)).toBe(1);
  });

  it("shortens the customer's name", () => {
    expect(clientShortName("Kevin Berger")).toBe("Berger");
    expect(clientShortName("Bill and Denise Dougall-Jackins")).toBe("Dougall-Jackins");
    expect(clientShortName("Moon Spring Farm LLC")).toBe("Moon Spring Farm");
    expect(clientShortName("Seely")).toBe("Seely");
    expect(clientShortName("  ")).toBe("");
  });

  it("finds the job folder among a job's linked Drive items", () => {
    const sources = [
      { name: "CD Set", isFolder: true },
      { name: "2026-04 Berger.pdf", isFolder: false },
      { name: "2026-04 Berger", isFolder: true },
    ];
    expect(pickJobFolder(sources)?.name).toBe("2026-04 Berger");
    expect(pickJobFolder(sources.slice(0, 2))).toBeNull();
  });
});
