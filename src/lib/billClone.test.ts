import { describe, expect, it } from "vitest";

import {
  canReclone,
  checkAgainstStatements,
  cloneExternalId,
  compareClone,
  pairStage,
  qboDeleteList,
  qboDeleteText,
  removeOriginalRefusal,
  hasLiveClone,
  monthRange,
  planClones,
  withDeletedOriginals,
  type CloneDoc,
} from "./billClone";

const doc = (o: Partial<CloneDoc>): CloneDoc => ({
  id: "d1",
  jobId: "j1",
  jobName: "Shop",
  number: "1",
  externalId: "714268",
  issueDate: "2026-10-01",
  cost: 9.99,
  name: "Expense",
  status: "approved",
  qboDocumentType: "purchase",
  qboId: "purchase:1",
  ...o,
});

describe("bill clones", () => {
  it("names a clone with -B, inside 32", () => {
    expect(cloneExternalId({ id: "x", externalId: "714268" })).toBe("714268-B");
    expect(cloneExternalId({ id: "x", externalId: "" })).toBe("x-B");
    expect(cloneExternalId({ id: "x", externalId: "A".repeat(40) })).toHaveLength(32);
  });

  it("pairs each Expense with its clone and walks the stages", () => {
    const orig = doc({});
    const clone = doc({ id: "c1", externalId: "714268-B", status: "draft", qboId: "" });
    expect(planClones([orig]).pairs[0].stage).toBe("no clone");
    expect(planClones([orig, clone]).pairs[0].stage).toBe("cloned");
    const bill = { ...clone, name: "Bill", qboDocumentType: "bill" };
    expect(planClones([orig, bill]).pairs[0].stage).toBe("bill");
    const sent = { ...bill, status: "pending", qboId: "77" };
    expect(planClones([orig, sent]).pairs[0].stage).toBe("approved");
    const plan = planClones([{ ...orig, status: "denied" }, sent]);
    expect(plan.pairs[0].stage).toBe("done");
    expect(plan.extraClones).toHaveLength(0);
  });

  it("leaves credits, voids and statement bills alone, and flags extras", () => {
    const plan = planClones([
      doc({ id: "cr", cost: -10, name: "Credit", qboDocumentType: "vendorCredit" }),
      doc({ id: "v", status: "denied" }),
      doc({ id: "s", externalId: "STMT-1", name: "Bill", qboDocumentType: "bill" }),
      doc({ id: "e", externalId: "999-B", name: "Bill", qboDocumentType: "bill" }),
    ]);
    expect(plan.pairs).toHaveLength(0);
    expect(plan.skipped.map((d) => d.id)).toEqual(["cr", "s"]);
    expect(plan.extraClones.map((d) => d.id)).toEqual(["e"]);
  });

  it("pairs a clone with the live re-made bill, not the void on the old job", () => {
    const voided = doc({ id: "old", jobId: "bunk", status: "denied" });
    const live = doc({ id: "new", jobId: "main" });
    const clone = doc({ id: "c1", jobId: "main", externalId: "714268-B", status: "draft", qboId: "" });
    const plan = planClones([voided, live, clone]);
    expect(plan.pairs).toHaveLength(1);
    expect(plan.pairs[0].original.id).toBe("new");
    expect(plan.pairs[0].clone?.id).toBe("c1");
    expect(plan.pairs[0].differences).toEqual([]);
    expect(hasLiveClone([voided, live, clone], live)).toBe(true);
  });

  it("offers a move for a draft copy on the wrong job", () => {
    const plan = planClones([
      doc({ jobId: "main" }),
      doc({ id: "c1", jobId: "bunk", externalId: "714268-B", status: "draft", qboId: "" }),
    ]);
    expect(plan.pairs[0].differences).toEqual(["job"]);
    expect(canReclone(plan.pairs[0])).toBe(true);
  });

  it("flags a clone whose amount differs", () => {
    const plan = planClones([doc({}), doc({ id: "c1", externalId: "714268-B", cost: 10 })]);
    expect(plan.pairs[0].differences).toEqual(["amount 9.99 vs 10"]);
  });

  it("checks clones against statement lines", () => {
    const plan = planClones([doc({}), doc({ id: "c1", externalId: "714268-B", status: "draft" })]);
    const r = checkAgainstStatements(plan.pairs, [
      { number: "714268", amount: 9.99, statement: "S" },
      { number: "800000", amount: 5, statement: "S" },
    ]);
    expect(r.byCloneId.c1.verdict).toBe("match");
    expect(r.unmatched.map((l) => l.number)).toEqual(["800000"]);
  });

  it("reads a month", () => {
    expect(monthRange("2026-10")).toEqual({ first: "2026-10-01", last: "2026-10-31" });
    expect(monthRange("bad")).toBeNull();
  });

  it("puts back an original step 4 deleted, so its pair still reads done", () => {
    // Sunset 722097: a draft Expense, cloned, the clone approved, then the
    // original DELETED (not voided — a void pushes a draft to QuickBooks).
    const clone = doc({ id: "c1", externalId: "722097-B", name: "Bill", qboDocumentType: "bill", status: "pending", qboId: "48801" });
    const deleted = {
      docId: "o1",
      jobId: "j1",
      jobName: "Otis Perkins Addition",
      number: "448",
      externalId: "722097",
      issueDate: "2026-11-02",
      amount: 9.99,
    };
    expect(planClones([clone]).extraClones).toHaveLength(1);
    const plan = planClones(withDeletedOriginals([clone], [deleted]));
    expect(plan.extraClones).toHaveLength(0);
    expect(plan.pairs).toHaveLength(1);
    expect(plan.pairs[0].stage).toBe("done");
    expect(plan.pairs[0].original.id).toBe("o1");
  });

  it("adds no deleted original that a live one already covers, or with no live clone", () => {
    const original = doc({ id: "o2", externalId: "722310", status: "draft", qboId: "" });
    const clone = doc({ id: "c2", externalId: "722310-B", name: "Bill", qboDocumentType: "bill", status: "draft", qboId: "" });
    const stale = { docId: "oX", jobId: "j1", jobName: "Shop", number: "1", externalId: "722310", issueDate: "2026-11-02", amount: 9.99 };
    expect(withDeletedOriginals([original, clone], [stale])).toHaveLength(2);
    expect(withDeletedOriginals([original], [{ ...stale, externalId: "999999" }])).toHaveLength(1);
  });
});

describe("Bill Clones gaps (QBO_MONEY_AUDIT 2.10)", () => {
  const doc = (over: Partial<CloneDoc>): CloneDoc => ({
    id: "O",
    jobId: "J",
    jobName: "Bunkhouse",
    number: "1",
    externalId: "717908",
    issueDate: "2026-10-31",
    cost: 139.92,
    name: "Expense",
    status: "approved",
    qboDocumentType: "purchase",
    qboId: "purchase:46892",
    ...over,
  });
  const pair = (original: CloneDoc, clone: CloneDoc | null) => ({
    original,
    clone,
    stage: pairStage(original, clone),
    differences: clone ? compareClone(original, clone) : [],
  });
  const copy = doc({ id: "C", externalId: "717908-B", name: "Bill", qboDocumentType: "bill", status: "pending", qboId: "48001" });

  it("removes a matching original once the copy is in QuickBooks", () => {
    expect(removeOriginalRefusal(pair(doc({}), copy))).toBe("");
    expect(removeOriginalRefusal(pair(doc({ status: "draft", qboId: "" }), copy))).toBe("");
  });
  it("never removes a draft original already in QuickBooks — review instead", () => {
    expect(removeOriginalRefusal(pair(doc({ status: "draft", qboId: "purchase:1" }), copy))).toMatch(/bookkeeper/);
  });
  it("refuses when the copy does not match (a real invoice number ending in -B)", () => {
    expect(removeOriginalRefusal(pair(doc({ cost: 500 }), copy))).toMatch(/does not match .*amount/);
    expect(removeOriginalRefusal(pair(doc({ jobId: "OTHER" }), copy))).toMatch(/job/);
  });
  it("waits for the copy to reach QuickBooks", () => {
    expect(removeOriginalRefusal(pair(doc({}), { ...copy, qboId: "" }))).toMatch(/not in QuickBooks yet/);
    expect(removeOriginalRefusal(pair(doc({}), null))).toMatch(/no copy/);
  });

  it("lists every voided original QuickBooks still holds, with what to keep", () => {
    const rows = qboDeleteList([
      pair(doc({ status: "denied" }), copy),
      pair(doc({ id: "O2", status: "denied", qboId: "" }), { ...copy, id: "C2" }), // deleted draft: never in QuickBooks
      pair(doc({ id: "O3" }), { ...copy, id: "C3" }), // not voided yet
    ]);
    expect(rows).toEqual([
      { docId: "O", number: "717908", issueDate: "2026-10-31", amount: 139.92, jobName: "Bunkhouse", qboId: "purchase:46892", copyQboId: "48001" },
    ]);
    const text = qboDeleteText(rows);
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toContain("purchase:46892\t717908\t2026-10-31\t139.92\tBunkhouse\t48001");
  });
});
