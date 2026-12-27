import type { Files } from '../src/shared/contracts.ts';
import shellManifest from '../package.json' with { type: 'json' };

const checkPath = 'check-generated.mjs';
const smokeTestPath = '__tests__/integration/web-entry.test.mjs';

// jini-first: glue — select the exported React source roots and report the shared analyzer's findings.
const checker = `import { globSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { checkGeneratedApp } from '@jini-ai/devops/generated-app-checks';

const roots = ['web/src', 'src', 'core', 'server'];
const paths = roots.flatMap(root => globSync(root + '/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}', {
  exclude: ['**/node_modules', '**/__tests__', '**/node_modules/**', '**/__tests__/**'],
})).sort();

function readSource(path) {
  // A standalone checkout may contain links. Never read through one.
  if (realpathSync(path) !== resolve(path) || !statSync(path).isFile()) {
    throw new Error('Expected a regular source file: ' + path);
  }
  return [path.split(sep).join('/'), readFileSync(path, 'utf8')];
}

const sources = Object.fromEntries(paths.map(readSource));
const { ok, findings } = await checkGeneratedApp({ sources }, { browser: true });
for (const { path, line, severity, rule } of findings) {
  console.log(path + ':' + line + ' ' + severity + ' ' + rule);
}
if (!ok) process.exitCode = 1;
else console.log('Generated app checks passed.');
`;

function smokeTest(index: string) {
  return `import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the web document mounts the app from a saved module', async () => {
  const index = new URL('../../${index}', import.meta.url);
  const html = await readFile(index, 'utf8');
  assert.match(html, /\\bid=["']root["']/);
  const entry = html.match(/<script\\b(?=[^>]*\\btype=["']module["'])[^>]*\\bsrc=["']\\/?(src\\/[\\w./-]+)["']/i);
  assert.ok(entry, 'Expected a local module in src/');
  assert.ok((await readFile(new URL(entry[1], index), 'utf8')).trim(), 'The module is empty');
});
`;
}

/** Add the standalone checks only to a managed export, leaving owner scripts and tests in place. */
export function addGeneratedReactChecks(files: Files, index: string) {
  const manifest = JSON.parse(files['package.json']!);
  // The workflow calls the existing code checks as well as the new lane.
  if (!Object.hasOwn(files, 'jenzi-check.mjs') || !manifest.scripts?.check) return false;
  files[checkPath] = checker;
  files[smokeTestPath] ??= smokeTest(index);
  manifest.scripts['check:generated'] = 'node --max-old-space-size=512 ' + checkPath;
  manifest.devDependencies = { ...manifest.devDependencies, '@jini-ai/devops': shellManifest.dependencies['@jini-ai/devops'] };
  files['package.json'] = JSON.stringify(manifest, null, 2) + '\n';
  return true;
}
