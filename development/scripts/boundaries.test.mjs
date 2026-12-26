import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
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
  await put(baseline, 'reviewed baseline\n');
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
  assert.match(result.stdout, /  feature-to-feature: 6/);
  assert.equal(await readFile(join(root, baseline), 'utf8'), 'reviewed baseline\n');
  const strict = run('--strict');
  assert.equal(strict.status, 1, strict.stderr);
  assert.equal(strict.stdout, result.stdout);
  assert.equal(await readFile(join(root, baseline), 'utf8'), 'reviewed baseline\n');
});

test('inventories unmarked packages, manifest sections, and app public-entry bypasses without writing the snapshot', async t => {
  const scratch = process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir();
  const root = await mkdtemp(join(scratch, 'boundaries-inventory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(file, contents) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }

  await put('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
  await put('apps/shell/package.json', '{"name":"@jenzi/shell"}');
  await put('apps/shell/tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@test/browser': ['../../features/alpha/src/react/index.ts'] } } }));
  await put('features/alpha/package.json', JSON.stringify({
    name: '@jenzi/alpha', exports: { './react': './src/react/index.ts', './server': './src/server/index.ts', './testing': './fixtures/shared.ts' },
    dependencies: { '@jenzi/beta': 'workspace:*' },
    devDependencies: { shellAlias: 'workspace:@jenzi/shell@*' },
    optionalDependencies: { betaPath: 'link:../beta' },
    peerDependencies: { '@jenzi/beta': '*' },
    bundledDependencies: ['@jenzi/beta'],
  }));
  await put('features/beta/package.json', '{"name":"@jenzi/beta"}');
  await put('features/beta/internal.ts', 'export type Thing = string;');
  await put('features/alpha/src/react/index.ts', "import '../common.js';");
  await put('features/alpha/src/common.ts', "import 'node:fs';");
  await put('features/alpha/src/server/index.ts', "import '../react/index.js';");
  await put('features/alpha/fixtures/shared.ts', 'export {};');
  await put('apps/shell/server/port-plan.ts', 'export type Plan = {};');
  await put('features/alpha/src/probe.ts', [
    "export type Thing = import('../../beta/internal.js').Thing;",
    "void import('@jenzi/beta/private');",
    "import type { Plan } from '../../../apps/shell/server/port-plan.js';",
    "export * from './app-cwd.js';",
    "import 'unrelated-dependency';",
    "/** @import { Thing } from '../../beta/internal.js' */",
    "const dynamic = 'dynamic'; void import(dynamic);",
  ].join('\n'));
  await symlink(join(root, 'apps/shell/server/port-plan.ts'), join(root, 'features/alpha/src/app-cwd.ts'));
  await put('apps/shell/src/composition/binder.ts', [
    "import '@jenzi/alpha/react';",
    "import type {} from '@test/browser';",
    "void import('@jenzi/alpha/private');",
    "import '@jenzi/alpha/testing';",
    "import '@jenzi/alpha/server';",
  ].join('\n'));
  await put('apps/shell/src/ui.ts', "export * from '@jenzi/alpha/react';");
  await put('apps/shell/e2e/direct.test.mjs', "import '@jenzi/alpha/testing';");
  await put('development/scripts/boundaries-baseline.txt', 'reviewed baseline\n');

  const checker = fileURLToPath(new URL('./boundaries.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout.split('\n');
  const finding = (from, specifier, rule) => assert.ok(rows.some(row => row.startsWith(from + ':') &&
    row.includes(' → ' + specifier + ' → ') && row.includes('[' + rule + ',')), `missing ${rule}: ${from} → ${specifier}\n${result.stdout}`);
  for (const edge of ['dependencies:@jenzi/beta', 'optionalDependencies:betaPath', 'peerDependencies:@jenzi/beta',
    'bundledDependencies:@jenzi/beta']) finding('features/alpha/package.json', edge, 'feature-to-feature');
  finding('features/alpha/package.json', 'devDependencies:shellAlias', 'feature-to-app');
  finding('features/alpha/src/probe.ts', '../../beta/internal.js', 'feature-to-feature');
  assert.match(result.stdout, /feature-to-feature, JSDoc import, type-only/);
  finding('features/alpha/src/probe.ts', 'dynamic', 'nonliteral-module-import');
  finding('features/alpha/src/probe.ts', '@jenzi/beta/private', 'feature-to-feature');
  finding('features/alpha/src/probe.ts', '../../../apps/shell/server/port-plan.js', 'feature-to-app');
  finding('features/alpha/src/probe.ts', './app-cwd.js', 'feature-to-app');
  finding('apps/shell/src/composition/binder.ts', '@test/browser', 'feature-public-entry');
  finding('apps/shell/src/composition/binder.ts', '@jenzi/alpha/private', 'feature-public-entry');
  finding('apps/shell/src/composition/binder.ts', '@jenzi/alpha/testing', 'production-to-fixture');
  finding('apps/shell/src/composition/binder.ts', '@jenzi/alpha/server', 'browser-to-node');
  finding('apps/shell/src/ui.ts', '@jenzi/alpha/react', 'feature-composition');
  finding('features/alpha/src/common.ts', 'node:fs', 'browser-to-node');
  finding('features/alpha/src/server/index.ts', '../react/index.js', 'node-to-browser');
  assert.ok(!rows.some(row => row.startsWith('apps/shell/e2e/direct.test.mjs') || row.includes(' → unrelated-dependency → ')));
  assert.equal(await readFile(join(root, 'development/scripts/boundaries-baseline.txt'), 'utf8'), 'reviewed baseline\n');
});

test('ratchets exact allowance occurrences against the base ref without rewriting the inventory', async t => {
  const root = await mkdtemp(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'boundaries-ratchet-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = 'features/example/src/index.ts';
  const makeSource = content => writeFile(join(root, source), content);
  await mkdir(join(root, 'features/example/src'), { recursive: true });
  await mkdir(join(root, 'apps/shell'), { recursive: true });
  await mkdir(join(root, 'development/scripts'), { recursive: true });
  await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n  - features/*\n');
  await writeFile(join(root, 'apps/shell/package.json'), '{"name":"@jenzi/shell"}');
  await writeFile(join(root, 'apps/shell/host.ts'), 'export type Host = string;');
  await writeFile(join(root, 'features/example/package.json'), '{"name":"@jenzi/example"}');

  const checker = fileURLToPath(new URL('./boundaries.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [checker, ...args], { cwd: root, encoding: 'utf8' });
  const edge = "export type Host = import('../../../apps/shell/host.js').Host;";
  await makeSource(edge);
  const snapshot = run('--snapshot');
  assert.equal(snapshot.status, 0, snapshot.stderr);
  const base = join(root, 'base.json');
  const reviewed = join(root, 'development/scripts/boundaries-allowances.json');
  const ratchet = () => run('--check-baseline', '--against', base);
  await writeFile(base, snapshot.stdout);
  await writeFile(reviewed, snapshot.stdout);

  await makeSource('\n\n' + edge);
  assert.equal(ratchet().status, 0, 'moving lines leaves an exact allowance unchanged');
  await makeSource(edge + '\n' + edge.replace('type Host', 'type Other'));
  const newEdge = ratchet();
  assert.equal(newEdge.status, 1);
  assert.match(newEdge.stderr, /New finding: .*features\/example\/src\/index\.ts.*\(1 allowed, 2 found\)/);

  const expanded = run('--snapshot');
  await writeFile(reviewed, expanded.stdout);
  const expandedAllowance = ratchet();
  assert.equal(expandedAllowance.status, 1);
  assert.match(expandedAllowance.stderr, /Allowance grew versus base/);

  await writeFile(reviewed, snapshot.stdout);
  await makeSource('');
  const stale = ratchet();
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /Stale allowance: .*features\/example\/src\/index\.ts.*\(1 allowed, 0 found\)/);
  assert.equal(await readFile(reviewed, 'utf8'), snapshot.stdout, 'the gate does not rewrite the baseline');

  await writeFile(reviewed, run('--snapshot').stdout);
  assert.equal(ratchet().status, 0, 'checked-in allowances may shrink with the debt');
});

test('Shipping keeps Node providers isolated and shell guidance uses literal plugin paths', () => {
  const checker = fileURLToPath(new URL('./boundaries.mjs', import.meta.url));
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const result = spawnSync(process.execPath, [checker], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /^features\/shipping\/.*\[(?:nonliteral-module-import|node-to-browser|browser-to-node|feature-to-app|feature-to-feature),/m,
    'Shipping used a computed provider import or crossed a feature/runtime boundary');
  assert.doesNotMatch(result.stdout, /^apps\/shell\/server\/agent-guidance\.ts:.*\[nonliteral-module-import,/m,
    'Each packaged guide must be visible to the boundary checker as a literal module path');
});

test('the boundary gate fails when it cannot read the base commit instead of using an older baseline', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-base-commit-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../ci/check-source.sh', import.meta.url));
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const run = spawnSync('bash', [script, 'boundaries'], { cwd: repository, encoding: 'utf8',
    env: { ...process.env, JENZI_CI_WORKSPACE: scratch, BASE_SHA: '1'.repeat(40) } });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /base commit 1{40} is not in this clone/);
});
