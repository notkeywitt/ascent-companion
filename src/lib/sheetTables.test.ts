import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const callAppsScriptOrThrow = vi.fn();
vi.mock("@/lib/appsScript", () => ({ callAppsScriptOrThrow: (...a: unknown[]) => callAppsScriptOrThrow(...a) }));

import { db, ensureDb } from "@/db";
import { mileageTrips, requisitions, tools } from "@/db/schema";
import {
  compareRequisitions,
  compareTools,
  diffRows,
  mirrorMileageWrite,
  mirrorRequisitionWrite,
  mirrorToolWrite,
  syncMileage,
  syncRequisitions,
  syncTools,
  toolsBootstrapFromDb,
  toolsDbReads,
  listTripsFromRows,
  mileageDbReads,
  mileageMonthKey,
  tripRow,
} from "./sheetTables";

describe("stage 7 read flip — mileage", () => {
  const row = (TripID: string, Driver: string, by: string, Date: string) =>
    tripRow({ TripID, "Client Key": "", Date, Driver, "Logged By": by, Miles: "5" });
  const rows = [
    { ...row("MLG-20261101-080000", "Sam", "sam@x.com", "2026-11-01") },
    { ...row("MLG-20261203-090000", "Ty", "office@x.com", "12/3/2026") },
    { ...row("MLG-20261202-090000", "Ty", "ty@x.com", "2026-12-02") },
  ];

  it("needs the copy flag too", () => {
    process.env.COMPANION_MILEAGE_DB_READS = "true";
    expect(mileageDbReads()).toBe(false);
    process.env.COMPANION_MILEAGE_DB_WRITES = "true";
    expect(mileageDbReads()).toBe(true);
    delete process.env.COMPANION_MILEAGE_DB_READS;
    delete process.env.COMPANION_MILEAGE_DB_WRITES;
  });

  it("reads the sheet's two date styles", () => {
    expect(mileageMonthKey("2026-1-05")).toBe("2026-01");
    expect(mileageMonthKey("12/3/2026")).toBe("2026-12");
    expect(mileageMonthKey("junk")).toBe("");
  });

  it("office sees every driver, newest first, and may filter", () => {
    const r = listTripsFromRows(rows, { all: true, email: "office@x.com" });
    expect(r).toMatchObject({ isAdmin: true, users: ["Sam", "Ty"] });
    expect(r.trips.map((t) => t.TripID)).toEqual(["MLG-20261203-090000", "MLG-20261202-090000", "MLG-20261101-080000"]);
    const f = listTripsFromRows(rows, { all: true, email: "office@x.com" }, { user: "ty", month: "2026-12" });
    expect(f.trips).toHaveLength(2);
  });

  it("anyone else sees only trips they logged or that name them, and no driver list", () => {
    const r = listTripsFromRows(rows, { all: false, email: "Ty@x.com", myName: "ty" });
    expect(r).toMatchObject({ isAdmin: false, users: [] });
    expect(r.trips.map((t) => t.TripID)).toEqual(["MLG-20261203-090000", "MLG-20261202-090000"]);
    expect(listTripsFromRows(rows, { all: false, email: "sam@x.com" }).trips).toHaveLength(1);
    expect(listTripsFromRows(rows, { all: false, email: "" }).trips).toHaveLength(0);
  });
});

const drill = { id: "T-1", name: "Drill", type: "Power", location: "P1", locationLabel: "Smith - House", photoUrl: "x" };
const trip = (id: string, key: string, miles: string) => ({ TripID: id, "Client Key": key, Date: "2026-11-03", Driver: "Sam", "Logged By": "Sam@x.com", Miles: miles });

beforeAll(async () => {
  process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "stage7-")), "t.db")}`;
  await ensureDb();
});
afterEach(() => {
  delete process.env.COMPANION_TOOLS_DB_WRITES;
  delete process.env.COMPANION_MILEAGE_DB_WRITES;
  delete process.env.COMPANION_REQUISITIONS_DB_WRITES;
  callAppsScriptOrThrow.mockReset();
});

describe("stage 7 copy — flags off", () => {
  it("writes nothing and calls nothing", async () => {
    await mirrorToolWrite({ ok: true, tool: drill });
    await mirrorMileageWrite("sam@x.com");
    expect(await db.select().from(tools)).toEqual([]);
    expect(callAppsScriptOrThrow).not.toHaveBeenCalled();
  });
});

describe("stage 7 copy — tools", () => {
  it("upserts an edit, follows a rename, removes a delete, skips ok:false", async () => {
    process.env.COMPANION_TOOLS_DB_WRITES = "true";
    await mirrorToolWrite({ ok: true, tool: drill }, "T-1");
    await mirrorToolWrite({ ok: true, tool: { ...drill, location: "P2" } }, "T-1");
    expect((await db.select().from(tools)).map((t) => [t.id, t.location])).toEqual([["T-1", "P2"]]);

    await mirrorToolWrite({ ok: true, tool: { ...drill, id: "T-9" } }, "T-1");
    await mirrorToolWrite({ ok: false, tool: { ...drill, id: "T-bad" } });
    expect((await db.select().from(tools)).map((t) => t.id)).toEqual(["T-9"]);

    await mirrorToolWrite({ ok: true, deleted: true, toolId: "T-9" }, "T-9");
    expect(await db.select().from(tools)).toEqual([]);
  });

  it("backfill replaces the table and the check then reads clean", async () => {
    await db.insert(tools).values({ id: "stale" });
    callAppsScriptOrThrow.mockResolvedValue({ ok: true, tools: [drill, { id: "T-2", name: "Saw" }] });
    expect(await syncTools()).toEqual({ rows: 2 });
    expect(await compareTools()).toMatchObject({ sheet: 2, db: 2, missingFromDb: [], notOnSheet: [], changed: [] });
  });
});

describe("stage 7 copy — mileage", () => {
  it("a driver's answer upserts; an admin's answer replaces", async () => {
    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isAdmin: false, trips: [trip("MLG-1", "a", "5"), trip("MLG-1", "b", "7")] });
    await syncMileage("sam@x.com");
    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isAdmin: false, trips: [trip("MLG-1", "a", "6")] });
    await syncMileage("sam@x.com");
    const rows = await db.select().from(mileageTrips);
    expect(rows.map((r) => [r.clientKey, r.miles, r.loggedBy]).sort()).toEqual([["a", 6, "sam@x.com"], ["b", 7, "sam@x.com"]]);
    expect(JSON.parse(rows.find((r) => r.clientKey === "a")!.row).Miles).toBe("6");

    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isAdmin: true, trips: [trip("MLG-2", "c", "1")] });
    expect(await syncMileage("office@x.com")).toEqual({ rows: 1, full: true });
    expect((await db.select().from(mileageTrips)).map((r) => r.tripId)).toEqual(["MLG-2"]);
  });

  it("a failed copy is swallowed", async () => {
    process.env.COMPANION_MILEAGE_DB_WRITES = "true";
    callAppsScriptOrThrow.mockRejectedValue(new Error("sheet busy"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mirrorMileageWrite("sam@x.com")).resolves.toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("stage 7 copy — requisitions", () => {
  const req = (id: string, status: string) => ({ ReqID: id, Date: "2026-11-03", "Requested By": "Sam", "Requester Email": "Sam@x.com", Status: status });

  it("flag off does nothing; a lead's answer upserts; an office answer replaces and checks clean", async () => {
    await mirrorRequisitionWrite("sam@x.com");
    expect(callAppsScriptOrThrow).not.toHaveBeenCalled();

    process.env.COMPANION_REQUISITIONS_DB_WRITES = "true";
    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isOffice: false, requisitions: [req("REQ-1", "Requested")] });
    await mirrorRequisitionWrite("sam@x.com");
    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isOffice: false, requisitions: [req("REQ-1", "Ordered")] });
    await mirrorRequisitionWrite("sam@x.com");
    expect((await db.select().from(requisitions)).map((r) => [r.reqId, r.status, r.requesterEmail])).toEqual([["REQ-1", "Ordered", "sam@x.com"]]);
    await expect(compareRequisitions("sam@x.com")).rejects.toThrow(/office email/);

    callAppsScriptOrThrow.mockResolvedValue({ ok: true, isOffice: true, requisitions: [req("REQ-2", "Requested")] });
    expect(await syncRequisitions("office@x.com")).toEqual({ rows: 1, full: true });
    expect(await compareRequisitions("office@x.com")).toMatchObject({ sheet: 1, db: 1, missingFromDb: [], notOnSheet: [], changed: [] });
  });
});

describe("stage 7 read flip — tools", () => {
  it("needs the copy flag too", () => {
    process.env.COMPANION_TOOLS_DB_READS = "true";
    expect(toolsDbReads()).toBe(false);
    process.env.COMPANION_TOOLS_DB_WRITES = "true";
    expect(toolsDbReads()).toBe(true);
    delete process.env.COMPANION_TOOLS_DB_READS;
  });

  it("answers in Apps Script's toolsBootstrap shape", async () => {
    await db.delete(tools);
    await db.insert(tools).values([
      { id: "T-2", name: "Saw", type: "Power", condition: "Worn", location: "P1", photoLink: "https://drive.google.com/file/d/abc_1/view" },
      { id: "T-1", name: "Axe", type: "Hand", toolGroup: "Shop", location: "P9" },
      { id: "T-3", name: "Bit", type: "Power" },
    ]);
    const b = await toolsBootstrapFromDb({
      projects: [{ id: "P1", label: "Smith - House", lat: null, lng: null }],
      conditions: ["Good", "worn"],
      toolGroups: [],
    });
    expect(b.tools.map((t) => [t.id, t.locationLabel, t.photoUrl])).toEqual([
      ["T-1", "P9", ""],
      ["T-3", "", ""],
      ["T-2", "Smith - House", "https://drive.google.com/thumbnail?id=abc_1&sz=w800"],
    ]);
    expect(b.tools[0]).not.toHaveProperty("updatedAt");
    expect(b.conditions).toEqual(["Good", "worn"]);
    expect(b.toolGroups).toEqual(["Shop"]);
  });
});

describe("diffRows", () => {
  it("names what is missing, extra and changed, ignoring updatedAt", () => {
    const r = (id: string, v: string, updatedAt = "") => ({ id, v, updatedAt });
    expect(diffRows([r("a", "1"), r("b", "2"), r("c", "3")], [r("a", "1", "later"), r("b", "x"), r("d", "4")], (x) => x.id)).toEqual({
      sheet: 3,
      db: 3,
      missingFromDb: ["c"],
      notOnSheet: ["d"],
      changed: ["b"],
    });
  });
});
