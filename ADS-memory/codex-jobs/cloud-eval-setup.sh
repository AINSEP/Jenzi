#!/usr/bin/env bash
# Codex Cloud install script for the "Jenzi" environment (12-18; merged with jini-98's notes and the old env's settings).
# Repo: AINSEP/Jenzi only. Every @jini-ai/* package comes from npm: no Jini checkout, no link: paths.
# Repos attach on main; this script checks out the working branch.
set -euo pipefail

cd "${JENZI_DIR:-/workspace/Jenzi}"
git fetch --depth=50 origin jenzi/real-ai-evals-1211 && git checkout -B eval-run FETCH_HEAD

# Node 24 (CI uses 24.22.3). Use the image's nvm if the default Node isn't 24.
if ! node -v 2>/dev/null | grep -q '^v24\.'; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
  nvm install 24.22.3 && nvm alias default 24.22.3 && nvm use 24.22.3
fi

export ELECTRON_SKIP_BINARY_DOWNLOAD=1 EXPO_NO_TELEMETRY=1 NODE_USE_ENV_PROXY=1 JENZI_CDP_PORT=off
export PLAYWRIGHT_BROWSERS_PATH=/workspace/.jenzi-playwright
export COREPACK_HOME=/workspace/.jenzi-corepack
mkdir -p "$COREPACK_HOME/shims"
corepack enable --install-directory "$COREPACK_HOME/shims" pnpm
export PATH="$COREPACK_HOME/shims:$PATH"

pnpm install --frozen-lockfile --store-dir /workspace/.jenzi-pnpm-store --reporter=append-only

# Headless Chromium for the eval driver. The image has the browser libraries, so fall back if apt is blocked.
pnpm -C apps/shell exec playwright install --with-deps chromium \
  || pnpm -C apps/shell exec playwright install chromium

# The linked Both starter needs its own pinned modules for the Expo web cases.
(cd examples/linked-task-list && npm ci --ignore-scripts --no-audit --no-fund)

# Check the browser-served shell in an isolated workspace without sending a turn.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { launchChromium } from './apps/shell/e2e/chromium.mjs';
import { bindShellSession } from './apps/shell/server/browser-session.mjs';
import { startShell } from './apps/shell/server/start.mjs';

const scratch = await mkdtemp(join(process.cwd(), '.jenzi-cloud-health-'));
process.env.JENZI_SHELL_DATA_DIR = join(scratch, 'profile');
let shell, browser;
try {
  shell = await startShell({ scopedWorkspace: true });
  browser = await launchChromium({ headless: true });
  const page = await browser.newPage();
  await bindShellSession(page.context(), shell);
  const healthUrl = new URL('/', shell.url);
  const response = await page.goto(healthUrl.href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  assert.equal(response?.status(), 200, 'Jenzi did not answer its shell URL');
  await page.locator('#root > *').first().waitFor({ timeout: 60_000 });
  console.log('Jenzi headless health check passed');
} finally {
  try { await browser?.close(); }
  finally {
    await shell?.close();
    await rm(scratch, { recursive: true, force: true });
  }
}
JS

node -v && pnpm -v && echo "jenzi cloud setup: ok"
