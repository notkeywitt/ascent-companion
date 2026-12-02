import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Two CLAUDE.md JobTread rules, checked by reading the source:
 *   - the browser never talks to JobTread: the grant key and the Pave address
 *     stay on the server;
 *   - no route deletes a bill or a payment in JobTread. The one bill delete
 *     lives in appscript `_jtDeleteDocument` (see src/lib/deleteBill.ts).
 */

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

const files = sourceFiles(join(ROOT, "src")).map((p) => ({
  file: relative(ROOT, p).split(sep).join("/"),
  text: readFileSync(p, "utf8"),
}));

/** A "use client" file: it ships to the browser. */
const isClient = (text: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(text);

/** Server-only modules. A browser file may import their types, never their code. */
const SERVER_ONLY = /^import\s+(?!type\b)[^;]*?from\s+["']@\/(?:lib\/jobtread(?:\/[^"']*)?|lib\/paveGateway|lib\/config|db(?:\/[^"']*)?)["']/m;

describe("the browser never talks to JobTread", () => {
  const client = files.filter((f) => isClient(f.text));

  it("finds the browser files", () => {
    expect(client.length).toBeGreaterThan(20);
  });

  it("keeps the grant key and the Pave address out of browser files", () => {
    const bad = client.filter((f) => /JT_GRANT_KEY|grantKey|api\.jobtread\.com/.test(f.text)).map((f) => f.file);
    expect(bad, "A browser file names the JobTread key or address. Call an API route instead.").toEqual([]);
  });

  it("imports only types from the JobTread client, the write gates and the database", () => {
    const bad = client.filter((f) => SERVER_ONLY.test(f.text)).map((f) => f.file);
    expect(bad, "A browser file imports server code. Use `import type`, or fetch an API route.").toEqual([]);
  });

  it("names the Pave address in one server file only", () => {
    const where = files.filter((f) => f.text.includes("api.jobtread.com")).map((f) => f.file);
    expect(where).toEqual(["src/lib/jobtread/core.ts"]);
  });
});

describe("no route deletes a bill or a payment in JobTread", () => {
  // A Pave mutation is named as a key (`deleteDocument: {`) or a string ("deletePayment").
  const DELETE = /\bdeleteDocument\s*:|["'`]deleteDocument["'`]|\bdeletePayment\b|\bdeleteDocumentPayment\b/;
  // paveGateway.ts names them to classify writes and refuse deleteDocument.
  const scanned = files.filter((f) => (f.file.startsWith("src/app/") || f.file.startsWith("src/lib/")) && f.file !== "src/lib/paveGateway.ts");

  // Comments may name them (deleteBill.ts explains the rule); code may not.
  const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("never names deleteDocument, deletePayment or deleteDocumentPayment", () => {
    const bad = scanned.filter((f) => DELETE.test(code(f.text))).map((f) => f.file);
    expect(bad, "The one bill delete is appscript _jtDeleteDocument, through src/lib/deleteBill.ts.").toEqual([]);
  });
});
