#!/usr/bin/env bash
set -euo pipefail

bundle="$RUNNER_TEMP/jenzi-linux"
app="$bundle/resources/app"
workspace=${JENZI_CI_WORKSPACE:-$(cd .. && pwd -P)}
export COREPACK_HOME="${COREPACK_HOME:-$workspace/.ci/corepack}"
store=${JENZI_CI_PNPM_STORE:-$workspace/.ci/pnpm}
mkdir -p "$bundle"
cp -a apps/shell/node_modules/electron/dist/. "$bundle/"
mkdir -p "$app"
git archive HEAD LICENSE NOTICE package.json pnpm-lock.yaml pnpm-workspace.yaml examples/linked-task-list \
  'features/*/package.json' 'features/*/src/**' apps/shell/{package.json,desktop.mjs,desktop-brand.mjs,preview-preload.cjs,composition,assets} \
  apps/shell/brand/{jenzi-macos-black-1024.png,Jenzi-black.icns} \
  apps/shell/src/shared/{contracts.ts,paths.ts,shell-pages.ts,connector-directory.json} \
  apps/shell/server/{browser-session.mjs,port-plan.ts,mcp-sign-in-paths.ts,mcp-observer.mjs,ainsep-agy.mjs,guides,design/samples} \
  | tar -x -C "$app"

# The package gets its own production-only install: no devDependencies, unlike the checkout's node_modules.
# Do not add --no-optional. esbuild, Rollup, Oxlint and the canvas editor arrive as optional packages.
(cd "$app" && ELECTRON_SKIP_BINARY_DOWNLOAD=1 corepack pnpm install --prod --frozen-lockfile --prefer-offline \
  --store-dir "$store")
# The linked starter is its own npm project; its phone preview is compiled from these libraries.
cp -a examples/linked-task-list/node_modules "$app/examples/linked-task-list/"
node apps/shell/build-screens.mjs "$app/apps/shell/dist"

# Electron starts this unpacked package through its manifest without a source argv.
commit=$(git rev-parse --verify HEAD)
node --input-type=module - "$app" "$commit" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [app, buildCommit] = process.argv.slice(2);
const shellPath = join(app, 'apps/shell/package.json');
const shell = JSON.parse(readFileSync(shellPath, 'utf8'));
const { name, version, type } = shell;
writeFileSync(shellPath, JSON.stringify({ ...shell, buildCommit }));
writeFileSync(join(app, 'package.json'), JSON.stringify({ name, version, type, main: 'apps/shell/desktop.mjs' }));
JS

node apps/shell/build-server.mjs "$app"
node development/ci/desktop-package.mjs prune "$app"

echo 'Installed libraries in the checkout, which the package used to copy whole:'
du -sch node_modules apps/*/node_modules features/*/node_modules examples/linked-task-list/node_modules | tail -n 1
echo 'Installed libraries in the package:'
du -sch "$app"/node_modules "$app"/apps/*/node_modules "$app"/features/*/node_modules \
  "$app"/examples/linked-task-list/node_modules | tail -n 1
echo 'Whole packaged app:'
du -sh "$app"
