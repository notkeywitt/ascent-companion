#!/bin/sh
# land — merge the release queue onto main. Run by .github/workflows/lander.yml,
# one run at a time, on a full clone with main checked out.
#
# The queue is every ready/* branch. Express branches (ready/now-*) land first,
# in a batch of their own, and are pushed alone, so they deploy ahead of the
# rest. Then the rest land oldest first and push as one batch: one build here,
# one deploy on Vercel, however many tweaks it carries.
#
# Per batch: merge each branch, run typecheck, tests, build and lint ONCE, push.
# A branch that conflicts moves to stuck/<name> at once. When the batch fails a
# check, each branch is re-tried alone to find the one that broke it; that one
# moves to stuck/<name> and the rest still land. A stuck branch gets one empty
# commit on top whose message is the reason. Each push is atomic: main moves,
# and the landed ready/* branches are deleted, only if nobody pushed to them
# during the run.
#
# A stuck branch is cleared by the lander, not by the session (a cloud session
# may not delete branches, so `ship`'s own delete fails quietly there and stuck
# branches piled up: seven on 2026-12-17, five of them already live). When
# ready/<name> lands, stuck/<name> goes in the same push. After every run,
# `sweep` deletes any stuck/* whose merge into main would change nothing: all
# its work is already live, by whatever branch it came. A stuck branch that
# still conflicts or still adds something stays.
set -u

git fetch -q --prune origin '+refs/heads/ready/*:refs/remotes/origin/ready/*' '+refs/heads/stuck/*:refs/remotes/origin/stuck/*' '+refs/heads/main:refs/remotes/origin/main'
git checkout -q -B main origin/main

RUN_URL="${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"
refspecs=""
summary=""

say() {
  echo "$*"
  summary="$summary
- $*"
}

# Merge or commit as the person whose branch it is. Vercel can refuse to
# deploy a commit whose author is not on the team, and the bot is not.
as_author() {
  GIT_AUTHOR_NAME=$(git log -1 --format=%an "$1") GIT_AUTHOR_EMAIL=$(git log -1 --format=%ae "$1")
  GIT_COMMITTER_NAME=$GIT_AUTHOR_NAME GIT_COMMITTER_EMAIL=$GIT_AUTHOR_EMAIL
  export GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
}

failed=""
installed=$(git rev-parse HEAD) # the workflow ran `npm ci` on this commit
verify() {
  if ! git diff --quiet "$installed" HEAD -- package-lock.json; then
    npm ci --silent || { failed="npm ci"; return 1; }
    installed=$(git rev-parse HEAD)
  fi
  for step in typecheck test build lint; do
    if ! npm run -s "$step"; then
      failed=$step
      git reset -q --hard HEAD
      return 1
    fi
  done
  # A build can rewrite tracked config. The next merge needs a clean tree.
  git reset -q --hard HEAD
}

leases=""
retire() { # name sha — delete ready/<name>, but only if it still points at sha
  refspecs="$refspecs --force-with-lease=refs/heads/ready/$1:$2 :refs/heads/ready/$1"
  leases="$leases $1:$2"
}

# A refused push is no failure when a session pushed to a ready/ branch during
# this run. That push queued the next run, which lands the branch's newer
# commits. Exit quietly so GitHub does not mail a false failure.
newer_push_waiting() {
  git fetch -q --prune origin '+refs/heads/ready/*:refs/remotes/origin/ready/*' || return 1
  for l in $leases; do
    now=$(git rev-parse -q --verify "refs/remotes/origin/ready/${l%%:*}") || continue
    [ "$now" = "${l#*:}" ] || return 0
  done
  return 1
}

unstick() { # name — a landed branch's old stuck/<name> goes in the same push
  old=$(git rev-parse -q --verify "refs/remotes/origin/stuck/${1#now-}") || return 0
  refspecs="$refspecs --force-with-lease=refs/heads/stuck/${1#now-}:$old :refs/heads/stuck/${1#now-}"
}

stuck() { # name sha reason
  as_author "$2"
  note=$(git commit-tree "$2^{tree}" -p "$2" -m "lander: stuck — $3")
  refspecs="$refspecs +$note:refs/heads/stuck/${1#now-}"
  retire "$1" "$2"
  say "stuck/${1#now-} — $3"
}

merge_one() { # name — merge origin/ready/<name> onto HEAD, or move it to stuck
  sha=$(git rev-parse "origin/ready/$1")
  as_author "$sha"
  git merge -q --no-ff -m "companion: land $1" "$sha" && return 0
  files=$(git diff --name-only --diff-filter=U | tr '\n' ' ')
  git merge --abort
  stuck "$1" "$sha" "conflicts with main in: $files"
  return 1
}

land_batch() { # names…
  base=$(git rev-parse HEAD)
  merged=""
  for n in "$@"; do
    merge_one "$n" && merged="$merged $n"
  done
  [ -n "$merged" ] || return 0
  if verify; then
    for n in $merged; do retire "$n" "$(git rev-parse "origin/ready/$n")"; unstick "$n"; say "landed $n"; done
    return 0
  fi
  echo "land: the batch failed $failed — trying each branch alone"
  git reset -q --hard "$base"
  for n in $merged; do
    before=$(git rev-parse HEAD)
    merge_one "$n" || continue
    if verify; then
      retire "$n" "$(git rev-parse "origin/ready/$n")"
      unstick "$n"
      say "landed $n"
    else
      git reset -q --hard "$before"
      stuck "$n" "$(git rev-parse "origin/ready/$n")" "fails $failed on top of main — see $RUN_URL"
    fi
  done
}

# Record the landed commits in the Admin Change Log (src/data/changelog.json),
# as one more commit in this same push: one deploy, and a push to main never
# starts the lander. Best effort: a failure here never holds up the deploy.
changelog() {
  [ -f scripts/changelog/generate.mjs ] || return 0
  [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ] || return 0
  node scripts/changelog/generate.mjs || { git checkout -q -- src/data/changelog.json 2>/dev/null; return 0; }
  git diff --quiet -- src/data/changelog.json && return 0
  git commit -q -m "lander: update change log" -- src/data/changelog.json || git reset -q --hard HEAD
}

push() {
  [ -n "$refspecs" ] || return 0
  changelog
  # shellcheck disable=SC2086 # refspecs is a word list on purpose
  if ! git push --atomic origin HEAD:refs/heads/main $refspecs; then
    if newer_push_waiting; then
      echo "land: a newer push is queued; the next run lands it"
      [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '### Lander\n- a newer push is queued; the next run lands it\n' >>"$GITHUB_STEP_SUMMARY"
      exit 0
    fi
    echo "land: push failed" >&2
    exit 1
  fi
  refspecs=""
  leases=""
}

# Delete each stuck/* whose work is already all on main: merging it would leave
# main's files exactly as they are. Best effort: a failure here is only noted,
# and never fails the run. Pushes branch deletions only, which start no run.
sweep() {
  git fetch -q --prune origin '+refs/heads/stuck/*:refs/remotes/origin/stuck/*' '+refs/heads/main:refs/remotes/origin/main' || return 0
  main_tree=$(git rev-parse "origin/main^{tree}")
  dels=""
  for r in $(git for-each-ref --format='%(refname:strip=4)' refs/remotes/origin/stuck/); do
    sha=$(git rev-parse "refs/remotes/origin/stuck/$r")
    tree=$(git merge-tree --write-tree origin/main "$sha" 2>/dev/null | head -1) || continue
    [ "$tree" = "$main_tree" ] || continue
    dels="$dels --force-with-lease=refs/heads/stuck/$r:$sha :refs/heads/stuck/$r"
    say "cleared stuck/$r — its work is already live"
  done
  [ -n "$dels" ] || return 0
  # shellcheck disable=SC2086 # dels is a word list on purpose
  git push -q origin $dels || say "could not clear the stuck branches above; the next run tries again"
}

queue() { # names under ready/, oldest first
  git for-each-ref --sort=committerdate --format='%(refname:strip=4)' refs/remotes/origin/ready/
}

express=$(queue | grep '^now-')
rest=$(queue | grep -v '^now-')

# shellcheck disable=SC2086
if [ -n "$express" ]; then land_batch $express; push; fi
# shellcheck disable=SC2086
if [ -n "$rest" ]; then land_batch $rest; push; fi
sweep

[ -n "$summary" ] || summary="
- the queue was empty"
echo "$summary"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '### Lander\n%s\n' "$summary" >>"$GITHUB_STEP_SUMMARY"
exit 0
