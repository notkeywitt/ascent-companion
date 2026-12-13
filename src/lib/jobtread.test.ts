import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  budgetCodeMaps,
  pickTimeLeaf,
  timeTrackableLeaves,
  combineLines,
  createLine,
  getAllBillsForMonth,
  getInvoiceReconciliation,
  pageAll,
  pageEach,
  pave,
  approvalKind,
  expenseAccountFor,
  sunsetApprovalFields,
  sunsetCreditStuck,
  QBO_EXPENSE_ACCOUNT_ID,
  QBO_SUNSET_EXPENSE_ACCOUNT_ID,
  setBillFields,
  splitSunsetLines,
  sunsetCreditExternalId,
  sunsetDocName,
  sunsetSwitchBlocker,
  buybackExternalIdFor,
  isVendorInvoiceNumber,
  type PageWalk,
  type PaveConfig,
} from "./jobtread";

/**
 * pave()'s retry policy.
 *
 * COMPANION_WRITES_ENABLED is armed in production, so these paths are live
 * against the real JobTread org. The failure this guards against is concrete: if
 * a createDocument gets a 502 AFTER JobTread already created the bill, retrying
 * bills the job twice and nobody notices until reconciliation.
 *
 * So: reads may repeat, mutations may not — ever, for any reason.
 */

const cfg: PaveConfig = { grantKey: "test-key", orgId: "org1" };

const reply = (status: number, body: string) =>
  ({ ok: status >= 200 && status < 300, status, text: async () => body }) as unknown as Response;

const okBody = (data: unknown) => JSON.stringify(data);

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());

describe("pave — reads", () => {
  it("returns parsed data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(200, okBody({ job: { id: "j1" } }))),
    );
    await expect(pave(cfg, { job: { $: { id: "j1" }, id: {} } })).resolves.toEqual({
      job: { id: "j1" },
    });
  });

  it("retries a transient 502 and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(502, "bad gateway"))
      .mockResolvedValueOnce(reply(200, okBody({ job: { id: "j1" } })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { job: { id: {} } })).resolves.toEqual({ job: { id: "j1" } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a 429 (rate limited)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(429, "slow down"))
      .mockResolvedValueOnce(reply(200, okBody({ organization: {} })));
    vi.stubGlobal("fetch", fetchMock);
    await pave(cfg, { organization: { id: {} } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a network failure", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(reply(200, okBody({ job: {} })));
    vi.stubGlobal("fetch", fetchMock);
    await pave(cfg, { job: { id: {} } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after 3 attempts", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(503, "unavailable"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { job: { id: {} } })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does NOT retry a query error returned as a 200 with `errors`", async () => {
    // Repeating a malformed query just fails again — and it isn't transient.
    const fetchMock = vi
      .fn()
      .mockResolvedValue(reply(200, okBody({ errors: [{ message: "no such field" }] })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { job: { nope: {} } })).rejects.toThrow(/no such field/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry a bad grant key (plain-text non-JSON body)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(401, "Supplied key is invalid"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { job: { id: {} } })).rejects.toThrow(/Supplied key is invalid/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("pave — mutations are sent exactly once", () => {
  // Each of these is a real write path in the app today.
  const mutations: Record<string, unknown>[] = [
    { createDocument: { $: { type: "vendorBill" } } },
    { updateCostItem: { $: { id: "c1" } } },
    { deleteCostItem: { $: { id: "c1" } } },
    { createTimeEntry: { $: { userId: "u1" } } },
    { deleteTimeEntry: { $: { id: "t1" } } },
    { updateDocument: { $: { id: "d1" } } },
  ];

  it.each(mutations)("never retries %o on a 502", async (query) => {
    const fetchMock = vi.fn().mockResolvedValue(reply(502, "bad gateway"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, query)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a mutation on a network failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { createDocument: {} })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a mutation on a 429 either", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(429, "slow down"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { createPayment: {} })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when a mutation rides alongside a read in one query", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(503, "unavailable"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(pave(cfg, { job: { id: {} }, updateCostItem: {} })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Guards the exact false-positive that would break ordinary reads: selecting
  // createdAt/updatedAt must not make a read look like a write.
  it("still retries a read that merely selects createdAt / updatedAt", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(503, "unavailable"))
      .mockResolvedValueOnce(reply(200, okBody({ document: {} })));
    vi.stubGlobal("fetch", fetchMock);
    await pave(cfg, { document: { $: { id: "d1" }, createdAt: {}, updatedAt: {} } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("pave — request shape", () => {
  it("injects the grant key at the query root", async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, okBody({})));
    vi.stubGlobal("fetch", fetchMock);
    await pave(cfg, { job: { id: {} } });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.query.$.grantKey).toBe("test-key");
    expect(body.query.job).toEqual({ id: {} });
  });

  it("serializes the body once and reuses it across retries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(503, "x"))
      .mockResolvedValueOnce(reply(200, okBody({})));
    vi.stubGlobal("fetch", fetchMock);
    await pave(cfg, { job: { id: {} } });
    expect(fetchMock.mock.calls[0][1].body).toBe(fetchMock.mock.calls[1][1].body);
  });
});

/**
 * A DRAFT customer invoice does not invoice anything.
 *
 * `referencedDocuments` gains a customerInvoice node the moment a bill is
 * staged, at ANY status — so reading `type` alone counted a draft as invoiced
 * and a job's monthly "to be invoiced" total fell to $0 the instant someone
 * staged a draft. It read as "nothing left to bill" at exactly the moment there
 * was. Reported live on Berger Main House, September 2026.
 */
describe("getAllBillsForMonth — a draft invoice leaves a bill uninvoiced", () => {
  const bill = (invoiceStatus: string) => ({
    id: "b1",
    cost: 4163.75,
    status: "pending",
    issueDate: "2026-08-31",
    createdAt: "2026-08-31T00:00:00Z",
    fromName: "Island Custom Woodworks",
    account: { name: "Island Custom Woodworks" },
    job: { id: "j1", name: "Main House", location: { account: { name: "Kevin Berger" } } },
    referencedDocuments: { nodes: [{ type: "customerInvoice", status: invoiceStatus }] },
  });

  const stub = (invoiceStatus: string) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      reply(
        200,
        okBody({ organization: { documents: { nextPage: null, nodes: [bill(invoiceStatus)] } } }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("keeps a bill on a DRAFT invoice in the to-be-invoiced list", async () => {
    stub("draft");
    const out = await getAllBillsForMonth(cfg, 2026, 8);
    expect(out).toHaveLength(1);
    expect(out[0].invoiced).toBe(false);
    expect(out[0].cost).toBe(4163.75);
  });

  it("drops a bill once its invoice leaves draft", async () => {
    for (const status of ["pending", "approved", "paid"]) {
      stub(status);
      const out = await getAllBillsForMonth(cfg, 2026, 8);
      expect(out, `invoice status ${status}`).toHaveLength(0);
    }
  });

  it("still marks it invoiced when the caller asks to see invoiced bills", async () => {
    stub("approved");
    const out = await getAllBillsForMonth(cfg, 2026, 8, { includeInvoiced: true });
    expect(out[0].invoiced).toBe(true);
  });

  it("ASKS JobTread for the referenced invoice's status", async () => {
    // The silent-failure guard. Without `status` in the selection every
    // n.status is undefined, undefined !== "draft" is true, and the draft counts
    // as invoiced again — the original bug, with the fix still in place.
    const fetchMock = stub("draft");
    await getAllBillsForMonth(cfg, 2026, 8);
    const body = String(fetchMock.mock.calls[0][1].body);
    expect(body).toContain('"referencedDocuments":{"nodes":{"type":{},"status":{}}}');
  });
});

/**
 * getInvoiceReconciliation's completeness math — same draft bug, different
 * function. `resolveLive` treats any non-denied invoice as "live", draft
 * included, so a bill referencing only a draft invoice counted as invoiced and
 * the board's "to be invoiced" header (recon.remaining) undercounted by the
 * bill's whole cost. Reported live on Berger Main House against draft invoice
 * #12. Fixed WITHOUT touching what counts as "linked" — the `invoices` list
 * still surfaces a draft (so the office can see it exists, and so the
 * duplicate-billing check in the invoice review can still catch a bill
 * duplicated onto one) — only the completeness figures narrow to non-draft.
 */
describe("getInvoiceReconciliation — a draft invoice leaves the bill uninvoiced", () => {
  const stub = (invoiceStatus: string) => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))?.query;
      // Three sequential queries, in order: vendor bills, time entries,
      // customer invoices. Route each by its shape rather than call count, so
      // the test doesn't depend on the paging loop's exact structure.
      if (body?.job?.documents?.$?.where?.and?.[0]?.[1] === "vendorBill") {
        return reply(
          200,
          okBody({
            job: {
              documents: {
                nextPage: null,
                nodes: [
                  {
                    id: "b1",
                    cost: 4163.75,
                    issueDate: "2026-08-31",
                    status: "pending",
                    referencedDocuments: {
                      nodes: [{ id: "inv1", type: "customerInvoice", status: invoiceStatus }],
                    },
                  },
                ],
              },
            },
          }),
        );
      }
      if (body?.job?.timeEntries) {
        return reply(200, okBody({ job: { timeEntries: { nextPage: null, nodes: [] } } }));
      }
      // customerInvoice documents query
      return reply(
        200,
        okBody({
          job: {
            documents: {
              nextPage: null,
              nodes: [
                {
                  id: "inv1",
                  number: 12,
                  issueDate: null,
                  status: invoiceStatus,
                  cost: 4163.75,
                  priceWithTax: 4163.75,
                  amountPaid: 0,
                  referencedDocuments: { nodes: [] },
                },
              ],
            },
          },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("keeps the bill's cost in uninvoicedBillsCost while its invoice is a draft", async () => {
    stub("draft");
    const recon = await getInvoiceReconciliation(cfg, "j1", 2026, 8);
    expect(recon.uninvoicedBillsCost).toBe(4163.75);
    expect(recon.invoicedBillsCost).toBe(0);
    expect(recon.remaining).toBe(4163.75);
    expect(recon.reconciled).toBe(false);
  });

  it("reports that whole remainder as sitting on the draft, not stranded", async () => {
    stub("draft");
    const recon = await getInvoiceReconciliation(cfg, "j1", 2026, 8);
    // remaining - onDraftInvoiceCost == 0 is what turns the banner green
    // ("Ready to Invoice"): captured, just not sent. Anything > 0 is money on
    // no invoice at all, the only case "add or extend an invoice" is true of.
    expect(recon.onDraftInvoiceCost).toBe(4163.75);
    expect(recon.remaining - recon.onDraftInvoiceCost).toBe(0);
  });

  it("counts nothing as on-draft once the invoice leaves draft", async () => {
    stub("pending");
    const recon = await getInvoiceReconciliation(cfg, "j1", 2026, 8);
    expect(recon.onDraftInvoiceCost).toBe(0);
  });

  it("still lists the draft invoice — visibility isn't what's wrong", async () => {
    stub("draft");
    const recon = await getInvoiceReconciliation(cfg, "j1", 2026, 8);
    expect(recon.invoices.map((i) => i.id)).toEqual(["inv1"]);
  });

  it("moves the bill to invoicedBillsCost once the invoice leaves draft", async () => {
    for (const status of ["pending", "approved"]) {
      stub(status);
      const recon = await getInvoiceReconciliation(cfg, "j1", 2026, 8);
      expect(recon.uninvoicedBillsCost, `status ${status}`).toBe(0);
      expect(recon.invoicedBillsCost, `status ${status}`).toBe(4163.75);
      expect(recon.reconciled, `status ${status}`).toBe(true);
    }
  });
});

/**
 * The real Apartment Remod shape that broke a live import: cost code 26 20 00
 * carries a Materials leaf FIRST and a Labor leaf second. First-leaf-wins hands
 * the labor CSV the Materials leaf, and JobTread rejects the row mid-import with
 * "Cannot create time entry for cost item with a cost type that is not able to
 * be time tracked."
 */
describe("budgetCodeMaps — a time entry needs the time-trackable leaf", () => {
  const items = [
    { id: "materials", number: "26 20 00", name: "Electrical Post-Cover", timeTrackable: false },
    { id: "labor", number: "26 20 00", name: "Electrical Post-Cover", timeTrackable: true },
    { id: "sub-only", number: "01 51 10", name: "Temporary Sanitation", timeTrackable: false },
    { id: "labor-first", number: "01 31 00", name: "Principal", timeTrackable: true },
    { id: "labor-second", number: "01 31 00", name: "Principal", timeTrackable: true },
  ];

  it("keeps first-leaf-wins for coding but picks the Labor leaf for time", () => {
    const { byCode, timeTrackable } = budgetCodeMaps(items);
    expect(byCode["26 20 00"]).toBe("materials");
    expect(timeTrackable["26 20 00"]).toBe("labor");
  });

  it("omits a code with no time-trackable leaf, so the row is held back", () => {
    const { byCode, timeTrackable } = budgetCodeMaps(items);
    expect(byCode["01 51 10"]).toBe("sub-only");
    expect(timeTrackable["01 51 10"]).toBeUndefined();
  });

  it("first wins among several time-trackable leaves", () => {
    expect(budgetCodeMaps(items).timeTrackable["01 31 00"]).toBe("labor-first");
  });
});

/**
 * THE SAME TRAP, ON THE PHONE. The /employee-time cost-code picker offered
 * every budget line under a code, so an employee could pick "01 51 20 —
 * Materials" and JobTread refused the hour at write time, long after they had
 * gone home. These two decide what the picker offers and how a record already
 * stranded that way is repaired.
 */
describe("time-trackable leaves — what a phone may code an hour to", () => {
  const items = [
    { id: "mat", number: "01 51 20", name: "Temporary Utilities", detail: "Materials", timeTrackable: false },
    { id: "lab", number: "01 51 20", name: "Temporary Utilities", detail: "Labor", timeTrackable: true },
    { id: "sub", number: "01 51 10", name: "Temporary Sanitation", timeTrackable: false },
  ];

  it("offers only the lines JobTread will accept", () => {
    const { items: shown, filtered } = timeTrackableLeaves(items);
    expect(filtered).toBe(true);
    expect(shown.map((b) => b.id)).toEqual(["lab"]);
  });

  it("offers EVERY line when nothing reads as trackable, rather than nothing", () => {
    // "None trackable" almost always means the flag couldn't be read. An empty
    // dropdown stops a crew logging time at all, which is worse than the
    // refusal it would prevent — so the old behaviour is the fallback.
    const unreadable = items.map((b) => ({ ...b, timeTrackable: undefined }));
    const { items: shown, filtered } = timeTrackableLeaves(unreadable);
    expect(filtered).toBe(false);
    expect(shown).toHaveLength(3);
  });

  it("moves a stranded record to the Labor line of the SAME code", () => {
    expect(pickTimeLeaf(items, "mat")).toEqual({ costItemId: "lab", moved: true, number: "01 51 20" });
  });

  it("leaves a record that is already on the Labor line alone", () => {
    expect(pickTimeLeaf(items, "lab")).toEqual({ costItemId: "lab", moved: false, number: "01 51 20" });
  });

  it("refuses to guess when the code has no Labor line", () => {
    // "" is what tells the retry to stop and say so, instead of posting the
    // hours to whatever line happens to be first.
    expect(pickTimeLeaf(items, "sub")).toEqual({ costItemId: "", moved: false, number: "01 51 10" });
  });

  it("falls back to the row's own cost code when the line id is unknown", () => {
    // A leaf deleted from the budget since the record was written.
    expect(pickTimeLeaf(items, "gone", "01 51 20")).toMatchObject({ costItemId: "lab", moved: true });
  });

  it("changes nothing when no line reads as trackable", () => {
    const unreadable = items.map((b) => ({ ...b, timeTrackable: undefined }));
    expect(pickTimeLeaf(unreadable, "mat")).toEqual({ costItemId: "mat", moved: false, number: "01 51 20" });
  });
});

/**
 * THE LINE-LEVEL TAX FLAG.
 *
 * `isTaxable` does nothing on the vendor bill it is written to, which is
 * exactly why it was set to `false` for years and why nothing caught it: Create
 * Invoice COPIES it onto the client invoice, where it decides whether the
 * client is taxed on that cost. One line of Ferron's Element Smart Roofing bill
 * carried a `false` and invoice #382 under-billed $409.52 of sales tax.
 *
 * Pinned here because the defect is invisible everywhere else — the invoice
 * still foots, against the reduced tax JobTread then states.
 */
describe("bill lines are written taxable", () => {
  /** Every `$` argument sent, across all the calls a write path makes. */
  async function argsSentBy(run: () => Promise<unknown>) {
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        const q = JSON.parse(init.body).query as Record<string, any>;
        for (const root of Object.keys(q)) {
          if (root === "$") continue;
          if (q[root]?.$) sent.push(q[root].$);
        }
        return reply(
          200,
          okBody({
            createCostItem: { createdCostItem: { id: "ci1" } },
            updateCostItem: { costItem: { id: "ci1" } },
            updateDocument: { document: { id: "doc1" } },
          }),
        );
      }),
    );
    await run();
    return sent;
  }

  it("createLine sends isTaxable true, on the insert and on the re-assert", async () => {
    const sent = await argsSentBy(() =>
      createLine(cfg, "doc1", { name: "Roof Work Scope", quantity: 1, unitCost: 4156.25 }),
    );
    const flags = sent.filter((a) => "isTaxable" in a).map((a) => a.isTaxable);
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.every((f) => f === true)).toBe(true);
    // The carve guard is the DOCUMENT's rate, not the line's flag. Both are
    // needed, and confusing the two is what put a `false` on a bill line.
    expect(sent.some((a) => a.taxRate === 0)).toBe(true);
  });

  it("combineLines keeps the folded line taxable", async () => {
    const sent = await argsSentBy(() =>
      combineLines(cfg, {
        docId: "doc1",
        keepId: "ci1",
        deleteIds: [],
        name: "Folded",
        extendedCost: 100,
      }),
    );
    const flags = sent.filter((a) => "isTaxable" in a).map((a) => a.isTaxable);
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.every((f) => f === true)).toBe(true);
  });
});

/**
 * The paged walk.
 *
 * The bug this replaced: about forty hand-written cursor loops, each with its
 * own stop limit, each ending SILENTLY when it hit that limit. A job with more
 * bills than its loop allowed handed back a short list and a total that was too
 * low, and nothing said so. These tests fix the two rules that stop that:
 * running out of pages throws, and an intentional sample does not.
 */

/** Serve `pages` in order, each as one Pave answer under `organization.things`. */
const pagedFetch = (pages: { rows: unknown[]; next?: string | null }[]) => {
  const seen: (string | undefined)[] = [];
  let i = 0;
  const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    seen.push(body?.query?.organization?.things?.$?.page);
    const p = pages[Math.min(i++, pages.length - 1)];
    return reply(
      200,
      okBody({ organization: { things: { nodes: p.rows, nextPage: p.next ?? null } } }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return { seen, calls: () => fetchMock.mock.calls.length };
};

const thingWalk = (over: Partial<PageWalk<number>> = {}): PageWalk<number> => ({
  label: "organization.things",
  query: (args) => ({ organization: { $: { id: "org1" }, things: { $: args, nextPage: {} } } }),
  pick: (r) => r?.organization?.things,
  ...over,
});

describe("pageAll / pageEach", () => {
  it("follows the cursor to the last page and returns every row", async () => {
    const { seen } = pagedFetch([
      { rows: [1, 2], next: "c1" },
      { rows: [3, 4], next: "c2" },
      { rows: [5], next: null },
    ]);
    await expect(pageAll<number>(cfg, thingWalk())).resolves.toEqual([1, 2, 3, 4, 5]);
    // First request carries no cursor; each later one carries the previous token.
    expect(seen).toEqual([undefined, "c1", "c2"]);
  });

  it("asks for 100 rows a page — JobTread's cap", async () => {
    pagedFetch([{ rows: [], next: null }]);
    let sent: Record<string, unknown> = {};
    await pageAll(cfg, thingWalk({ query: (args) => ((sent = args), { organization: {} }) }));
    expect(sent.size).toBe(100);
  });

  it("THROWS rather than return a short answer when it runs out of pages", async () => {
    // Every page reports another one after it, so the cursor never clears.
    pagedFetch([{ rows: [1], next: "more" }]);
    await expect(pageAll(cfg, thingWalk({ maxPages: 3 }))).rejects.toThrow(
      /more than 300 rows of organization\.things/,
    );
  });

  it("names the connection and the ceiling in that error", async () => {
    pagedFetch([{ rows: [1], next: "more" }]);
    await expect(pageAll(cfg, thingWalk({ maxPages: 2, size: 50 }))).rejects.toThrow(
      /organization\.things.*Narrow the query, or raise maxPages/s,
    );
  });

  it("stopAfterPages is a sample, not a failure — it returns quietly", async () => {
    const { calls } = pagedFetch([{ rows: [7], next: "more" }]);
    // readLastUsed() reads one page of newest-first entries on purpose.
    await expect(pageAll(cfg, thingWalk({ stopAfterPages: 1 }))).resolves.toEqual([7]);
    expect(calls()).toBe(1);
  });

  it("stopAfterPages wins over maxPages, so a sample never throws", async () => {
    pagedFetch([{ rows: [7], next: "more" }]);
    await expect(pageAll(cfg, thingWalk({ stopAfterPages: 1, maxPages: 100 }))).resolves.toEqual([
      7,
    ]);
  });

  it("a walk that ends on its last page does not throw at the ceiling", async () => {
    // Exactly maxPages pages, the last with no cursor. This is a complete read.
    pagedFetch([
      { rows: [1], next: "c1" },
      { rows: [2], next: null },
    ]);
    await expect(pageAll(cfg, thingWalk({ maxPages: 2 }))).resolves.toEqual([1, 2]);
  });

  it('onPage returning "stop" ends the walk early without an error', async () => {
    const { calls } = pagedFetch([{ rows: [1], next: "more" }]);
    const got: number[] = [];
    await pageEach<number>(cfg, thingWalk(), (rows) => {
      got.push(...rows);
      return "stop"; // what a search loop does once it has found its row
    });
    expect(got).toEqual([1]);
    expect(calls()).toBe(1);
  });

  it("reads withValues for a GROUPED connection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        reply(
          200,
          okBody({ organization: { things: { withValues: [{ total: 5 }], nextPage: null } } }),
        ),
      ),
    );
    await expect(pageAll(cfg, thingWalk())).resolves.toEqual([{ total: 5 }]);
  });

  it("treats a missing connection as no rows rather than throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply(200, okBody({ organization: {} }))),
    );
    await expect(pageAll(cfg, thingWalk())).resolves.toEqual([]);
  });
});

/**
 * "Push as Expense" needs a paid-from account. Sent without one, JobTread keeps
 * "bill" and answers 200 — which is how Expenses kept reaching QuickBooks as
 * payable Bills.
 */
describe("expenseAccountFor", () => {
  it("pays Sunset from Banner Bank and everyone else from the card", () => {
    expect(expenseAccountFor({ name: "Sunset Builders Supply" })).toBe(QBO_SUNSET_EXPENSE_ACCOUNT_ID);
    expect(expenseAccountFor({ name: "Lowe's" })).toBe(QBO_EXPENSE_ACCOUNT_ID);
    expect(expenseAccountFor({})).toBe(QBO_EXPENSE_ACCOUNT_ID);
  });
});

describe("sunsetSwitchBlocker", () => {
  const draft = { status: "draft", cost: 42, name: "Expense", qboDocumentType: "purchase", qboId: "" };
  const credit = { ...draft, cost: -13.99, name: "Bill", qboDocumentType: "vendorCredit" };
  it("lets a draft Sunset Expense and a draft Sunset credit through", () => {
    expect(sunsetSwitchBlocker(draft)).toBe("");
    expect(sunsetSwitchBlocker(credit)).toBe("");
  });
  it("leaves non-drafts, QuickBooks docs and finished ones alone", () => {
    expect(sunsetSwitchBlocker({ ...draft, status: "pending" })).toBe("not draft");
    expect(sunsetSwitchBlocker({ ...draft, qboId: "bill:123" })).toBe("in QuickBooks");
    expect(sunsetSwitchBlocker({ ...draft, name: "Bill", qboDocumentType: "bill" })).toBe("already a Bill");
    expect(sunsetSwitchBlocker({ ...draft, name: "Bill", qboDocumentType: null })).toBe("already a Bill");
    expect(sunsetSwitchBlocker({ ...credit, name: "Credit" })).toBe("already a Credit");
  });
  it("still switches a bill when either field says Expense", () => {
    expect(sunsetSwitchBlocker({ ...draft, qboDocumentType: "bill" })).toBe("");
    expect(sunsetSwitchBlocker({ ...draft, name: "Bill" })).toBe("");
  });
  it("names a Sunset invoice a Bill and a negative one a Credit", () => {
    expect(sunsetDocName(42)).toBe("Bill");
    expect(sunsetDocName(0)).toBe("Bill");
    expect(sunsetDocName(-1)).toBe("Credit");
  });
  it("never switches a statement bill", () => {
    expect(sunsetSwitchBlocker({ ...draft, externalId: "STMT-1a2b3c4d" })).toBe("a statement bill");
    expect(sunsetSwitchBlocker({ ...draft, externalId: "676708" })).toBe("");
  });
});

describe("splitSunsetLines", () => {
  type L = { cost: number; tax?: boolean };
  const amt = (l: L) => l.cost;
  const tax = (l: L) => !!l.tax;
  it("splits a purchase and a return", () => {
    const buy = { cost: 174.38 };
    const ret = { cost: -159 };
    expect(splitSunsetLines([buy, ret], amt, tax)).toEqual({ purchases: [buy], returns: [ret], mixed: true });
  });
  it("leaves a bill of one sign alone", () => {
    expect(splitSunsetLines([{ cost: 5 }, { cost: 7 }], amt, tax).mixed).toBe(false);
    expect(splitSunsetLines([{ cost: -5 }, { cost: -7 }], amt, tax).mixed).toBe(false);
  });
  it("keeps the sales-tax line with the purchases and never counts it as a side", () => {
    const t = { cost: 4, tax: true };
    const ret = { cost: -10 };
    const r = splitSunsetLines([t, ret], amt, tax);
    expect(r.mixed).toBe(false);
    const buy = { cost: 20 };
    expect(splitSunsetLines([buy, t, ret], amt, tax).purchases).toEqual([buy, t]);
  });
  it("lets a mixed bill through the switch even when it already reads as done", () => {
    expect(
      sunsetSwitchBlocker({ status: "draft", cost: 15.38, name: "Expense", qboDocumentType: "purchase", mixed: true }),
    ).toBe("");
  });
  it("numbers the Credit after the invoice, inside 32 characters", () => {
    expect(sunsetCreditExternalId("719582")).toBe("719582-CR");
    expect(sunsetCreditExternalId("x".repeat(40))).toHaveLength(32);
  });
});

describe("setBillFields — Push as", () => {
  /** The updateDocument `$` it sent, answering with `stored` as JobTread's type. */
  async function write(
    fields: Parameters<typeof setBillFields>[2],
    stored: string | null,
    opts?: Parameters<typeof setBillFields>[3],
  ) {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => {
        sent = JSON.parse(init.body).query.updateDocument.$;
        return reply(200, okBody({ updateDocument: { document: { id: "doc1", qboDocumentType: stored } } }));
      }),
    );
    await setBillFields(cfg, "doc1", fields, opts);
    return sent;
  }

  it("sends the paid-from account with Push as Expense", async () => {
    const sent = await write({ name: "Expense", qboDocumentType: "purchase" }, "purchase");
    expect(sent.qboAccountId).toBe(QBO_EXPENSE_ACCOUNT_ID);
  });

  it("sends the caller's paid-from account when one is given", async () => {
    const sent = await write({ name: "Expense", qboDocumentType: "purchase" }, "purchase", {
      expenseAccountId: QBO_SUNSET_EXPENSE_ACCOUNT_ID,
    });
    expect(sent.qboAccountId).toBe(QBO_SUNSET_EXPENSE_ACCOUNT_ID);
  });

  it("clears the account with Push as Bill", async () => {
    const sent = await write({ name: "Bill", qboDocumentType: "bill" }, "bill");
    expect(sent.qboAccountId).toBeNull();
  });

  it("leaves the account alone when Push as is not being written", async () => {
    const sent = await write({ name: "Expense" }, "purchase");
    expect("qboAccountId" in sent).toBe(false);
  });

  it("throws when JobTread keeps the old type", async () => {
    await expect(write({ name: "Expense", qboDocumentType: "purchase" }, "bill")).rejects.toThrow(
      "JobTread kept Push as Bill.",
    );
  });

  it("takes a vendor credit as Push as Bill: JobTread turns a negative Bill into one", async () => {
    const sent = await write({ name: "Credit", qboDocumentType: "bill" }, "vendorCredit");
    expect(sent.qboAccountId).toBeNull();
  });

  it("refuses when a credit-card credit stays one", async () => {
    await expect(write({ name: "Credit", qboDocumentType: "bill" }, "creditCardCredit")).rejects.toThrow(
      "JobTread kept Push as Expense.",
    );
  });
});

/**
 * Sunset never reaches QuickBooks as an Expense (owner, 2026-11-18). The ~95
 * drafts filed as Expenses before then are turned on approval.
 */
describe("approvalKind", () => {
  const sunset = { accountName: "Sunset Builders Supply" };
  it("sends a Sunset draft as a Bill, or a Credit when negative, whatever it says", () => {
    expect(approvalKind({ ...sunset, name: "Expense", qboDocumentType: "purchase", cost: 42 })).toBe("Bill");
    expect(approvalKind({ ...sunset, name: "Expense", qboDocumentType: "purchase", cost: -42 })).toBe("Credit");
    expect(approvalKind({ ...sunset, name: "Bill", qboDocumentType: "bill", cost: 42 })).toBe("Bill");
    expect(approvalKind({ ...sunset, name: "Bill", qboDocumentType: "vendorCredit", cost: -5 })).toBe("Credit");
  });
  it("keeps everyone else's Expense an Expense", () => {
    expect(approvalKind({ accountName: "Lowe's", name: "Expense", cost: 42 })).toBe("Expense");
    expect(approvalKind({ accountName: "Lowe's", qboDocumentType: "purchase", cost: 42 })).toBe("Expense");
    expect(approvalKind({ accountName: "Lowe's", name: "Bill", qboDocumentType: "bill", cost: 42 })).toBe("Bill");
    expect(approvalKind({ accountName: "Lowe's", name: "Bill", cost: -3 })).toBe("Credit");
  });
});

describe("sunsetApprovalFields", () => {
  const old = {
    accountName: "Sunset Builders Supply",
    name: "Expense",
    qboDocumentType: "purchase",
    qboAccountId: QBO_SUNSET_EXPENSE_ACCOUNT_ID,
    cost: 58.9,
  };
  it("turns a Sunset Expense into a Bill with Push as Bill", () => {
    expect(sunsetApprovalFields(old)).toEqual({ name: "Bill", qboDocumentType: "bill" });
  });
  it("turns a negative one into a Credit", () => {
    expect(sunsetApprovalFields({ ...old, cost: -63.69 })).toEqual({ name: "Credit", qboDocumentType: "bill" });
    expect(
      sunsetApprovalFields({ ...old, name: "Credit", qboDocumentType: "creditCardCredit", cost: -63.69 }),
    ).toEqual({ name: "Credit", qboDocumentType: "bill" });
  });
  it("catches either field, or the Banner Bank account alone", () => {
    expect(sunsetApprovalFields({ ...old, qboDocumentType: "bill", qboAccountId: null })).not.toBeNull();
    expect(sunsetApprovalFields({ ...old, name: "Bill", qboAccountId: null })).not.toBeNull();
    expect(sunsetApprovalFields({ ...old, name: "Bill", qboDocumentType: "bill" })).not.toBeNull();
  });
  it("leaves a Sunset Bill or Credit as it is", () => {
    expect(sunsetApprovalFields({ ...old, name: "Bill", qboDocumentType: "bill", qboAccountId: null })).toBeNull();
    expect(
      sunsetApprovalFields({ ...old, name: "Bill", qboDocumentType: "vendorCredit", qboAccountId: null, cost: -5 }),
    ).toBeNull();
  });
  it("never touches another vendor's Expense", () => {
    expect(sunsetApprovalFields({ ...old, accountName: "Lowe's", qboAccountId: QBO_EXPENSE_ACCOUNT_ID })).toBeNull();
  });
});

describe("sunsetCreditStuck", () => {
  const now = new Date("2026-12-13T18:00:00Z");
  const credit = { cost: -149.59, qboId: null, qboIsIgnored: false, createdAt: "2026-10-27T17:23:51Z", closedAt: null };
  it("flags an approved credit with no QuickBooks id after 2 days", () => {
    expect(sunsetCreditStuck({ ...credit, status: "approved", closedAt: "2026-12-11T17:00:00Z" }, now)).toBe("approved");
    expect(sunsetCreditStuck({ ...credit, status: "approved", closedAt: "2026-12-12T19:00:00Z" }, now)).toBeNull();
  });
  it("flags a credit still pending after 14 days", () => {
    expect(sunsetCreditStuck({ ...credit, status: "pending" }, now)).toBe("pending");
    expect(sunsetCreditStuck({ ...credit, status: "pending", createdAt: "2026-12-03T19:04:43Z" }, now)).toBeNull();
  });
  it("leaves credits in QuickBooks, not meant for it, drafts and bills alone", () => {
    expect(sunsetCreditStuck({ ...credit, status: "approved", qboId: "vendorCredit:1" }, now)).toBeNull();
    expect(sunsetCreditStuck({ ...credit, status: "approved", qboIsIgnored: true }, now)).toBeNull();
    expect(sunsetCreditStuck({ ...credit, status: "draft" }, now)).toBeNull();
    expect(sunsetCreditStuck({ ...credit, status: "pending", cost: 12 }, now)).toBeNull();
  });
});

describe("buybackExternalIdFor", () => {
  it("keys a buyback on the source's Sunset invoice number", () => {
    expect(buybackExternalIdFor("714536", "22PfZeNdFq6u")).toBe("714536-BB");
    expect(buybackExternalIdFor("719582-CR", "d")).toBe("719582-CR-BB");
  });
  it("falls back to the legacy key when the source has no invoice number", () => {
    for (const ext of ["", "INV-407785dd", "22PfZeNdFq6u", "BUYBACK-22PeB23GKKjp", null]) {
      expect(buybackExternalIdFor(ext, "22PgDHAXaSwh")).toBe("BUYBACK-22PgDHAXaSwh");
    }
  });
  it("stays inside JobTread's 32 characters", () => {
    expect(buybackExternalIdFor("X".repeat(40), "d").length).toBe(32);
  });
  it("tells a vendor number from a minted id", () => {
    expect(isVendorInvoiceNumber("714536")).toBe(true);
    expect(isVendorInvoiceNumber("INV-407785dd")).toBe(false);
    expect(isVendorInvoiceNumber("22PgjbZxTLcs")).toBe(false);
  });
});
