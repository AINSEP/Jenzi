#!/usr/bin/env bash
set -euo pipefail
workspace=${JENZI_CI_WORKSPACE:-$(cd .. && pwd -P)}
export TMPDIR="$workspace/.ci/tmp" COREPACK_HOME="${COREPACK_HOME:-$workspace/.ci/corepack}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$workspace/.ci/chromium}"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
mkdir -p "$TMPDIR"
store=${JENZI_CI_PNPM_STORE:-$workspace/.ci/pnpm}
(cd "$workspace/Jini" && corepack pnpm install --frozen-lockfile --store-dir "$store" && corepack pnpm -r build)
corepack pnpm install --frozen-lockfile --store-dir "$store"
corepack pnpm -C apps/shell exec playwright install ${JENZI_CI_PLAYWRIGHT_DEPS:+--with-deps} chromium
