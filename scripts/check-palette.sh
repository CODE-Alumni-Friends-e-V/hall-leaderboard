#!/usr/bin/env sh
# Fails when a colour leaks out of lib/theme.ts (see the rules at the top of
# that file). Run by `npm run check:palette` and by CI after lint.
set -eu

fail=0

echo "· colour hex literals outside the allowed files"
hits=$(grep -rniE "#[0-9a-f]{6}\b" app components lib tailwind.config.ts \
  --include='*.ts' --include='*.tsx' --include='*.svg' -l 2>/dev/null \
  | grep -vE '^(lib/theme\.ts|components/QrJoinBadge\.tsx)$' || true)
if [ -n "$hits" ]; then echo "$hits"; fail=1; fi

echo "· theme-unaware alphas and dead classes"
hits=$(grep -rnE "bg-white/|ring-white/|stroke=\"#FFFFFF\"|float-slow|dotlead|silverware|bronzeware|METRIC_COLOR|indexBand|text-\[#" app components tailwind.config.ts app/globals.css 2>/dev/null \
  | grep -v "components/QrJoinBadge.tsx" || true)
if [ -n "$hits" ]; then echo "$hits"; fail=1; fi

echo "· brand colours used as text (must be text-accent / text-up / text-down)"
hits=$(grep -rnE "text-(brass|forest|brick|code-(lime|mint|rose)|band-(high|mid|low))\b" app components 2>/dev/null || true)
if [ -n "$hits" ]; then echo "$hits"; fail=1; fi

echo "· theme storage key defined once"
n=$(grep -rn "\"fl-theme\"" app components lib | wc -l | tr -d ' ')
if [ "$n" != "1" ]; then echo "expected 1 definition of fl-theme, found $n"; fail=1; fi

if [ "$fail" = "1" ]; then echo "palette check FAILED"; exit 1; fi
echo "palette check ok"
