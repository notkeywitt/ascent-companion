#!/bin/sh
# preview — show this branch on the phone-review address.
#
#   npm run preview
#   npm run preview -- --schema-ok    only when the owner asked to preview a database change
#
# Replaces the `preview` branch with HEAD. Vercel builds it at the address
# below. One branch at a time: the next `npm run preview` replaces this one.
#
# JobTread writes are off there: Vercel holds COMPANION_WRITES_ENABLED=false
# for the branch `preview`. It still reads live JobTread and it uses the
# PRODUCTION companion database, so a branch that changes applySchema changes
# the live database the moment the preview starts. So preview refuses one
# without --schema-ok, and Claude Code asks the owner before it passes that.
set -u
url="https://ascent-companion-git-preview-keywitt.vercel.app"

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "preview: not inside a git repository" >&2
  exit 1
}
if [ -n "$(git status --porcelain)" ]; then
  echo "preview: uncommitted changes — commit them first, staged by name:" >&2
  git status --short >&2
  exit 1
fi
# Refuse a database-shape change unless the owner asked (--schema-ok).
git fetch -q origin main 2>/dev/null
base=$(git merge-base origin/main HEAD 2>/dev/null || echo origin/main)
if [ "${1:-}" != "--schema-ok" ] && ! node scripts/guard-rules.mjs schema-check "$base"; then
  exit 1
fi
git push -q --force origin HEAD:refs/heads/preview 2>/dev/null || {
  echo "preview: push failed" >&2
  exit 1
}
echo "preview: building — open $url in about 3 minutes."
