#!/usr/bin/env bash
set -euo pipefail
workspace=${JENZI_CI_WORKSPACE:-$(cd .. && pwd -P)}
export TMPDIR="$workspace/.ci/tmp" COREPACK_HOME="${COREPACK_HOME:-$workspace/.ci/corepack}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$workspace/.ci/chromium}"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
mkdir -p "$TMPDIR" "$workspace/.ci/bin"
# Jini package scripts call bare `pnpm`, so put corepack shims on PATH.
corepack enable --install-directory "$workspace/.ci/bin"
export PATH="$workspace/.ci/bin:$PATH"
# Later workflow steps (tests spawn `pnpm`) need the shims too.
if [ -n "${GITHUB_PATH:-}" ]; then echo "$workspace/.ci/bin" >> "$GITHUB_PATH"; fi
store=${JENZI_CI_PNPM_STORE:-$workspace/.ci/pnpm}
(cd "$workspace/Jini" && corepack pnpm install --frozen-lockfile --store-dir "$store" && corepack pnpm -r build)
corepack pnpm install --frozen-lockfile --store-dir "$store"
corepack pnpm -C apps/shell exec playwright install ${JENZI_CI_PLAYWRIGHT_DEPS:+--with-deps} chromium
