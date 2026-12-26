import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionFixture, toolOutput } from './action-fixture.mjs';
import { browserTab, assertBrowserRequest } from './browser-tab.mjs';
import { proveTool } from '../../../development/ci/tool-evidence.mjs';

const entry = 'web/src/App.jsx';
const initial = { [entry]: 'export default function App() { return <main>Check me</main>; }' };
const toolId = 'workspace.check_code';
const script = 'jenzi-check.mjs';
const localScope = 'Local type check · no dependency types';

function assertPassed(output) {
  assert.ok(output.includes(localScope), output);
  assert.match(output.trimEnd(), /Code checks passed · \d+ source files\.$/);
}

// The check actions live in the header's "More actions" menu.
async function menuItem(page, name) {
  await page.getByRole('button', { name: 'More actions', exact: true }).click();
  return page.getByRole('menuitem', { name, exact: true });
}
async function clickTool(page, fx, name, tool) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === fx.url + '/api/tools/call' && r.request().postDataJSON()?.tool === tool,
      { timeout: 50_000 }),
    menuItem(page, name).then(item => item.click()),
  ]);
  const result = await response.json();
  assert.equal(response.status(), 200, tool + ': ' + (result.error ?? response.statusText()));
  return result;
}

test('the assistant is told to save source before checking a newly created workspace',
  { timeout: 95_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    for (const platform of ['expo', 'react']) {
      const { id } = await fx.call('apps.create', { name: 'Empty ' + platform, platform });
      const read = () => fx.call('workspace.read_source', { id });
      const source = await read();
      assert.deepEqual(source.files, {});
      const { results } = await fx.turn([{ toolId, input: {}, read: true }], id);
      assert.deepEqual(toolOutput(results[0], toolId), {
        ok: false,
        revision: source.revision.revisionId,
        output: 'Save some source code first.',
      });
      assert.deepEqual(await read(), source);
    }
  });

test('new app code checks run on the saved revision in the workspace, delegated tool and exported application',
  { timeout: 220_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
    const { id } = await fx.call('apps.create', { name: 'Checks', platform: 'react' });
    const read = () => fx.call('workspace.read_source', { id });
    const source = await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
      ...initial, 'core/valid.ts': 'type Input = { n: number }; export function count(input: Input, options?: { step: number }) { return input.n + (options?.step ?? 1); }',
      'web/src/Card.tsx': 'export default ({ title }: { title: string }, { big = false } = {}) => <div>{big ? title : ""}</div>;',
    } });
    const manifest = JSON.parse(source.files['package.json']);
    assert.equal(manifest.scripts.check, 'node ' + script);
    for (const name of ['eslint', 'eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript', 'dependency-cruiser', 'oxlint']) {
      assert.match(manifest.devDependencies[name], /^\d+\.\d+\.\d+$/);
      assert.equal(manifest.dependencies[name], undefined);
    }
    // CI has the exact frozen dev toolchain. Exercise the generated entry from the actual app root.
    const cwd = join(fx.profile, id, 'files');
    await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(cwd, 'node_modules'), 'dir');
    const cli = await promisify(execFile)(process.execPath, [script], { cwd, timeout: 45_000 });
    assert.match(cli.stdout, /Code checks passed/);
    assertPassed(cli.stdout);
    const page = await fx.page('/workspace?app=' + id + '&tab=code');
    const workspace = await clickTool(page, fx, 'Check code', toolId);
    assert.equal(workspace.ok, true, workspace.output);
    assert.equal(workspace.revision, source.revision.revisionId);
    assertPassed(workspace.output);
    await page.locator('.code-check-result').filter({ hasText: localScope })
      .filter({ hasText: /Code checks passed/ }).waitFor();
    const { results } = await fx.turn([{ toolId, input: {}, read: true }], id);
    const checked = toolOutput(results[0], toolId);
    assert.equal(checked.ok, true, checked.output);
    assertPassed(checked.output);
    assert.equal(checked.revision, source.revision.revisionId);
    assert.deepEqual((await read()).files, source.files);
    proveTool(t, toolId, 'workspace');
    for (const platform of ['linked', 'vue', 'expo']) {
      const other = await fx.call('apps.create', { name: 'Starter ' + platform, platform });
      const scope = { id: other.id };
      if (platform === 'expo') {
        const { revision } = await fx.call('workspace.read_source', scope);
        await fx.call('workspace.write_files', { ...scope, revision, files: {
          'mobile/src/App.tsx': 'import {Text} from "react-native"; export default function App(){return <Text>Phone</Text>;}',
          'core/hooks.ts': 'export {};',
        } });
      }
      const saved = await fx.call('workspace.read_source', scope);
      assert.equal(JSON.parse(saved.files['package.json']).scripts.check, 'node ' + script);
      assert.equal(saved.files[script], source.files[script]);
      const result = await fx.call(toolId, scope);
      assert.equal(result.ok, true, platform + ': ' + result.output);
      assertPassed(result.output);
      assert.equal(result.revision, saved.revision.revisionId);
      if (platform === 'linked') {
        const paths = Object.keys(saved.files).filter(path => /^(core|web\/src|mobile\/src)\/.*\.[jt]sx?$/.test(path));
        for (const root of ['core/', 'web/src/', 'mobile/src/']) assert.ok(paths.some(path => path.startsWith(root)), root);
        assert.ok(result.output.includes('Code checks passed · ' + paths.length + ' source files.'), result.output);
      }
    }
  });

test('layout findings are warnings the assistant can act on and never fail the check',
  { timeout: 110_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true });
    const { id } = await fx.call('apps.create', { name: 'Layout', platform: 'react' });
    const { revision } = await fx.call('workspace.read_source', { id });
    await fx.call('workspace.write_files', { id, revision, files: {
      ...initial,
      'core/tasks/logic.ts': 'import "react-native"; export const none = 0;',
      'web/src/Screen.jsx': 'import { useState } from "react"; export default function Screen() { const [n] = useState(0); return <p>{n}</p>; }',
    } });
    const result = await fx.call(toolId, { id });
    assert.equal(result.ok, true, result.output);
    assertPassed(result.output);
    for (const finding of [
      'core/tasks/logic.ts:1 warning core-platform-import',
      'core/tasks warning feature-hooks',
      'web/src/Screen.jsx:1 warning screen-state',
      'web/src/Screen.jsx warning jsx-file',
    ]) assert.ok(result.output.includes(finding), result.output);
    assert.ok(!result.output.includes(entry + ' warning jsx-file'), result.output);
  });

test('shape, type-only cycle and complexity failures survive inline suppressions and hostile app configuration',
  { timeout: 110_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true });
    const { id } = await fx.call('apps.create', { name: 'No execution', platform: 'react' });
    const read = () => fx.call('workspace.read_source', { id });
    const saved = await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: initial });
    const cwd = join(fx.profile, id, 'files');
    const payload = 'import {writeFileSync} from "node:fs"; writeFileSync(' + JSON.stringify(join(cwd, 'unexpected')) + ', "ran");';
    await writeFile(join(cwd, 'eslint.config.mjs'), payload);
    await writeFile(join(cwd, '.dependency-cruiser.mjs'), payload);
    await writeFile(join(cwd, 'core', 'alias.ts'), 'type Inputs = string; function bad(x: Inputs) { return x; } export { bad as count };');
    await writeFile(join(cwd, 'core', 'positional.ts'), 'export const bad = (a: string, b: number, c?: string) => [a,b,c];');
    await writeFile(join(cwd, 'web', 'src', 'item.jsx'), 'const item = (a, b) => <div>{a}{b}</div>; export default item;');
    await writeFile(join(cwd, 'core', 'required.ts'), 'export function needTwo({a}: {a: string}, {b}: {b: string}) {return a+b;}');
    await writeFile(join(cwd, 'core', 'cycle-a.ts'), 'import type { B } from "./cycle-b"; export type A = { b: B };');
    await writeFile(join(cwd, 'core', 'cycle-b.ts'), 'import type { A } from "./cycle-a"; export type B = { a: A };');
    await writeFile(join(cwd, 'core', 'complex.js'), '/* eslint-disable */\nexport function bad({ n }) {\n' +
      Array.from({ length: 12 }, (_, i) => 'if(n === ' + i + ') return n;').join('\n') + '\nreturn -1; }');
    await writeFile(join(cwd, 'core', 'debug.js'), 'export function debug(){debugger;}');
    const source = await read();
    assert.notEqual(saved.revision.revisionId, source.revision.revisionId);
    const result = await fx.call(toolId, { id });
    assert.equal(result.ok, false);
    assert.equal(result.revision, source.revision.revisionId);
    for (const file of ['alias.ts', 'positional.ts', 'item.jsx', 'required.ts']) assert.ok(result.output.includes(file), result.output);
    for (const rule of ['function-shape', 'sonarjs/cognitive-complexity', 'no-circular', 'no-debugger']) assert.ok(result.output.includes(rule), result.output);
    await assert.rejects(readFile(join(cwd, 'unexpected')), { code: 'ENOENT' });
    await writeFile(join(cwd, script), payload);
    const tampered = await fx.call(toolId, { id });
    assert.equal(tampered.ok, false);
    await assert.rejects(readFile(join(cwd, 'unexpected')), { code: 'ENOENT' });
  });

test('Add code checks preserves an existing 48-file app and checks the expanded revision', { timeout: 110_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Full project', platform: 'react' });
  const cwd = join(fx.profile, id, 'files');
  await mkdir(join(cwd, 'src'), { recursive: true });
  const pkg = { name: 'full-project', scripts: { dev: 'vite' }, devDependencies: { vite: '7.2.4' } };
  const sources = { 'src/main.jsx': 'export default function App() { return <main>Full project</main>; }',
    ...Object.fromEntries(Array.from({ length: 46 }, (_, i) =>
      ['src/section-' + i + '.ts', 'export const section = ' + i + ';\n'])) };
  const original = { 'package.json': JSON.stringify(pkg), ...sources };
  for (const [path, body] of Object.entries(original)) await writeFile(join(cwd, path), body);
  const read = () => fx.call('workspace.read_source', { id });
  const before = await read();
  assert.equal(Object.keys(before.files).length, 48);
  assert.deepEqual(before.files, original);
  const page = await fx.page('/workspace?app=' + id + '&tab=code');
  const added = await clickTool(page, fx, 'Add code checks', 'workspace.add_code_checks');
  const after = await read();
  assert.notEqual(after.revision.revisionId, before.revision.revisionId);
  assert.equal(added.revision.revisionId, after.revision.revisionId);
  assert.equal(Object.keys(after.files).length, 49);
  const shell = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const pins = ['eslint', 'eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript', 'dependency-cruiser', 'oxlint'];
  const devDependencies = { ...pkg.devDependencies, ...Object.fromEntries(pins.map(name => [name, shell.devDependencies[name]])) };
  assert.deepEqual(JSON.parse(after.files['package.json']), { ...pkg, scripts: { ...pkg.scripts, check: 'node ' + script }, devDependencies });
  const trusted = await readFile(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url), 'utf8');
  assert.deepEqual(after.files, { ...sources, 'package.json': after.files['package.json'], [script]: trusted });
  const checked = await clickTool(page, fx, 'Check code', toolId);
  assert.equal(checked.ok, true, checked.output);
  assert.equal(checked.revision, after.revision.revisionId);
  await page.locator('.code-check-result').filter({ hasText: /Code checks passed · 47 source files\./ }).waitFor();
  assert.deepEqual((await read()).files, after.files);
});

test('legacy apps stay untouched until the owner adds code checks to the reviewed revision', { timeout: 95_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true, selectFixtureModel: true });
  const { id } = await fx.call('apps.create', { name: 'Existing', platform: 'react' });
  const cwd = join(fx.profile, id, 'files');
  await mkdir(join(cwd, 'src'), { recursive: true });
  const pkg = JSON.stringify({ name: 'existing', scripts: { dev: 'vite' }, devDependencies: { vite: '7.2.4' } });
  await writeFile(join(cwd, 'package.json'), pkg);
  await writeFile(join(cwd, 'src', 'main.jsx'), 'export default () => <main>Existing</main>;');
  const read = () => fx.call('workspace.read_source', { id });
  const before = await read();
  const page = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
  await (await menuItem(page, 'Add code checks')).waitFor();
  const refused = await fx.call(toolId, { id });
  assert.equal(refused.ok, false);
  assert.match(refused.output, /Add code checks/);
  assert.deepEqual((await read()).files, before.files);
  await writeFile(join(cwd, 'src', 'main.jsx'), 'export default () => <main>Updated</main>;');
  const stale = await fx.request('workspace.add_code_checks', { id, revision: before.revision });
  assert.equal(stale.status, 400);
  assert.equal((await read()).files['package.json'], pkg);
  await page.reload();
  const add = await menuItem(page, 'Add code checks');
  const [issued] = await Promise.all([
    page.waitForRequest(r => r.url() === fx.url + '/api/tools/call' && r.postDataJSON()?.tool === 'workspace.add_code_checks'),
    add.click(),
  ]);
  await assertBrowserRequest(issued);
  await (await menuItem(page, 'Check code')).waitFor();
  const after = await read();
  assert.match(after.files['src/main.jsx'], /Updated/);
  assert.equal(JSON.parse(after.files['package.json']).scripts.dev, 'vite');
  assert.equal(JSON.parse(after.files['package.json']).scripts.check, 'node ' + script);
  assert.ok(after.files[script]);
});

test('code-check Details shows multiline output in a reachable dialog on a narrow screen', { timeout: 95_000 }, async t => {
  const fx = await actionFixture(t, { sandbox: true });
  const { id } = await fx.call('apps.create', { name: 'Check output fixture', platform: 'react' });
  const { revision } = await fx.call('workspace.read_source', { id });
  const saved = await fx.call('workspace.write_files', { id, revision, files: initial });
  const page = await browserTab(fx, '/workspace?app=' + id + '&tab=code');
  await page.setViewportSize({ width: 390, height: 800 });
  const output = 'Fixture diagnostics\nweb/src/' + 'LongPath'.repeat(15) + '.jsx:1';
  await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === toolId
    ? route.fulfill({ json: { ok: false, revision: saved.revision.revisionId, output } }) : route.fallback());
  await clickTool(page, fx, 'Check code', toolId);
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code check result', exact: true });
  assert.equal(await dialog.locator('pre').textContent(), output);
  const { x, width } = await dialog.boundingBox();
  assert.ok(x >= 0 && x + width <= 390, 'The check-result dialog fits the viewport');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
});
