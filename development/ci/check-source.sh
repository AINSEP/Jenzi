#!/usr/bin/env bash
set -euo pipefail
workspace=${JENZI_CI_WORKSPACE:-$(cd .. && pwd -P)}
export COREPACK_HOME="${COREPACK_HOME:-$workspace/.ci/corepack}"
export TMPDIR="$workspace/.ci/tmp"
mkdir -p "$TMPDIR"
corepack pnpm -C apps/shell exec tsc --noEmit
scratch=$(mktemp -d "$TMPDIR/boundaries.XXXXXXXX")
trap 'rm -rf "$scratch"' EXIT
base_snapshot="$scratch/allowances.json"
base_sha=${BASE_SHA:-$(git merge-base HEAD origin/main)}
if git cat-file -e "$base_sha:development/scripts/boundaries-allowances.json" 2>/dev/null; then
  git show "$base_sha:development/scripts/boundaries-allowances.json" > "$base_snapshot"
else
  # First adoption only. Inventory Run 00's reviewed source, not the old
  # 23-site report or the current PR's proposed allowances.
  reviewed_source=5de067860c4d05af6095353d47c83dcff1547120
  base_tree="$scratch/bootstrap"
  mkdir -p "$base_tree"
  git archive "$reviewed_source" | tar -x -C "$base_tree"
  corepack pnpm --silent jenzi:boundaries --snapshot --root "$base_tree" > "$base_snapshot"
fi
corepack pnpm jenzi:boundaries:ci --against "$base_snapshot"
