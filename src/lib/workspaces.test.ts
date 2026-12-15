import { describe, expect, it } from "vitest";
import { ROLES, VIEWS, onePageRole, resolveAllowedViews, viewIdForPath } from "@/lib/views";
import {
  BARS,
  EXTRA_LINKS,
  OUTSIDE_WORKSPACES,
  WORKSPACES,
  activeBarKey,
  barFor,
  cleanBarKeys,
  cleanMenuKeys,
  drawerFor,
  locate,
  railFor,
} from "@/lib/workspaces";

const tabs = WORKSPACES.flatMap((w) => w.tabs);

describe("the workspace list", () => {
  it("puts every page on a workspace, or names why it is not", () => {
    const placed = new Set(tabs.map((t) => t.view));
    const pages = VIEWS.filter((v) => v.paths[0] && !v.paths[0].startsWith("/api/"));
    for (const v of pages) {
      expect(placed.has(v.id) || v.id in OUTSIDE_WORKSPACES, `${v.id} is on no workspace`).toBe(true);
    }
  });

  it("gates every tab by the view it claims", () => {
    for (const t of [...tabs, ...EXTRA_LINKS]) {
      expect(viewIdForPath(t.href), t.href).toBe(t.view);
    }
  });

  it("lists each page once", () => {
    expect(new Set(tabs.map((t) => t.view)).size).toBe(tabs.length);
  });

  it("finds the workspace for a child route", () => {
    expect(locate("/admin/copy")?.tab.view).toBe("page-copy");
    expect(locate("/trackingsheet")?.workspace.id).toBe("costing");
    expect(locate("/bill/123")).toBeNull();
  });
});

describe("the bottom bar", () => {
  const canFor = (role: (typeof ROLES)[number]) => {
    const views = resolveAllowedViews(role);
    return (v: string) => views.has(v);
  };

  it("gives every role a bar of at most five slots it can open", () => {
    // A one-page role's bar is its one page (the bookkeeper, owner 2026-12-15).
    for (const role of ROLES.filter((r) => onePageRole(r))) {
      expect(barFor(role, canFor(role)).map((i) => i.href), role).toEqual([onePageRole(role)!.home]);
    }
    for (const role of ROLES.filter((r) => !onePageRole(r))) {
      const items = barFor(role, canFor(role));
      expect(items.length, role).toBeGreaterThan(1);
      expect(items.length, role).toBeLessThanOrEqual(5);
      expect(items.length, role).toBe(BARS[role].length);
    }
  });

  it("gives leads a Home slot, and field staff Home plus their four pages and Jobs", () => {
    expect(barFor("lead", canFor("lead"))[0].key).toBe("today");
    expect(barFor("field", canFor("field")).map((i) => i.label)).toEqual([
      "Home",
      "Time",
      "Miles",
      "Tools",
      "Jobs",
    ]);
  });

  it("gives office and admin the same bar: Home, Jobs, Tools, Miles, Time", () => {
    for (const role of ["office", "admin"] as const) {
      expect(barFor(role, canFor(role)).map((i) => i.label), role).toEqual([
        "Home",
        "Jobs",
        "Tools",
        "Miles",
        "Time",
      ]);
    }
  });

  it("gives office and admin a Tools slot in place of Jobs", () => {
    for (const role of ["office", "admin"] as const) {
      const keys = barFor(role, canFor(role)).map((i) => i.key);
      expect(keys, role).toContain("tools");
      expect(keys, role).not.toContain("clients");
      expect(keys, role).not.toContain("incoming");
    }
  });

  it("lights the single page over the workspace that also holds it", () => {
    const items = barFor("office", canFor("office"));
    expect(activeBarKey(items, "/mileage-tracker")).toBe("mileage");
    expect(activeBarKey(items, "/employee-time")).toBe("employee-time");
    expect(activeBarKey(items, "/jobs-hub")).toBe("jobs-hub");
    expect(activeBarKey(items, "/")).toBe("today");
  });
});

describe("a role's saved bottom bar", () => {
  const all = () => true;
  it("replaces the shipped bar, in the saved order", () => {
    const bar = barFor("office", all, "", ["page:tools", "today"]);
    expect(bar.map((i) => i.key)).toEqual(["tools", "today"]);
  });
  it("falls back to the shipped bar when nothing saved can be opened", () => {
    expect(barFor("office", all, "", ["page:nope"]).map((i) => i.key)).toEqual(barFor("office", all).map((i) => i.key));
    expect(barFor("office", () => false, "", ["page:tools"])).toEqual(barFor("office", () => false));
  });
  it("keeps at most five known keys, once each", () => {
    expect(cleanBarKeys(["today", "today", "page:tools", "bogus", "page:mileage", "page:employee-time", "page:jobs-hub", "page:requisitions"])).toHaveLength(5);
  });
  it("the drawer lists what the saved bar leaves out", () => {
    const more = drawerFor("office", all, "", undefined, ["page:tools"]).map((i) => i.view);
    expect(more).not.toContain("tools");
    expect(more).toContain("jobs-hub");
  });
});

describe("a pinned bar slot", () => {
  const can = (role: (typeof ROLES)[number]) => {
    const views = resolveAllowedViews(role);
    return (v: string) => views.has(v);
  };
  it("takes the last slot of a full bar", () => {
    const items = barFor("office", can("office"), "bill-search");
    expect(items).toHaveLength(5);
    expect(items[4].key).toBe("bill-search");
    expect(items[0].key).toBe("today");
  });
  it("is ignored when it is already on the bar or cannot be opened", () => {
    expect(barFor("office", can("office"), "mileage").map((i) => i.key)).toEqual(
      barFor("office", can("office")).map((i) => i.key),
    );
    expect(barFor("field", can("field"), "journal").map((i) => i.key)).not.toContain("journal");
  });
});

describe("the iPad rail", () => {
  const can = (role: (typeof ROLES)[number]) => {
    const views = resolveAllowedViews(role);
    return (v: string) => views.has(v);
  };
  it("starts the office's rail with the owner's twelve, then a space, then every other workspace once", () => {
    const items = railFor("office", can("office"));
    const rail = items.map((i) => i.key);
    expect(rail.slice(0, 12)).toEqual(["today", "clients", "labor", "incoming", "close", "leads", "vendors", "employees", "time", "tools", "roadmap", "change-orders"]);
    expect(items[12].gap).toBe(true);
    expect(items.filter((i) => i.gap)).toHaveLength(1);
    expect(rail).toEqual(expect.arrayContaining(["search", "requests", "office"]));
    expect(rail).not.toContain("mywork");
    expect(rail).not.toContain("admin");
    expect(new Set(rail).size).toBe(rail.length);
  });
  it("keeps field staff's rail on their bar, with no second Time", () => {
    const rail = railFor("field", can("field"));
    expect(rail.slice(0, 5).map((i) => i.key)).toEqual(barFor("field", can("field")).map((i) => i.key));
    expect(rail.map((i) => i.key)).not.toContain("time");
  });
  it("does not repeat a pinned page that is already a top item", () => {
    const keys = railFor("admin", can("admin"), "employees").map((i) => i.key);
    expect(keys.filter((k) => k === "employees")).toHaveLength(1);
  });
  it("still lights one slot per page", () => {
    const rail = railFor("admin", can("admin"));
    expect(activeBarKey(rail, "/employees")).toBe("employees");
    expect(activeBarKey(rail, "/labor-rates")).toBe("employees");
    expect(activeBarKey(rail, "/payroll")).toBe("time");
        expect(activeBarKey(rail, "/employee-time")).toBe("time");
    expect(activeBarKey(rail, "/tools")).toBe("tools");
    expect(activeBarKey(rail, "/labor")).toBe("labor");
  });
  it("lists Feature Requests on the rail and in the drawer, and no Help", () => {
    for (const role of ["office", "field"] as const) {
      expect(railFor(role, can(role)).map((i) => i.key)).toContain("requests");
      expect(railFor(role, can(role)).map((i) => i.key)).not.toContain("help");
      expect(drawerFor(role, can(role)).map((i) => i.key)).toContain("requests");
      expect(drawerFor(role, can(role)).map((i) => i.key)).not.toContain("help");
    }
    expect(activeBarKey(railFor("office", can("office")), "/requests")).toBe("requests");
  });
  it("lights the parent workspace on a job page or a bill", () => {
    const rail = railFor("office", can("office"));
    expect(activeBarKey(rail, "/jobs")).toBe("clients");
    expect(activeBarKey(rail, "/budget-import")).toBe("clients");
    expect(activeBarKey(rail, "/bill/123")).toBe("close");
    expect(activeBarKey(rail, "/add-bill")).toBe("incoming");
    expect(activeBarKey(rail, "/bill-search")).not.toBe("close");
  });
});

describe("a role's side-menu edit", () => {
  const can = (role: (typeof ROLES)[number]) => {
    const views = resolveAllowedViews(role);
    return (v: string) => views.has(v);
  };
  it("takes a hidden item off the top group and the rest", () => {
    const keys = railFor("office", can("office"), "", { add: [], hide: ["page:vendors", "ws:requests"] }).map((i) => i.key);
    expect(keys).not.toContain("vendors");
    expect(keys).not.toContain("requests");
    expect(keys.slice(0, 8)).toEqual(["today", "clients", "labor", "incoming", "close", "leads", "employees", "time"]);
  });
  it("puts an added item at the end of the top group, before the space", () => {
    const items = railFor("office", can("office"), "", { add: ["page:bills"], hide: [] });
    expect(items[12].key).toBe("bills");
    expect(items[13].gap).toBe(true);
  });
  it("skips an added item the role cannot open", () => {
    const keys = railFor("field", can("field"), "", { add: ["ws:admin"], hide: [] }).map((i) => i.key);
    expect(keys).not.toContain("admin");
  });
  it("never takes Admin off the admin menu", () => {
    const keys = railFor("admin", can("admin"), "", { add: [], hide: ["ws:admin"] }).map((i) => i.key);
    expect(keys).toContain("admin");
  });
  it("puts named items in the admin's order and leaves the rest in place", () => {
    const base = railFor("office", can("office")).map((i) => i.key);
    const items = railFor("office", can("office"), "", { add: [], hide: [], order: ["ws:time", "today", "ws:close"] });
    const keys = items.map((i) => i.key);
    expect(keys.slice(0, 5)).toEqual(["time", "clients", "labor", "incoming", "today"]);
    expect(keys[8]).toBe("close");
    expect(new Set(keys)).toEqual(new Set(base));
    expect(items[12].gap).toBe(true);
  });
  it("keeps only known keys", () => {
    expect(cleanMenuKeys(["today", "ws:clients", "page:vendors", "ws:nope", 3, "today"])).toEqual([
      "today",
      "ws:clients",
      "page:vendors",
    ]);
  });
});

describe("the phone bar's drawer", () => {
  const can = (role: (typeof ROLES)[number]) => {
    const views = resolveAllowedViews(role);
    return (v: string) => views.has(v);
  };
  it("carries Payroll for the office and admin, whose Time page has no strip on a phone", () => {
    for (const role of ["office", "admin"] as const) {
      expect(drawerFor(role, can(role)).map((i) => i.href), role).toContain("/payroll");
    }
  });
  it("lists the Admin hub as its menu rows, not every Admin page", () => {
    const hrefs = drawerFor("admin", can("admin")).map((i) => i.href);
    expect(hrefs).toContain("/admin/skins");
    expect(hrefs).toContain("/ai-scripts");
    expect(hrefs).not.toContain("/ascentbot");
    expect(hrefs).not.toContain("/logs");
  });
  it("lists the People and Find hubs as their menu rows", () => {
    const hrefs = drawerFor("office", can("office")).map((i) => i.href);
    expect(hrefs).toContain("/safety-meeting");
    expect(hrefs).toContain("/bill-search");
    expect(hrefs).toContain("/vendors"); // its own rail entry
    expect(hrefs).not.toContain("/labor-rates");
    expect(hrefs).not.toContain("/onboarding/office");
    expect(hrefs).not.toContain("/expenditure-history");
  });
  it("holds pages each role can open, none already on the bar, none twice", () => {
    // A one-page role's page is on its bar, so its drawer is empty.
    for (const role of ROLES.filter((r) => onePageRole(r))) expect(drawerFor(role, can(role)), role).toEqual([]);
    for (const role of ROLES.filter((r) => !onePageRole(r))) {
      const items = drawerFor(role, can(role));
      const bar = barFor(role, can(role)).map((i) => i.href);
      expect(items.length, role).toBeGreaterThan(0);
      expect(new Set(items.map((i) => i.href)).size, role).toBe(items.length);
      for (const i of items) {
        expect(bar, `${role} ${i.key}`).not.toContain(i.href);
        expect(i.view === "" || can(role)(i.view), `${role} ${i.key}`).toBe(true);
      }
    }
  });
  it("follows the rail's order, then lists every other page, Safety Meeting last", () => {
    const keys = drawerFor("office", can("office")).map((i) => i.key);
    expect(keys.at(-1)).toBe("safety-meeting");
    expect(keys.slice(0, 8)).toEqual(["job-board", "labor", "incoming", "close", "leads", "vendors", "employees", "time-sync"]);
    expect(keys).toEqual(expect.arrayContaining(["incoming", "search"]));
  });
});
