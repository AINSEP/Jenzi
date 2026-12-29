#!/usr/bin/env bash
set -euo pipefail

bundle="$RUNNER_TEMP/jenzi-linux"
app="$bundle/resources/app"
mkdir -p "$bundle"
cp -a apps/shell/node_modules/electron/dist/. "$bundle/"
mkdir -p "$app"
git archive HEAD | tar -x -C "$app"

# Preserve pnpm's relative workspace and virtual-store links inside the bundle.
cp -a node_modules "$app/"
find apps features examples/linked-task-list -name node_modules -type d -prune -print0 |
  while IFS= read -r -d '' directory; do
    mkdir -p "$app/$(dirname "$directory")"
    cp -a "$directory" "$app/$directory"
  done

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
