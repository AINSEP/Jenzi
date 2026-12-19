import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { actionFixture } from './action-fixture.mjs';

const scope = 'Local type check · no dependency types';
const script = 'jenzi-check.mjs';
const localErrors = output => output.split('\n').filter(line => / error TS\d+\b/.test(line));

test('workspace.check_code resolves local imports and ES libraries while filtering missing dependency types',
  { timeout: 120_000 }, async t => {
    const fx = await actionFixture(t, { sandbox: true });
    const { id } = await fx.call('apps.create', { name: 'Type diagnostics', platform: 'react' });
    const read = () => fx.call('workspace.read_source', { id });
    const initial = await fx.call('workspace.write_files', { id, revision: (await read()).revision, files: {
      'web/src/App.jsx': 'export default function App() { return <main>Types</main>; }',
      'core/item.ts': 'export function key(item: { id: number }) { return item.id; }',
    } });
    const cwd = join(fx.profile, id, 'files');
    const source = [
      '// @ts-nocheck',
      'import { key } from "./item";',
      'import { token } from "absent-provider";',
      'export const external: number = token;',
      'export const missingGlobal: number = unavailableHost;',
      'export const local = key(42);',
      '// @ts-ignore',
      'export const value: number = "private-fixture-value";',
      'export const names: ReadonlyArray<string> = ["a"];',
      'export const fromLibrary: number = names.join(",");',
      'export { missing } from "./missing-local";',
    ].join('\n');
    const file = join(cwd, 'core', 'diagnostics.ts');
    await writeFile(file, source);
    const saved = await read();
    assert.notEqual(saved.revision.revisionId, initial.revision.revisionId);
    const result = await fx.call('workspace.check_code', { id, revision: saved.revision });
    assert.equal(result.revision, saved.revision.revisionId);
    assert.equal(result.ok, false);
    assert.ok(result.output.includes(scope), result.output);
    const diagnostics = localErrors(result.output);
    assert.equal(diagnostics.length, 4, result.output);
    for (const expected of ['6 error TS2345', '8 error TS2322', '10 error TS2322', '11 error TS2307']) {
      assert.ok(diagnostics.some(line => line.startsWith('core/diagnostics.ts:' + expected + ' ')), result.output);
    }
    assert.doesNotMatch(result.output, /private-fixture-value|Code checks passed|Local type check incomplete/);
    assert.equal((await read()).files['core/diagnostics.ts'], source);

    await writeFile(file, source.replace('// @ts-nocheck', '').replace('// @ts-ignore', '')
      .replace('key(42)', 'key({ id: 42 })').replace('value: number', 'value: string')
      .replace('fromLibrary: number', 'fromLibrary: string').replace('export { missing } from "./missing-local";', ''));
    const fixed = await read();
    assert.notEqual(fixed.revision.revisionId, saved.revision.revisionId);
    const checked = await fx.call('workspace.check_code', { id, revision: fixed.revision });
    assert.equal(checked.ok, true, checked.output);
    assert.equal(checked.revision, fixed.revision.revisionId);
    assert.ok(checked.output.includes(scope), checked.output);
    assert.match(checked.output.trimEnd(), /Code checks passed · \d+ source files\.$/);
  });

async function exportedChecker(t, files) {
  const cwd = await mkdtemp(join(tmpdir(), 'jenzi-exported-check-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const entry = await readFile(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url));
  await writeFile(join(cwd, script), entry);
  for (const [path, contents] of Object.entries(files)) {
    const target = join(cwd, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  // The exported entry uses the frozen shell tools. App package scripts and installs never run.
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(cwd, 'node_modules'), 'dir');
  const usage = 'import { isMainThread } from "node:worker_threads";' +
    'if (isMainThread) process.on("exit", () => console.error("peakKiB=" + process.resourceUsage().maxRSS));';
  const started = performance.now();
  const args = ['--max-old-space-size=512', '--import', 'data:text/javascript,' + encodeURIComponent(usage), script];
  const result = await promisify(execFile)(process.execPath, args, { cwd, timeout: 45_000 }).catch(error => {
    assert.equal(error.code, 1, error.stderr || error.message);
    return error;
  });
  const elapsedMs = Math.round(performance.now() - started);
  assert.ok(result.stdout.includes(scope), result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /Code checks passed|Local type check incomplete/);
  assert.equal(result.code, 1, result.stdout);
  const peakKiB = Number(/peakKiB=(\d+)/.exec(result.stderr)?.[1]);
  assert.ok(peakKiB > 0, result.stderr);
  return { output: result.stdout, elapsedMs, peakKiB };
}

test('exported checker limits DOM types to web and ignores app tsconfig, ambient declarations and installed types',
  { timeout: 65_000 }, async t => {
    const outsideWeb = 'export const fromDom: number = document.title;';
    const { output } = await exportedChecker(t, {
      'tsconfig.json': JSON.stringify({ compilerOptions: { types: ['node'], lib: ['ES2022', 'DOM'],
        paths: { 'virtual-package': ['./poison.d.ts'] } }, exclude: ['web/src'] }),
      'poison.d.ts': 'export const injected: string; declare global { const outsideGlobal: string; }',
      'core/ambient.d.ts': 'declare const insideGlobal: string;',
      'core/isolation.ts': [
        '/// <reference path="../poison.d.ts" />',
        '/// <reference types="node" />',
        '/// <reference lib="dom" />',
        'import { injected } from "virtual-package";',
        'export const viaConfig: number = injected;',
        'export const viaReference: number = outsideGlobal;',
        'export const viaAmbient: number = insideGlobal;',
        'export const viaNode: string = process.pid;',
        outsideWeb,
      ].join('\n'),
      'mobile/src/phone.ts': outsideWeb,
      'web/src/browser.ts': [
        'import "./fixture.css";',
        'export const tag: string = document.createElement("a").tagName;',
        'export const nodes: Element[] = [...document.querySelectorAll("div")];',
        'export const badTitle: number = document.title;',
      ].join('\n'),
    });
    const diagnostics = localErrors(output);
    assert.equal(diagnostics.length, 1, output);
    assert.match(diagnostics[0], /^web\/src\/browser\.ts:4 error TS2322 /);
  });

test('400 disposable source files yield 20 local findings and an exact omission count',
  { timeout: 70_000 }, async t => {
    const files = Object.fromEntries(Array.from({ length: 400 }, (_, index) =>
      ['core/part-' + index + '.ts', 'export const value: number = "fixture";']));
    const { output, elapsedMs, peakKiB } = await exportedChecker(t, files);
    const diagnostics = localErrors(output);
    const omitted = Number(/Local type check · (\d+) more findings omitted/.exec(output)?.[1]);
    t.diagnostic(JSON.stringify({ sourceFiles: Object.keys(files).length, elapsedMs, peakKiB,
      reported: diagnostics.length, omitted, totalDiagnostics: diagnostics.length + omitted }));
    assert.equal(diagnostics.length, 20, output);
    assert.equal(omitted, 380, output);
    for (const line of diagnostics) assert.match(line, /^core\/part-\d+\.ts:1 error TS2322 /);
    assert.equal(new Set(diagnostics.map(line => line.split(':')[0])).size, 20);
  });
