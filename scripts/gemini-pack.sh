#!/bin/sh
# gemini-pack — refresh the Repomix copy of the code that Gemini audits.
#
#   npm run pack                          companion packs + appscript packs
#   sh scripts/gemini-pack.sh companion   companion packs only
#   sh scripts/gemini-pack.sh appscript [dir]   appscript packs only
#                                          (dir = the appscript checkout; default: cwd)
#
# Runs from scripts/ship.sh here, and from scripts/ship.sh in ascent-appscript.
# Writes plain-text packs to ~/Desktop/gemini-code (override: GEMINI_PACK_DIR).
# It packs the checkout it runs in, so a worktree packs its own change.
#
# Size rule: every pack stays at or under 1.8 MB (1,800,000 bytes) so one Gemini
# chat has room for the audit prompt and follow-ups. Over 1.8 MB prints a note.
# Over 2.0 MB prints a WARNING: Gemini truncates it. Split the slice below.
#
# Never fails a ship: any problem prints a line and exits 0.
# Skips on a machine with no Desktop (cloud session, CI).

mode="${1:-all}"
out="${GEMINI_PACK_DIR:-$HOME/Desktop/gemini-code}"
[ -d "$(dirname "$out")" ] || exit 0
mkdir -p "$out" || exit 0

if [ "$mode" = "appscript" ]; then
  app="${2:-$(git rev-parse --show-toplevel 2>/dev/null)}"
  comp=""
else
  comp="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
  # the main folder's sibling, also when this checkout is a worktree
  app="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/../ascent-appscript"
fi

V="repomix@1.19.0"
LIMIT=1800000   # target ceiling, bytes
HARD=2000000    # truncation warning, bytes
fail=0
stamp="$out/.stamp.$$"
touch "$stamp"

# Never in any pack: tests (own pack), secrets, build output, generated noise.
SKIP='**/*.test.*,**/*.spec.*,src/lib/lopezMap.ts,src/lib/pageMap.generated.json'
SKIP="$SKIP"',**/.env*,**/*.pem,**/*.key,**/credentials*,**/.clasprc.json,.clasp.json'
SKIP="$SKIP"',node_modules/**,**/node_modules/**,.next/**,.next-prepush/**,out/**,dist/**,.vercel/**,data/**,.claude/**,**/*.tsbuildinfo,**/package-lock.json'

pack() { # name  repo-dir  include-globs  extra-ignore-globs
  ( cd "$2" && npx -y "$V" --quiet --style plain --no-git-sort-by-changes \
      --top-files-len 0 --include "$3" -i "$SKIP${4:+,$4}" -o "$out/$1.txt" ) \
    >/dev/null 2>&1 || { echo "gemini-pack: $1 failed" >&2; fail=1; }
}

if [ -n "$comp" ]; then
  # 1a, 1a2: top-level src/lib files split by first letter (a-l, m-z), plus auth.
  # 1b: db and the lib subfolders.
  LIBSUB='src/lib/art/**,src/lib/jobtread/**,src/lib/invoiceReview/**,src/lib/digest/**,src/lib/onboarding/**,src/lib/home/**'
  pack companion-1a-core "$comp" 'src/middleware.ts,src/auth.ts,src/lib/{a,b,c,d,e,f,g,h,i,j,k,l,A,B,C,D,E,F,G,H,I,J,K,L}*.{ts,tsx,json,mjs}' "$LIBSUB"
  pack companion-1a2-core-m-z "$comp" 'src/lib/{m,n,o,p,q,r,s,t,u,v,w,x,y,z,M,N,O,P,Q,R,S,T,U,V,W,X,Y,Z}*.{ts,tsx,json,mjs}' "$LIBSUB"
  pack companion-1b-lib-modules "$comp" 'src/db/**,src/lib/jobtread/**,src/lib/invoiceReview/**,src/lib/digest/**,src/lib/onboarding/**,src/lib/home/**'
  pack companion-2-api "$comp" 'src/app/api/**'
  # 3a: money pages (billing, invoicing, payments, labor cost). 3b: the rest. 3c: biggest folders.
  MONEY='trackingsheet|bill|bills|bill-clone|bill-search|add-bill|payments|invoicing-summary|invoice-review|labor|labor-import|labor-rates|expenditure-history|amazon-import|budget-import|deposit-tracker|accounts-payable|ar-aging|unbilled|taxable-lines|historical-cost|payroll'
  moneyinc=""; moneyign=""
  for d in $(echo "$MONEY" | tr '|' ' '); do
    moneyinc="$moneyinc${moneyinc:+,}src/app/$d/**"
    moneyign="$moneyign${moneyign:+,}src/app/$d/**"
  done
  # 3c: the biggest page folders (employee-time, admin, leads, tool-schedule), kept apart so 3a and 3b fit.
  BIG='employee-time|admin|leads|tool-schedule'
  biginc=""; for d in $(echo "$BIG" | tr '|' ' '); do biginc="$biginc${biginc:+,}src/app/$d/**"; done
  pack companion-3a-pages-money "$comp" "$moneyinc" 'src/app/api/**,src/app/art/**'
  pack companion-3b-pages-rest "$comp" 'src/app/**' "src/app/api/**,src/app/art/**,$moneyign,$biginc"
  pack companion-3c-pages-big "$comp" "$biginc" 'src/app/api/**,src/app/art/**'
  pack companion-4-components "$comp" 'src/components/**'
  pack companion-5-config-docs "$comp" '*.md,package.json,tsconfig.json,next.config.mjs,tailwind.config.ts,vercel.json,vitest.config.mts,scripts/**,docs/**,types/**,extension/**,desktop-widget/**' \
    'HANDOFF.md,JT_API_REFERENCE.md,docs/course/**,docs/mockups/**,**/*.html,**/*.svg,**/*.png,**/*.jpg,**/*.pdf,**/fixtures/**'
  # Tests live in their own pack: audit coverage on demand, keep 1-5 lean.
  ( cd "$comp" && npx -y "$V" --quiet --style plain --no-git-sort-by-changes --top-files-len 0 \
      --include '**/*.test.*,**/*.spec.*' \
      -i 'node_modules/**,**/node_modules/**,.next/**,.next-prepush/**,.claude/**,**/.env*,data/**' \
      -o "$out/companion-6-tests.txt" ) >/dev/null 2>&1 \
    || { echo "gemini-pack: companion-6-tests failed" >&2; fail=1; }
fi

if [ "$mode" != "companion" ] && [ -d "$app" ]; then
  # Session logs, ledgers and static reference docs stay out.
  ASKIP='HANDOFF.md,SESSIONS.md,JT_API_REFERENCE.md,FUNCTION_REFERENCE.md,MIGRATION_PLAN.md,.claude/**,**/*.html'
  # 2: reports, imports, diagnostics. 1: everything else.
  APP2='Diagnostics.js MonthlyInvoicingSummary.js SunsetPayments.js 00_LswddStatement.js HistoricalCostImport.js BudgetImport.js ExpenditureHistory.js ClientInvoiceReview.js LaborReport.js BillingVectors.js BackupFix.js'
  app2ign=""; for f in $APP2; do app2ign="$app2ign,$f"; done
  app2inc=$(echo $APP2 | tr ' ' ',')
  AINC='**/*.js,**/*.gs,**/*.json,**/*.md,**/*.mjs,**/*.sh,.github/**'
  pack appscript-1-core "$app" "$AINC" "$ASKIP$app2ign"
  pack appscript-2-reports "$app" "$app2inc" ""
elif [ "$mode" = "appscript" ]; then
  echo "gemini-pack: WARNING no appscript checkout at $app — appscript packs not refreshed" >&2
fi

# Remove packs a renamed slice left behind (not rewritten this run).
if [ "$fail" = 0 ]; then
  # Only this run's own family: an appscript run must not touch companion packs.
  [ "$mode" != "appscript" ] && find "$out" -maxdepth 1 -name 'companion-*.txt' ! -newer "$stamp" -delete 2>/dev/null
  [ "$mode" != "companion" ] && [ -d "$app" ] && find "$out" -maxdepth 1 -name 'appscript-*.txt' ! -newer "$stamp" -delete 2>/dev/null
fi
rm -f "$stamp"

# ── size check + safety check ───────────────────────────────────────────────
echo "gemini-pack: $out"
printf '  %-32s %8s %7s\n' pack MB files
warn=0; leak=0
for f in "$out"/companion-*.txt "$out"/appscript-*.txt; do
  [ -f "$f" ] || continue
  bytes=$(wc -c < "$f" | tr -d ' ')
  files=$(grep -c '^File: ' "$f")
  note=""
  [ "$bytes" -gt "$LIMIT" ] && note="  over 1.8 MB target"
  if [ "$bytes" -gt "$HARD" ]; then note="  WARNING over 2.0 MB: Gemini will truncate"; warn=1; fi
  printf '  %-32s %8s %7s%s\n' "$(basename "$f")" "$(awk -v b="$bytes" 'BEGIN{printf "%.2f", b/1000000}')" "$files" "$note"
  # Secrets and build output must never appear as a packed file.
  bad=$(grep -E '^File: (.*/)?(\.env[^/]*|\.clasprc\.json|\.clasp\.json|[^/]*\.pem|[^/]*\.key|credentials[^/]*|node_modules/.*|\.next/.*|\.next-prepush/.*|\.vercel/.*)$' "$f" | head -3)
  if [ -n "$bad" ]; then echo "  LEAK in $(basename "$f"): $bad" >&2; leak=1; fi
done
[ "$warn" = 1 ] && echo "gemini-pack: WARNING a pack is over 2.0 MB — split it in scripts/gemini-pack.sh" >&2
[ "$leak" = 1 ] && echo "gemini-pack: WARNING a pack holds a secret or build file — fix the ignore list NOW" >&2
[ "$fail" = 0 ] || echo "gemini-pack: some packs failed (ship continues)" >&2
exit 0
