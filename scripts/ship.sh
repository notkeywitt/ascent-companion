#!/bin/sh
# ship — commit this change and put the branch in the release queue.
#
#   npm run ship -- "<message>" "<plain sentence>" <file> <file>…
#       stage each file by name, then commit as
#         companion: <message>
#         Change-log: <plain sentence>
#         Co-Authored-By: <--by, default Claude> <noreply@anthropic.com>
#       then queue. "companion: " is added when the message lacks it.
#   npm run ship                        queue what is already committed
#   npm run ship -- "<message>" "<plain sentence>"    commit what is staged, then queue
#
# Options, before the message:
#   --now           express lane: the lander deploys it alone, first
#   --by "<name>"   the model for the Co-Authored-By line, e.g. "Claude Opus 5.5"
#   --approved      the owner said yes to a "Stop and ask" change (Claude Code
#                   asks the owner before it runs a ship with this)
#
# Checks, in order: binary-looking text files, the commit messages, the
# "Stop and ask" files and new JobTread writes (scripts/guard-rules.mjs),
# typecheck, tests, and the full build when the branch adds a page or route.
# Then it pushes HEAD to ready/<name>. The lander (scripts/land.sh) merges the
# queue onto main, builds once and deploys. It never rebases and never pushes
# main, so two sessions never collide here; they meet only in the lander, which
# handles a conflict by moving that one branch to stuck/<name>.
set -u

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ship: not inside a git repository" >&2
  exit 1
}

prefix=""
approved=""
by="Claude"
while [ $# -gt 0 ]; do
  case "$1" in
    --now) prefix="now-"; shift ;;
    --approved) approved="--approved"; shift ;;
    --by) by="${2:-Claude}"; shift 2 ;;
    --) shift; break ;;
    -*) echo "ship: unknown option $1" >&2; exit 1 ;;
    *) break ;;
  esac
done
msg="${1:-}"
plain="${2:-}"
if [ $# -ge 2 ]; then shift 2; else shift $#; fi

branch=$(git rev-parse --abbrev-ref HEAD)
if [ "$branch" = "HEAD" ]; then
  echo "ship: detached HEAD — check out a branch first" >&2
  exit 1
fi
name=$(echo "$branch" | sed -e 's#^worktree-##' -e 's#^claude/##' -e 's#^ready/##' -e 's#^stuck/##' -e 's#^now-##' -e 's#/#-#g')

if [ "$(git config core.hooksPath 2>/dev/null)" != ".githooks" ]; then
  git config core.hooksPath .githooks
fi

# Stage the named files. Never a folder or a sweep: each file this change touched, by name.
if [ $# -gt 0 ]; then
  [ -n "$msg" ] || { echo "ship: name the message and the plain sentence before the files" >&2; exit 1; }
  for f in "$@"; do
    case "$f" in
      -*|.|./|:/|'*') echo "ship: \"$f\" is not a file name — name each file this change touched" >&2; exit 1 ;;
    esac
    if [ -d "$f" ]; then
      echo "ship: \"$f\" is a folder — name each file this change touched" >&2
      exit 1
    fi
    git add -- "$f" || { echo "ship: could not stage $f" >&2; exit 1; }
  done
fi

# A stray control or NUL byte makes git treat a source file as binary, and it
# still compiles. numstat shows a binary file as "-<TAB>-".
binary=$(git diff --cached --numstat | awk -F'\t' '$1=="-" && $3 ~ /\.(ts|tsx|js|mjs|cjs|json|md|css|sh|sql|ya?ml)$/ {print $3}')
if [ -n "$binary" ]; then
  echo "ship: git reads these staged text files as binary — remove the stray control or NUL byte:" >&2
  echo "$binary" >&2
  exit 1
fi

if [ -n "$msg" ] && ! git diff --cached --quiet; then
  [ -n "$plain" ] || {
    echo "ship: add the plain sentence for Admin's Change Log after the message" >&2
    exit 1
  }
  case "$msg" in
    companion:*) subject="$msg" ;;
    *) subject="companion: $msg" ;;
  esac
  case "$by" in
    *"<"*) coauthor="$by" ;;
    *) coauthor="$by <noreply@anthropic.com>" ;;
  esac
  if [ -n "$approved" ]; then
    git commit -q -m "$subject" --trailer "Change-log: $plain" --trailer "Owner-approved: yes" --trailer "Co-Authored-By: $coauthor"
  else
    git commit -q -m "$subject" --trailer "Change-log: $plain" --trailer "Co-Authored-By: $coauthor"
  fi || { echo "ship: commit failed" >&2; exit 1; }
fi

# Ship only what is committed. Anything left over would be missing from the
# queue while the session believes it shipped.
if [ -n "$(git status --porcelain)" ]; then
  echo "ship: uncommitted changes — name the files after the message, or commit them first:" >&2
  git status --short >&2
  exit 1
fi

git fetch -q origin main 2>/dev/null
if [ "$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 1)" = "0" ]; then
  echo "ship: nothing to ship — main already has every commit on $branch"
  exit 0
fi

# A skill on the office Mac commits on local main (/weekly-summary). Queue it
# under its own name; local main fast-forwards once the lander has merged it.
# A local main that missed what landed since would carry stale work into the
# queue unseen (stuck/main-42ea7dfe, 2026-11-29: 295 commits behind), so it
# must take origin/main in first.
if [ "$name" = "main" ] && ! git merge-base --is-ancestor origin/main HEAD 2>/dev/null; then
  behind=$(git rev-list --count HEAD..origin/main 2>/dev/null || echo "?")
  echo "ship: local main is $behind commits behind origin/main — not queued." >&2
  echo "      Run: git pull --no-rebase origin main   then ship again." >&2
  exit 1
fi
[ "$name" = "main" ] && name="main-$(git rev-parse --short HEAD)"

# The commit messages, the "Stop and ask" files and new JobTread writes.
base=$(git merge-base origin/main HEAD)
node scripts/guard-rules.mjs ship-check "$base" $approved || { echo "ship: not queued" >&2; exit 1; }

npm run -s typecheck || { echo "ship: typecheck FAILED — not queued" >&2; exit 1; }
npm test --silent || { echo "ship: tests FAILED — not queued" >&2; exit 1; }

# A new page or route can break the build where typecheck and tests pass.
added=$(git diff --name-only --diff-filter=A "$base" HEAD -- src/app | grep -E '/(page\.tsx|route\.ts)$')
if [ -n "$added" ]; then
  echo "ship: a new page or route — running the full build"
  npm run -s build || { echo "ship: build FAILED — not queued" >&2; exit 1; }
fi

# Refresh the Repomix copy Gemini audits. Never blocks a ship.
sh scripts/gemini-pack.sh || true

n=0
until git push -q origin "HEAD:refs/heads/ready/$prefix$name"; do
  n=$((n + 1))
  [ "$n" -ge 4 ] && { echo "ship: push failed — see the output above" >&2; exit 1; }
  sleep $((1 << n))
done
# A re-shipped stuck branch is no longer stuck. Fails quietly when there is none.
git push -q origin ":refs/heads/stuck/$name" 2>/dev/null
echo "ship: queued ready/$prefix$name — the lander merges and deploys it."
