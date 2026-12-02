import { describe, expect, it } from "vitest";

import {
  applySchemaSource,
  checkBash,
  checkCommitMessage,
  checkPath,
  decide,
  newWriteGates,
} from "../../scripts/guard-rules.mjs";

/**
 * The CLAUDE.md rules a script enforces (scripts/guard-rules.mjs): the Claude
 * Code guard, the commit message check, and ship's "Stop and ask" check.
 */

describe("file tools", () => {
  it("asks before an edit to a \"Stop and ask\" file, by relative or absolute path", () => {
    expect(checkPath("Edit", "src/auth.ts").decision).toBe("ask");
    expect(checkPath("Write", "/home/u/repo/src/lib/config.ts").decision).toBe("ask");
    expect(checkPath("MultiEdit", "/x/.claude/worktrees/a/src/lib/paveGateway.ts").decision).toBe("ask");
    expect(checkPath("Edit", "src/components/findingFix.ts").decision).toBe("ask");
    expect(checkPath("Edit", "src/middleware.ts").decision).toBe("ask");
  });

  it("asks before an edit to the checks themselves", () => {
    expect(checkPath("Edit", "/r/scripts/ship.sh").decision).toBe("ask");
    expect(checkPath("Edit", "/r/.claude/settings.json").decision).toBe("ask");
  });

  it("lets Claude read a protected file, and edit an ordinary one", () => {
    expect(checkPath("Read", "src/auth.ts").decision).toBeNull();
    expect(checkPath("Edit", "src/lib/configHelpers.ts").decision).toBeNull();
    expect(checkPath("Edit", "src/app/auth.ts.bak").decision).toBeNull();
  });

  it("asks before HANDOFF.md is read", () => {
    expect(checkPath("Read", "/r/HANDOFF.md").decision).toBe("ask");
    expect(decide({ tool_name: "Read", tool_input: { file_path: "HANDOFF.md" } }).decision).toBe("ask");
  });

  it("asks before Grep or Glob reaches HANDOFF.md, and lets an ordinary search through", () => {
    expect(decide({ tool_name: "Grep", tool_input: { pattern: "role", path: "/r/HANDOFF.md" } }).decision).toBe("ask");
    expect(decide({ tool_name: "Grep", tool_input: { pattern: "role", glob: "HANDOFF.md" } }).decision).toBe("ask");
    expect(decide({ tool_name: "Glob", tool_input: { pattern: "**/HANDOFF.md" } }).decision).toBe("ask");
    expect(decide({ tool_name: "Grep", tool_input: { pattern: "HANDOFF", path: "src" } }).decision).toBeNull();
  });

  it("asks before an edit to the lander", () => {
    expect(checkPath("Edit", "/r/scripts/land.sh").decision).toBe("ask");
    expect(checkPath("Write", "/r/.github/workflows/lander.yml").decision).toBe("ask");
  });

  it("runs the hook on every tool that can reach a guarded file", async () => {
    const { readFileSync } = await import("node:fs");
    const settings = JSON.parse(readFileSync(new URL("../../.claude/settings.json", import.meta.url), "utf8"));
    const matcher: string = settings.hooks.PreToolUse[0].matcher;
    for (const tool of ["Bash", "Edit", "Write", "MultiEdit", "NotebookEdit", "Read", "Grep", "Glob"]) {
      expect(matcher.split("|"), tool).toContain(tool);
    }
  });
});

describe("shell commands", () => {
  const d = (c: string) => checkBash(c).decision;

  it("refuses a sweeping git add", () => {
    for (const c of ["git add -A", "git add --all", "git add .", "git -C /r add -A", "git add -u", "cd x && git add . && git commit -m y"]) {
      expect(d(c), c).toBe("deny");
    }
  });

  it("allows staging files by name", () => {
    expect(d("git add src/a.ts src/b.tsx")).toBeNull();
    expect(d('git add "src/app/bill/[docId]/page.tsx"')).toBeNull();
  });

  it("refuses commit -a and any skipped check", () => {
    for (const c of ["git commit -a -m x", "git commit -am x", "git commit --all -m x", 'git commit -m "x" --no-verify', "git commit -nm x", "git push --no-verify origin x"]) {
      expect(d(c), c).toBe("deny");
    }
    expect(d("git -c core.hooksPath=/dev/null commit -m x")).toBe("deny");
  });

  it("allows an ordinary commit, even one whose message says \"add all\"", () => {
    expect(d('git commit -m "companion: add all vendors" --trailer "Change-log: x"')).toBeNull();
    expect(d("git commit --amend --no-edit")).toBeNull();
    expect(d("git config core.hooksPath .githooks")).toBeNull();
  });

  it("asks the owner before an approved ship or a database preview", () => {
    expect(d('npm run ship -- --approved "fix" "Fixed it." src/lib/config.ts')).toBe("ask");
    expect(d("npm run preview -- --schema-ok")).toBe("ask");
    expect(d('npm run ship -- "fix" "Fixed it." src/a.ts')).toBeNull();
  });

  it("asks before a shell command writes a protected file, not when it reads one", () => {
    expect(d("sed -i 's/a/b/' src/auth.ts")).toBe("ask");
    expect(d("echo x > src/lib/config.ts")).toBe("ask");
    expect(d("git checkout -- src/middleware.ts")).toBe("ask");
    expect(d("grep -n role src/auth.ts 2>/dev/null")).toBeNull();
    expect(d("sed -n 1,40p src/lib/paveGateway.ts")).toBeNull();
  });

  it("asks before HANDOFF.md is read from the shell", () => {
    expect(d("cat HANDOFF.md")).toBe("ask");
  });

  it("deny wins over ask", () => {
    expect(d("cat HANDOFF.md; git add -A")).toBe("deny");
  });
});

describe("commit messages", () => {
  it("passes a companion commit with a Change-log line", () => {
    expect(checkCommitMessage("companion: fix bills\n\nChange-log: Bills submit once.\nCo-Authored-By: C <n@a.com>\n")).toEqual([]);
  });

  it("names a missing prefix and a missing Change-log line", () => {
    expect(checkCommitMessage("fix bills\n")).toHaveLength(2);
    expect(checkCommitMessage("companion: fix bills\n")).toHaveLength(1);
  });

  it("passes merges and lander commits, and ignores git's comment lines", () => {
    expect(checkCommitMessage("Merge branch 'x'\n")).toEqual([]);
    expect(checkCommitMessage("lander: update change log\n")).toEqual([]);
    expect(checkCommitMessage("# Please enter\ncompanion: x\n\nChange-log: y\n")).toEqual([]);
  });
});

describe("new JobTread writes", () => {
  const diff = (...files: [string, string[]][]) =>
    files.map(([f, lines]) => `--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n${lines.join("\n")}`).join("\n");

  it("flags a new writesEnabled() call", () => {
    expect(newWriteGates(diff(["src/app/api/x/route.ts", ["+  if (!writesEnabled()) return;"]]))).toEqual(["src/app/api/x/route.ts"]);
  });

  it("does not flag a call that moved, a comment, a test or config.ts", () => {
    expect(newWriteGates(diff(["src/a.ts", ["-  if (!writesEnabled()) x;"]], ["src/b.ts", ["+  if (!writesEnabled()) x;"]]))).toEqual([]);
    expect(newWriteGates(diff(["src/a.ts", ["+  // checks writesEnabled() first", "+   * writesEnabled() gates it"]]))).toEqual([]);
    expect(newWriteGates(diff(["src/a.test.ts", ["+ writesEnabled()"]], ["src/lib/config.ts", ["+export function writesEnabled() {"]]))).toEqual([]);
  });
});

describe("database shape", () => {
  it("reads only the applySchema function", () => {
    const text = "const a = 1;\nasync function applySchema() {\n  await run(`CREATE TABLE x`);\n}\nconst b = 2;\n";
    expect(applySchemaSource(text)).toBe("async function applySchema() {\n  await run(`CREATE TABLE x`);\n}");
    expect(applySchemaSource("const a = 1;")).toBe("");
  });
});
