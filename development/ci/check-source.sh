#!/usr/bin/env bash
set -uo pipefail
workspace=${JENZI_CI_WORKSPACE:-$(cd .. && pwd -P)}
export COREPACK_HOME="${COREPACK_HOME:-$workspace/.ci/corepack}"
export TMPDIR="$workspace/.ci/tmp"
mkdir -p "$TMPDIR" || exit 1

check_boundaries() (
  scratch=$(mktemp -d "$TMPDIR/boundaries.XXXXXXXX") || return
  trap 'rm -rf "$scratch"' EXIT
  base_snapshot="$scratch/allowances.json"
  base_sha=${BASE_SHA:-$(git merge-base HEAD origin/main)} || return
  if git cat-file -e "$base_sha:development/scripts/boundaries-allowances.json" 2>/dev/null; then
    git show "$base_sha:development/scripts/boundaries-allowances.json" > "$base_snapshot" || return
  else
    # First adoption only. Inventory Run 00's reviewed source, not the old
    # 23-site report or the current PR's proposed allowances.
    reviewed_source=5de067860c4d05af6095353d47c83dcff1547120
    base_tree="$scratch/bootstrap"
    mkdir -p "$base_tree" || return
    git archive "$reviewed_source" | tar -x -C "$base_tree" || return
    corepack pnpm --silent jenzi:boundaries --snapshot --root "$base_tree" > "$base_snapshot" || return
  fi
  corepack pnpm jenzi:boundaries:ci --against "$base_snapshot"
)

case "${1:-all}" in
  boundaries) check_boundaries ;;
  all)
    failed=0
    corepack pnpm lint || failed=1
    corepack pnpm typecheck || failed=1
    check_boundaries || failed=1
    exit "$failed"
    ;;
  *) echo "Usage: $0 [all|boundaries]" >&2; exit 2 ;;
esac
