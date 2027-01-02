import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkAppCode, withCodeChecks } from '../server/app-code-checks.ts';
import { appFacesFiles, prepareWebArchive } from '../server/starter.ts';

const scripts = ['check', 'check:generated'];

/** Run the same two commands the exported workflow runs, in a folder that holds only the exported files. */
async function runExported(t, sources) {
  const files = { ...withCodeChecks(appFacesFiles), ...sources };
  assert.equal(prepareWebArchive(files, { escapedTitle: 'Parity', stem: 'parity' }, { generated: true, pinnedUi: false }), true);
  const cwd = await mkdtemp(join(tmpdir(), 'jenzi-export-parity-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(cwd, path)), { recursive: true });
    await writeFile(join(cwd, path), text);
  }
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(cwd, 'node_modules'), 'dir');
  const commands = JSON.parse(files['package.json']).scripts;
  const runs = scripts.map(name => spawnSync(process.execPath, commands[name].split(' ').slice(1), { cwd, encoding: 'utf8', timeout: 45_000 }));
  for (const run of runs) assert.equal(run.stderr, '');
  return { ok: runs.every(run => run.status === 0), output: runs.map(run => run.stdout).join('\n') };
}

async function runInApp(sources) {
  const source = { platform: 'react', revision: { revisionId: 'parity', generation: 1 },
    files: { ...withCodeChecks(appFacesFiles), ...sources } };
  return checkAppCode({ id: 'parity', source, read: async () => source, signal: AbortSignal.timeout(90_000) });
}

async function bothAgree(t, sources) {
  const [inApp, exported] = await Promise.all([runInApp(sources), runExported(t, sources)]);
  assert.equal(inApp.ok, exported.ok, `In Jenzi: ${inApp.output}\nExported: ${exported.output}`);
  return inApp;
}

const app = { 'web/src/App.tsx': 'export default function App() { return <main>Ready</main>; }' };

test('ordinary Vite and React code passes in Jenzi and after export', { timeout: 120_000 }, async t => {
  const { ok, output } = await bothAgree(t, {
    'web/src/App.tsx': `import { Component } from 'react';
import type { ReactNode } from 'react';
const base: string = import.meta.env.BASE_URL;
function Card({ children }: { children: ReactNode }) { return <section>{children}</section>; }
class Guard extends Component<{ name: string }> { render() { this.setState({}); return this.props.name; } }
export default function App() { return <Card><p>{base}</p><Guard name="x" /></Card>; }
`,
    'web/src/first.js': 'const shared = 1; document.title = String(shared);',
    'web/src/second.js': 'const shared = 2; document.title = String(shared);',
  });
  assert.equal(ok, true, output);
  assert.match(output, /Code checks passed · \d+ source files\.$/);
});

test('code the export rejects is rejected in Jenzi first', { timeout: 120_000 }, async t => {
  for (const [path, text, finding] of [
    ['server/save.ts', 'export function save(path: string, body: string) { return path + body; }', 'server/save.ts:1 error function-shape'],
    ['core/title.ts', 'document.title = 5; export const title = 1;', 'core/title.ts:1 error TS2322'],
    ['web/src/wrong.ts', 'export const count: number = "private-fixture-value";', 'web/src/wrong.ts:1 error TS2322'],
  ]) await t.test(path, async t => {
    const { ok, output } = await bothAgree(t, { ...app, [path]: text });
    assert.equal(ok, false, output);
    assert.equal(output.split('\n').filter(line => line.startsWith(finding)).length, 1, output);
    assert.doesNotMatch(output, /Code checks passed|private-fixture-value/);
  });
});

test('an app with more files than the shared engine accepts can still be exported and checked', { timeout: 120_000 }, async t => {
  const many = Object.fromEntries(Array.from({ length: 301 }, (_, index) => [`core/part-${index}.ts`, `export const part = ${index};`]));
  const { ok, output } = await bothAgree(t, { ...app, ...many });
  assert.equal(ok, true, output);
});
