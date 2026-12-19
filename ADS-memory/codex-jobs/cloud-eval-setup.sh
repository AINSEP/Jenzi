#!/usr/bin/env bash
# Codex Cloud setup for the "Jenzi" environment (12-18).
# Repos: AINSEP/Jenzi only. Jenzi takes every @jini-ai/* package from npm, so it needs no Jini checkout and no link: paths.
# Default branch for tasks: jenzi/real-ai-evals-1211. Each task prompt still starts with
#   git fetch origin jenzi/real-ai-evals-1211 && git checkout -B eval-run FETCH_HEAD
# Internet is available only while this script runs, so install everything here.
set -euo pipefail

cd "${JENZI_DIR:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
git fetch --depth=50 origin jenzi/real-ai-evals-1211 && git checkout -B eval-run FETCH_HEAD

# Node 24 (CI uses 24.22.3). Use the image's nvm if the default Node isn't 24.
if ! node -v 2>/dev/null | grep -q '^v24\.'; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
  nvm install 24.22.3 && nvm alias default 24.22.3 && nvm use 24.22.3
fi

export ELECTRON_SKIP_BINARY_DOWNLOAD=1 EXPO_NO_TELEMETRY=1
corepack enable
corepack pnpm install --frozen-lockfile

# Headless Chromium plus its Linux system libraries, for the eval driver.
corepack pnpm -C apps/shell exec playwright install --with-deps chromium

# The linked Both starter needs its own pinned modules for the Expo web cases.
(cd examples/linked-task-list && npm ci --ignore-scripts --no-audit --no-fund)

# Do not run tsc, typecheck or builds here; tests run in GitHub CI.
node -v && corepack pnpm -v && echo "jenzi cloud setup: ok"
