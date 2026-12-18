import { describe, expect, it } from "vitest";
import { checkPno, pnoFromFields, type PnoLine } from "./invoicePno";

const line = (p: Partial<PnoLine>): PnoLine => ({
  name: "Line",
  code: "06 10 10",
  quantity: 1,
  unitCost: p.cost ?? 0,
  unitPrice: p.price ?? 0,
  cost: 0,
  price: 0,
  ...p,
});

describe("pnoFromFields", () => {
  it("reads the P&O field as a percent", () => {
    expect(pnoFromFields([{ name: "Status", value: "Active" }, { name: "P&O", value: "18" }])).toBe(18);
    expect(pnoFromFields([{ name: "P&O %", value: "13.25%" }])).toBe(13.25);
  });
  it("is null when the job has none", () => {
    expect(pnoFromFields([{ name: "P&O", value: "" }])).toBeNull();
    expect(pnoFromFields([])).toBeNull();
  });
});

describe("checkPno", () => {
  it("passes lines at the P&O, by total or by rate (live lines, Nov 2026)", () => {
    const r = checkPno(
      [
        line({ cost: 210, price: 247.8 }),
        // A time line: the rate is rounded, then × hours.
        line({ quantity: 0.38, unitCost: 95, unitPrice: 112.1, cost: 36.1, price: 42.598 }),
      ],
      18,
    );
    expect(r.off).toEqual([]);
    expect(r.judged).toBe(2);
  });

  it("flags a line priced at a 15.25% margin (Studio #53)", () => {
    const r = checkPno([line({ cost: 115.5, unitPrice: 136.28318584070797, price: 136.28 })], 18);
    expect(r.off).toHaveLength(1);
    expect(r.off[0].pno).toBe(17.99);
  });

  it("passes a customer's own P&O (Pole Barn, 13.25%)", () => {
    expect(checkPno([line({ cost: 1000, price: 1132.5 })], 13.25).off).toEqual([]);
    expect(checkPno([line({ cost: 1000, price: 1132.5 })], 18).off).toHaveLength(1);
  });

  it("skips deposit, warranty, sales tax and no-cost lines", () => {
    const r = checkPno(
      [
        line({ code: "CD", cost: -3000, price: -3000 }),
        line({ code: "88 90 00", cost: 50, price: 0 }),
        line({ code: "88 80 00", cost: 40, price: 40 }),
        line({ cost: 0, price: 125 }),
      ],
      18,
    );
    expect(r).toMatchObject({ judged: 0, off: [] });
  });

  it("does not judge an invoice billed at cost", () => {
    expect(checkPno([line({ cost: 100, price: 100 }), line({ cost: 50, price: 50 })], 18)).toMatchObject({
      atCost: true,
      off: [],
    });
  });

  it("judges nothing without a P&O", () => {
    expect(checkPno([line({ cost: 100, price: 150 })], null)).toMatchObject({ pno: null, off: [] });
  });
});
