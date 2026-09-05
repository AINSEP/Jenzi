#!/usr/bin/env bash
# Links this app against the local Jini checkout.
#
# Mirrors apps/server/setup-links.sh: Zana consumes Jini from a sibling working copy rather than the
# registry, the links live in gitignored node_modules/, and this script is the reproducible form of
# that setup — executable rather than prose so it cannot quietly drift from what it claims.
#
# Electron is NOT linked here. It is a platform binary that has to be downloaded, so it comes from a
# real install in this directory (`pnpm install` / `npm install`), not from a symlink into Jini.
# Everything except `src/main.ts` typechecks without it.
set -euo pipefail

JINI="${JINI_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/Jini}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ -d "$JINI/packages" ] || { echo "No Jini checkout at $JINI — set JINI_ROOT." >&2; exit 1; }

mkdir -p "$HERE/node_modules/@jini-ai" "$HERE/node_modules/@types"
for pkg in desktop-host sidecar; do
  [ -d "$JINI/packages/$pkg/dist" ] || echo "warning: @jini-ai/$pkg has no dist/ — run its build in Jini" >&2
  ln -sfn "$JINI/packages/$pkg" "$HERE/node_modules/@jini-ai/$pkg"
done

# tsc needs node's ambient types; borrowed from Jini's store so Zana needs no install of its own.
types_node="$(ls -d "$JINI"/node_modules/.pnpm/@types+node@*/node_modules/@types/node 2>/dev/null | tail -1)"
[ -n "$types_node" ] && ln -sfn "$types_node" "$HERE/node_modules/@types/node"

echo "Linked @jini-ai/{desktop-host,sidecar} -> $JINI/packages"
echo "Electron is not linked — run 'pnpm install' here to fetch it before 'pnpm dev'."
