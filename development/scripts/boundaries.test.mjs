import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('reports static, type-only, dynamic and re-export edges without treating Jini host files as features', async t => {
  const scratch = process.env.JENZI_TEST_SCRATCH_ROOT ?? join(homedir(), '.local/share/jenzi-test-scratch/pkg-step0');
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, 'boundaries-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  async function put(file, contents) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }

  const shell = 'apps/shell';
  const features = `${shell}/src/features`;
  const server = `${shell}/server`;
  const hostFiles = ['turn-changes.ts', 'ainsep-tools.ts', 'ainsep-bridge.ts', 'ainsep-discovery.mjs',
    'dependencies.ts', 'port-plan.ts', 'design/samples.ts', 'design/samples/module.ts'];
  await put('pnpm-workspace.yaml', 'packages:\n  - "apps/*" # shell\n  - packages/*\n  - \'features/*\'\n');
  await put(`${shell}/package.json`, '{"name":"@jenzi/shell"}');
  await put('features/example/package.json', '{"name":"@jenzi/example","jenzi":{"kind":"feature"}}');
  await put('features/example/index.ts', 'export {};');
  await put(`${shell}/tsconfig.json`, JSON.stringify({ compilerOptions: { paths: { '@test/settings': ['./src/features/settings/index.ts'] } } }));
  await put(`${features}/settings/index.ts`, 'export type Locale = string;');
  await put(`${features}/secrets/index.ts`, [
    "import '../settings/index.js';",
    "import type { Locale } from '@test/settings';",
    'void import(`../settings/index.js`);',
    "import '@jenzi/example';",
    "import './same-slice.js';",
    ...hostFiles.map(file => `import '../../../server/${file}';`),
  ].join('\n'));
  await put(`${features}/secrets/same-slice.ts`, 'export {};');
  await put(`${features}/workspace/index.ts`, "export * from './preview.js';");
  await put(`${features}/workspace/preview.tsx`, 'export {};');
  await put(`${server}/secrets.ts`, "import './design/store.ts';");
  await put(`${server}/design/store.ts`, `export {};\n${hostFiles.filter(file => file.startsWith('design/'))
    .map(file => `import './${file.slice('design/'.length)}';`).join('\n')}`);
  for (const file of hostFiles) {
    const back = file.startsWith('design/samples/') ? '../../' : file.startsWith('design/') ? '../' : './';
    await put(`${server}/${file}`, `import '${back}secrets.ts';`);
  }

  const baseline = 'development/scripts/boundaries-baseline.txt';
  await mkdir(dirname(join(root, baseline)), { recursive: true });
  const checker = fileURLToPath(new URL('./boundaries.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [checker, ...args], { cwd: root, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.split('\n').filter(line => line.includes('[feature-to-feature')), [
    `${server}/secrets.ts:1:8 → ./design/store.ts → ${server}/design/store.ts [feature-to-feature, import]`,
    `${features}/secrets/index.ts:1:8 → ../settings/index.js → ${features}/settings/index.ts [feature-to-feature, import]`,
    `${features}/secrets/index.ts:2:29 → @test/settings → ${features}/settings/index.ts [feature-to-feature, import, type-only]`,
    `${features}/secrets/index.ts:3:13 → ../settings/index.js → ${features}/settings/index.ts [feature-to-feature, dynamic import]`,
    `${features}/secrets/index.ts:4:8 → @jenzi/example → features/example [feature-to-feature, import]`,
    `${features}/workspace/index.ts:1:15 → ./preview.js → ${features}/workspace/preview.tsx [feature-to-feature, re-export]`,
  ]);
  assert.match(result.stdout, /6 cross-feature import sites/);
  assert.equal(await readFile(join(root, baseline), 'utf8'), result.stdout);

  await put(baseline, 'reviewed baseline\n');
  const strict = run('--strict');
  assert.equal(strict.status, 1, strict.stderr);
  assert.equal(strict.stdout, result.stdout);
  assert.equal(await readFile(join(root, baseline), 'utf8'), 'reviewed baseline\n');
});
