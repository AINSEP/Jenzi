#!/usr/bin/env bash
# Links this app against the local Jini checkout.
#
# Zana consumes Jini from a sibling working copy rather than the registry, matching what
# apps/studio and apps/admin already do. The links live in node_modules/, which is gitignored, so
# they do not survive a clone — this script is the reproducible form of that setup, and is
# executable rather than prose so it cannot quietly drift from what it claims.
#
# Node resolves a symlink to its realpath, so each Jini package's own dependencies resolve from
# Jini's node_modules. Only Zana's direct imports need linking here.
set -euo pipefail

JINI="${JINI_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/Jini}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ -d "$JINI/packages" ] || { echo "No Jini checkout at $JINI — set JINI_ROOT." >&2; exit 1; }

mkdir -p "$HERE/node_modules/@jini-ai" "$HERE/node_modules/@types"
for pkg in server core daemon agent-runtime http-kit sqlite sidecar protocol sandbox; do
  [ -d "$JINI/packages/$pkg/dist" ] || echo "warning: @jini-ai/$pkg has no dist/ — run its build in Jini" >&2
  ln -sfn "$JINI/packages/$pkg" "$HERE/node_modules/@jini-ai/$pkg"
done

# tsc needs node's ambient types; borrowed from Jini's store so Zana needs no install of its own.
types_node="$(ls -d "$JINI"/node_modules/.pnpm/@types+node@*/node_modules/@types/node 2>/dev/null | tail -1)"
[ -n "$types_node" ] && ln -sfn "$types_node" "$HERE/node_modules/@types/node"

echo "Linked @jini-ai/{server,core,daemon,agent-runtime,http-kit,sqlite,sidecar,protocol,sandbox} -> $JINI/packages"
