#!/usr/bin/env node
/**
 * GUARD RULES — the CLAUDE.md rules that a script can check, in one place.
 *
 * Four callers read this file, so a rule is written once:
 *   - .claude/hooks/guard.mjs  Claude Code asks before every tool call (decide)
 *   - .githooks/commit-msg      git checks each commit message (commit-msg)
 *   - scripts/ship.sh           ship checks the whole branch (ship-check)
 *   - scripts/preview.sh        preview refuses a database change (schema-check)
 *
 * Tested in src/lib/guardRules.test.ts.
 *
 * A Claude Code "ask" puts the call in front of the owner, who approves or
 * refuses it. A "deny" refuses it and tells Claude why. ship is the backstop:
 * it checks what is committed, however it got there.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The "Stop and ask" files. A change ships only with the owner's ok. */
export const PROTECTED_FILES = [
  { path: "src/auth.ts", why: "who can sign in and what each role may do" },
  { path: "src/middleware.ts", why: "who can open which page" },
  { path: "src/lib/config.ts", why: "the switches that allow writes to JobTread" },
  { path: "src/lib/paveGateway.ts", why: "what counts as a JobTread write, so a write is never sent twice" },
  { path: "src/components/findingFix.ts", why: "the Fix buttons on the warnings inbox" },
];

/** The checks themselves. Changing one also needs the owner's ok. */
export const GUARD_FILES = [
  { path: ".claude/settings.json", why: "the Claude Code safety settings" },
  { path: ".claude/hooks/guard.mjs", why: "the Claude Code safety check" },
  { path: "scripts/guard-rules.mjs", why: "the safety rules" },
  { path: "scripts/ship.sh", why: "the ship checks" },
  { path: "scripts/preview.sh", why: "the preview database check" },
  { path: ".githooks/pre-push", why: "the refusal to push to production" },
  { path: ".githooks/commit-msg", why: "the commit message check" },
  { path: "scripts/land.sh", why: "the lander, which merges the queue and deploys production" },
  { path: ".github/workflows/lander.yml", why: "when and how the lander runs" },
];

const LOCKED = [...PROTECTED_FILES, ...GUARD_FILES];

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

const slash = (p) => String(p ?? "").replace(/\\/g, "/");

/** The locked file this path names, or undefined. Matches the end of an absolute path. */
export function lockedFile(path) {
  const p = slash(path).replace(/^\.\//, "");
  return LOCKED.find((f) => p === f.path || p.endsWith(`/${f.path}`));
}

const isHandoff = (path) => /(^|\/)HANDOFF\.md$/.test(slash(path));

const ask = (reason) => ({ decision: "ask", reason });
const deny = (reason) => ({ decision: "deny", reason });
const allow = { decision: null, reason: "" };

/** A file tool's call. */
export function checkPath(tool, path) {
  if (isHandoff(path)) return ask("HANDOFF.md is read only when the owner asks for it.");
  if (!EDIT_TOOLS.has(tool)) return allow;
  const f = lockedFile(path);
  if (f) return ask(`${f.path} controls ${f.why}. CLAUDE.md says to get the owner's ok before changing it.`);
  return allow;
}

/** Split a shell line into tokens, keeping quoted text together. Rough on purpose. */
export function tokenize(segment) {
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(segment))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** The command line split at && || ; | and newlines. Quoted separators are rare enough to ignore. */
const segments = (command) => String(command).split(/&&|\|\||[;\n|]/).map((s) => s.trim()).filter(Boolean);

/** A short flag cluster such as -am. Never a long flag (--all) or a lone dash. */
const shortCluster = (t) => /^-[A-Za-z]+$/.test(t);

/** `git ...` → { sub, args }, skipping git's own options (-C dir, -c key=value). */
function gitCall(tokens) {
  const i = tokens.findIndex((t) => t === "git" || t.endsWith("/git"));
  if (i < 0) return null;
  let j = i + 1;
  const globals = [];
  while (j < tokens.length && tokens[j].startsWith("-")) {
    globals.push(tokens[j]);
    if (tokens[j] === "-C" || tokens[j] === "-c") globals.push(tokens[++j] ?? "");
    j++;
  }
  return { sub: tokens[j] ?? "", args: tokens.slice(j + 1), globals };
}

const WRITE_COMMAND = /^(sed|perl)\b.*\s-[A-Za-z]*i|^(tee|mv|cp|rm|truncate|patch|dd)\b|^git\s+(checkout|restore|apply|am|stash)\b/;

/** A Bash call. Deny beats ask. */
export function checkBash(command) {
  let found = allow;
  const raise = (r) => {
    if (found.decision !== "deny") found = r;
  };

  for (const seg of segments(command)) {
    const tokens = tokenize(seg);
    const git = gitCall(tokens);

    if (git) {
      const all = [...git.globals, ...git.args];
      if (all.includes("--no-verify")) {
        raise(deny("Never skip the git checks (--no-verify). Fix what the check names instead."));
      }
      if (git.globals.some((t) => /core\.hooksPath/i.test(t)) || (git.sub === "config" && git.args.some((t) => /core\.hooksPath/i.test(t)) && !git.args.includes(".githooks"))) {
        raise(deny("The git checks live in .githooks. Do not point git anywhere else."));
      }
      if (git.sub === "add") {
        const bulk = git.args.find((t) => ["-A", "--all", ".", "./", ":/", "*", "-u", "--update"].includes(t) || (shortCluster(t) && /[Au]/.test(t)));
        if (bulk) raise(deny(`Stage each file by name. \`git add ${bulk}\` would pick up edits this change did not make.`));
      }
      if (git.sub === "commit") {
        if (git.args.includes("--all") || git.args.some((t) => shortCluster(t) && t.includes("a"))) {
          raise(deny("Do not commit with -a. Stage each file by name, then commit, or pass the files to `npm run ship`."));
        }
        if (git.args.some((t) => shortCluster(t) && t.includes("n"))) {
          raise(deny("`git commit -n` skips the commit message check. Fix the message instead."));
        }
      }
    }

    if (/\bship\b/.test(seg) && tokens.includes("--approved")) {
      raise(ask("This ships a change to a \"Stop and ask\" file or a new JobTread write. Approve only if the owner said yes to this change."));
    }
    if (/\bpreview\b/.test(seg) && tokens.includes("--schema-ok")) {
      raise(ask("This previews a change to the companion database. The preview uses the PRODUCTION database. Approve only if the owner asked for it."));
    }
    if (tokens.some(isHandoff)) raise(ask("HANDOFF.md is read only when the owner asks for it."));

    const touched = tokens.map((t) => t.replace(/^>+/, "")).map(lockedFile).find(Boolean);
    if (touched && (WRITE_COMMAND.test(seg) || new RegExp(`>\\s*\\S*${touched.path.replace(/[.]/g, "\\.")}`).test(seg))) {
      raise(ask(`${touched.path} controls ${touched.why}. CLAUDE.md says to get the owner's ok before changing it.`));
    }
  }
  return found;
}

/** The Claude Code hook input → a decision. */
export function decide(input) {
  const tool = input?.tool_name ?? "";
  const ti = input?.tool_input ?? {};
  if (tool === "Bash") return checkBash(ti.command ?? "");
  // Grep and Glob name their target as a path or a file pattern.
  if (isHandoff(ti.glob ?? "") || isHandoff(ti.pattern && tool === "Glob" ? ti.pattern : "")) return checkPath(tool, "HANDOFF.md");
  return checkPath(tool, ti.file_path ?? ti.notebook_path ?? ti.path ?? "");
}

// ── Commit messages ───────────────────────────────────────────────────────────

/** What is wrong with one commit message. Empty when it is fine. */
export function checkCommitMessage(text) {
  const lines = String(text).split("\n").filter((l) => !l.startsWith("#"));
  const subject = (lines.find((l) => l.trim()) ?? "").trim();
  if (/^(lander:|Merge |fixup! |squash! |amend! )/.test(subject)) return [];
  const problems = [];
  if (!/^companion: \S/.test(subject)) {
    problems.push(`Start the first line with "companion: " (it reads: "${subject}").`);
  }
  if (!lines.some((l) => /^Change-log:[ \t]*\S/.test(l))) {
    problems.push('Add a "Change-log:" line: one plain sentence the office will read in Admin\'s Change Log.');
  }
  return problems;
}

// ── JobTread write gates ──────────────────────────────────────────────────────

const WRITE_GATE = /\bwritesEnabled\s*\(/;

/** Code on a diff line with comments dropped. */
function codeOf(line) {
  const t = line.trim();
  if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return "";
  return line.replace(/\/\/.*$/, "");
}

/**
 * New `writesEnabled()` calls in a `git diff -U0` text. Every JobTread write
 * passes that gate, so a new call is a new write path. A call moved from one
 * file to another is not new: only a net gain counts.
 */
export function newWriteGates(diff) {
  let file = "";
  let skip = false;
  let removed = 0;
  const added = new Map();
  for (const line of String(diff).split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.replace(/^\+\+\+ (b\/)?/, "");
      skip = /\.test\.tsx?$/.test(file) || file === "src/lib/config.ts" || file === "/dev/null";
      continue;
    }
    if (line.startsWith("--- ") || skip) continue;
    if (line.startsWith("+") && WRITE_GATE.test(codeOf(line.slice(1)))) added.set(file, (added.get(file) ?? 0) + 1);
    if (line.startsWith("-") && WRITE_GATE.test(codeOf(line.slice(1)))) removed++;
  }
  const total = [...added.values()].reduce((a, b) => a + b, 0);
  return total > removed ? [...added.keys()] : [];
}

// ── Database shape ────────────────────────────────────────────────────────────

/** The applySchema function's text: the code that changes the live database's shape. */
export function applySchemaSource(text) {
  const lines = String(text).split("\n");
  const start = lines.findIndex((l) => l.startsWith("async function applySchema("));
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && l.startsWith("}"));
  return lines.slice(start, end + 1).join("\n");
}

// ── Command line (ship, preview, commit-msg) ──────────────────────────────────

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function shipCheck(base, approved) {
  const changed = git("diff", "--name-only", base, "HEAD").split("\n").filter(Boolean);
  const locked = changed.map(lockedFile).filter(Boolean);
  const gates = newWriteGates(git("diff", "-U0", base, "HEAD", "--", "src"));

  const bad = [];
  for (const rec of git("log", "--no-merges", "--format=%h%x1f%B%x1e", `${base}..HEAD`).split("\x1e")) {
    const [sha, body] = rec.trim().split("\x1f");
    if (!sha) continue;
    const problems = checkCommitMessage(body ?? "");
    if (problems.length) bad.push(`  ${sha}: ${problems.join(" ")}`);
  }

  let ok = true;
  if (bad.length) {
    ok = false;
    console.error("ship: these commits need a fixed message (git commit --amend, or reword them):");
    console.error(bad.join("\n"));
  }
  if ((locked.length || gates.length) && !approved) {
    ok = false;
    console.error("ship: this change needs the owner's ok first (\"Stop and ask\" in CLAUDE.md):");
    for (const f of locked) console.error(`  ${f.path} — ${f.why}`);
    for (const f of gates) console.error(`  ${f} — adds a new JobTread write (a new writesEnabled() check)`);
    console.error("Once the owner says yes, ship again with --approved.");
  } else if (locked.length || gates.length) {
    console.log("ship: owner-approved change to a \"Stop and ask\" file or a JobTread write.");
  }
  return ok;
}

function schemaCheck(base) {
  const file = "src/db/index.ts";
  const show = (ref) => {
    try {
      return git("show", `${ref}:${file}`);
    } catch {
      return "";
    }
  };
  if (applySchemaSource(show(base)) === applySchemaSource(show("HEAD"))) return true;
  console.error("preview: this branch changes the companion database's shape (applySchema).");
  console.error("The preview uses the PRODUCTION database, so it would change the live one.");
  console.error("Preview it only when the owner asks: npm run preview -- --schema-ok");
  return false;
}

function main(argv) {
  const [mode, arg, ...rest] = argv;
  if (mode === "commit-msg") {
    const problems = checkCommitMessage(readFileSync(arg, "utf8"));
    if (!problems.length) return 0;
    console.error("commit-msg: the commit was not made.");
    for (const p of problems) console.error(`  ${p}`);
    console.error('Or let ship write it: npm run ship -- "<message>" "<plain sentence>" <file> <file>…');
    return 1;
  }
  if (mode === "ship-check") return shipCheck(arg, rest.includes("--approved")) ? 0 : 1;
  if (mode === "schema-check") return schemaCheck(arg) ? 0 : 1;
  console.error("usage: guard-rules.mjs commit-msg <file> | ship-check <base> [--approved] | schema-check <base>");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
