// Probe: does writing `nonRecoverableTaxName: null` turn JobTread's "Record Tax"
// toggle off? Sales tax is an 88 80 00 cost item now (src/lib/salesTax.ts), so the
// document tax row must not exist, and `setBillTax` clears the name with the field.
// This is the one live check of that write.
//
// Reads the bill, writes the pair, reads it back, then restores the name it found.
//
// DRY RUN BY DEFAULT (QBO_MONEY_AUDIT 2.15, 2026-12-02): it reads and prints,
// and writes nothing unless `--write` is passed. It always refuses a bill that
// is in QuickBooks (qboId set) or past draft — the same rule as the app's
// QuickBooks lock — so it can never change a bill the books already hold.
//
// Run: node scripts/probe-record-tax.mjs [docId]            (dry run)
//      node scripts/probe-record-tax.mjs [docId] --write    (writes)
//      node scripts/probe-record-tax.mjs [docId] --restore  (writes the name back)
import fs from "node:fs";

const env = Object.fromEntries(
  fs
    .readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);
const grantKey = env.JT_GRANT_KEY;
const DOC_ID = process.argv[2] || "22PdwYuQV3VB";
const RESTORE = process.argv.includes("--restore");
const WRITE = process.argv.includes("--write") || RESTORE;

async function pave(query) {
  const res = await fetch("https://api.jobtread.com/pave", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: { $: { grantKey }, ...query } }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok || json?.errors) {
    throw new Error(
      `HTTP ${res.status}: ${json?.errors?.map((e) => e.message).join("; ") ?? text.slice(0, 200)}`,
    );
  }
  return json;
}

const sel = {
  id: {},
  number: {},
  status: {},
  cost: {},
  qboId: {},
  nonRecoverableTax: {},
  nonRecoverableTaxName: {},
};
const read = async () => (await pave({ document: { $: { id: DOC_ID }, ...sel } })).document;

const before = await read();
console.log("BEFORE ", before);

// The QuickBooks lock, same rule as src/lib/qboLock.ts, plus drafts only.
if (!before?.id) {
  console.log(`\nREFUSED: document ${DOC_ID} could not be read. Nothing was written.`);
  process.exit(1);
}
if (before.qboId) {
  console.log(`\nREFUSED: ${DOC_ID} is in QuickBooks (${before.qboId}). Nothing was written. Use a draft test bill.`);
  process.exit(1);
}
if (before.status !== "draft") {
  console.log(`\nREFUSED: ${DOC_ID} is "${before.status}", not a draft. Nothing was written. Use a draft test bill.`);
  process.exit(1);
}
if (!WRITE) {
  console.log("\nDRY RUN: nothing was written. Pass --write to run the probe on this draft.");
  process.exit(0);
}

if (RESTORE) {
  await pave({
    updateDocument: {
      $: { id: DOC_ID, nonRecoverableTaxName: "Tax" },
      document: { $: { id: DOC_ID }, id: {} },
    },
  });
  console.log("RESTORED", await read());
  process.exit(0);
}

await pave({
  updateDocument: {
    $: { id: DOC_ID, nonRecoverableTax: 0, nonRecoverableTaxName: null },
    document: { $: { id: DOC_ID }, id: {} },
  },
});
const after = await read();
console.log("AFTER  ", after);
console.log(
  after.nonRecoverableTaxName === null
    ? `\nOK: name is null. cost ${before.cost} -> ${after.cost}. Check the toggle in JobTread.`
    : `\nNOT CLEARED: name is ${JSON.stringify(after.nonRecoverableTaxName)}.`,
);
