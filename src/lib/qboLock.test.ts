import { beforeEach, describe, expect, it, vi } from "vitest";

const pave = vi.fn();
const pageAll = vi.fn();
vi.mock("@/lib/jobtread", () => ({
  pave: (...a: unknown[]) => pave(...a),
  pageAll: (...a: unknown[]) => pageAll(...a),
}));

import { qboLock } from "./qboLock";

beforeEach(() => {
  vi.clearAllMocks();
  pave.mockResolvedValue({ document: { id: "d1", qboId: null } });
  pageAll.mockResolvedValue([{ id: "c1" }, { id: "c2" }]);
});

describe("qboLock with costItemIds", () => {
  it("passes lines that sit on an unpushed document", async () => {
    expect(await qboLock({} as never, { docId: "d1", costItemIds: ["c1", "c2"] })).toBeNull();
  });

  it("refuses a line from another document, before reading the lock", async () => {
    const r = await qboLock({} as never, { docId: "d1", costItemIds: ["c1", "c9"] });
    expect(r?.status).toBe(400);
    expect((await r!.json()).error).toContain("c9");
    expect(pave).not.toHaveBeenCalled();
  });

  it("requires docId when lines are named", async () => {
    expect((await qboLock({} as never, { costItemIds: ["c1"] }))?.status).toBe(400);
  });

  it("fails closed when the lines cannot be read", async () => {
    pageAll.mockRejectedValue(new Error("down"));
    expect((await qboLock({} as never, { docId: "d1", costItemIds: ["c1"] }))?.status).toBe(502);
  });

  it("still locks a pushed document whose lines all match", async () => {
    pave.mockResolvedValue({ document: { id: "d1", qboId: "77" } });
    expect((await qboLock({} as never, { docId: "d1", costItemIds: ["c1"] }))?.status).toBe(409);
  });
});
