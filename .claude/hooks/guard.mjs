#!/usr/bin/env node
/**
 * PreToolUse — Claude Code runs this before each file edit, file read and
 * shell command. The rules live in scripts/guard-rules.mjs:
 *   - "ask": the owner approves or refuses the call (a "Stop and ask" file,
 *     the checks themselves, HANDOFF.md, `ship --approved`, `preview --schema-ok`);
 *   - "deny": the call is refused and Claude is told why (git add -A,
 *     git commit -a, --no-verify).
 * A crash here lets the call through. ship checks the branch again.
 */
import { decide } from "../../scripts/guard-rules.mjs";

let raw = "";
process.stdin.on("data", (d) => (raw += d)).on("end", () => {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const { decision, reason } = decide(input);
  if (!decision) process.exit(0);
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    }),
  );
});
