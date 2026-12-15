import { describe, expect, it } from "vitest";
import { ROLE_VIEWS, SIGNED_IN_API, onePageApi, onePageRole, viewIdForPath } from "./views";
import { ROLE_WRITE_ALLOWLIST } from "./paveGateway";

const reaches = (role: keyof typeof ROLE_VIEWS, path: string) => {
  const id = viewIdForPath(path);
  return id === null || ROLE_VIEWS[role].includes(id);
};

describe("field and the Jobs page (owner, 2026-11-21: no dollars)", () => {
  it("lets field open the Jobs page and its money-free reads", () => {
    for (const p of [
      "/jobs-hub",
      "/api/jobs-hub/cards",
      "/api/jobs/files",
      "/api/notes",
      "/api/home/gantt",
      "/api/punch-list",
    ])
      expect(reaches("field", p), p).toBe(true);
  });

  it("keeps every money route the Jobs page calls away from field", () => {
    for (const p of [
      "/api/jobs-hub/ribbon",
      "/api/jobs-hub/scan-bills",
      "/api/notes/month-bills",
      "/api/job-board",
      "/api/jobs/to-be-invoiced",
      "/api/trackingsheet/month-donuts",
      "/api/home/board",
      "/api/schedule",
    ])
      expect(reaches("field", p), p).toBe(false);
    for (const id of ["recode", "job-board", "jobs", "tracking-sheet", "invoicing-summary", "home"])
      expect(ROLE_VIEWS.field, id).not.toContain(id);
  });

  it("leaves the money routes open to a lead, as before", () => {
    for (const p of ["/api/jobs-hub/ribbon", "/api/jobs-hub/scan-bills", "/api/notes/month-bills", "/api/job-board"])
      expect(reaches("lead", p), p).toBe(true);
  });
});

describe("the bookkeeper role (owner, 2026-12-15: the Bookkeeper page only, read-only)", () => {
  it("holds the Bookkeeper view and nothing else", () => {
    expect(ROLE_VIEWS.bookkeeper).toEqual(["bookkeeper"]);
  });
  it("reaches the page and its three reads", () => {
    for (const p of ["/bookkeeper", "/api/bookkeeper/month", "/api/bookkeeper/bills", "/api/bookkeeper/labor"]) {
      expect(viewIdForPath(p), p).toBe("bookkeeper");
    }
  });
  it("reaches no other view's page or route", () => {
    for (const p of [
      "/invoicing-summary",
      "/api/invoicing-summary",
      "/api/invoicing-summary/email",
      "/trackingsheet",
      "/api/trackingsheet/all-bills",
      "/api/time-entry",
      "/api/bill-handwriting",
      "/jobs-hub",
      "/labor",
    ]) {
      const id = viewIdForPath(p);
      expect(id, p).not.toBeNull();
      expect(ROLE_VIEWS.bookkeeper.includes(id!), p).toBe(false);
    }
  });
  it("is a one-page role: home is the Bookkeeper page, and only the plumbing routes join it", () => {
    const rules = onePageRole("bookkeeper");
    expect(rules?.home).toBe("/bookkeeper");
    for (const p of ["/api/version", "/api/usage-track", "/api/notices", "/api/notices/dismiss", "/api/page-guide"])
      expect(onePageApi(rules!, p), p).toBe(true);
    // The routes every other signed-in role shares stay closed to it.
    for (const p of SIGNED_IN_API.map((r) => r.path).filter((p) => !rules!.api.includes(p)))
      expect(onePageApi(rules!, p.replace(/\[[^\]]+\]/g, "x")), p).toBe(false);
  });
  it("leaves every other role as it was", () => {
    for (const r of ["admin", "office", "lead", "field"]) expect(onePageRole(r), r).toBeNull();
    expect(ROLE_VIEWS.lead).not.toContain("bookkeeper");
    expect(ROLE_VIEWS.field).not.toContain("bookkeeper");
    expect(ROLE_VIEWS.office).toContain("bookkeeper");
  });
  it("may not write to JobTread", () => {
    expect(ROLE_WRITE_ALLOWLIST.bookkeeper).toEqual([]);
  });
});
