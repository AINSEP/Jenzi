import { access, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { sanitizedAppEnv, withAppTaskStage } from '../server/app-task-stage.ts';
import { createAppTests } from '../server/app-tests.ts';
import { addAppTestLayout, testPaths } from '../server/app-test-layout.ts';
import { runAppTests } from '../server/run-app-tests.ts';
import { appFacesFiles, appFiles, expoAppFiles, expoFacesFiles, vueAppFiles } from '../server/starter.ts';

const signal = new AbortController().signal;
const path = '__tests__/unit/session.test.js';

it('includes conventional test directories, Node names and adjacent JS and TS test files', () => {
  const paths = ['test-greeting.mjs', 'core/rules.spec.ts', 'mobile/src/App.test.tsx', 'test/signin.js',
    '__tests__/integration/login.cjs', 'web/src/__tests__/menu.jsx', 'web/src/form-test.js'];
  const files = addAppTestLayout({ 'test/report.md': '', 'core/demo.ts': '', ...Object.fromEntries(paths.map(key => [key, ''])) });
  expect(testPaths(files)).toEqual(paths.sort());
});

it('stages only safe relative inputs without inheriting the shell environment and cleans up on failure', async () => {
  let stage = '';
  await expect(withAppTaskStage({ files: { [path]: 'fixture' }, signal }, async cwd => {
    stage = cwd;
    expect(await readFile(join(cwd, path), 'utf8')).toBe('fixture');
    expect(sanitizedAppEnv(cwd)).toMatchObject({ HOME: cwd, CI: '1' });
    expect(sanitizedAppEnv(cwd)).not.toHaveProperty('PATH');
    expect(sanitizedAppEnv(cwd)).not.toHaveProperty('NODE_OPTIONS');
    throw Error('fixture stopped');
  })).rejects.toThrow('fixture stopped');
  await expect(access(stage)).rejects.toMatchObject({ code: 'ENOENT' });
  const work = vi.fn();
  for (const key of ['../escape', '/absolute', 'dir\\file', '.env', 'x/.npmrc', 'node_modules/evil.js']) {
    await expect(withAppTaskStage({ files: { [key]: 'unsafe' }, signal }, work)).rejects.toThrow();
  }
  expect(work).not.toHaveBeenCalled();
});

function fixture(script: string | null = 'node --test') {
  const files = addAppTestLayout({ 'package.json': JSON.stringify({ scripts: script === null ? {} : { test: script }, devDependencies: { vitest: '4' } }) });
  const run = vi.fn(async () => ({ status: 'passed' as const, message: 'passed' }));
  const actions = createAppTests({
    readSource: async () => ({ files, revision: { generation: 1, revisionId: 'r1' } }),
    summary: async () => ({ name: 'My app' }), root: async () => '/fixture', run,
  });
  return { actions, files, run };
}

// Owner 2026-12-16: the app's own `npm test` runs, whatever it says, after the owner sees the script on the card.
it('offers the app\'s own test script for review, and never launches without tests, a script or approval', async () => {
  for (const starter of [appFiles, appFacesFiles, expoAppFiles, expoFacesFiles, vueAppFiles]) {
    expect(JSON.parse(starter['package.json']!).scripts.test).toBe('node --test');
  }
  for (const script of ['node --test && echo ok', 'vitest --run --coverage', 'node --test --import ./setup.mjs', 'jest --ci', 'npm run lint && node --test']) {
    const { actions, files, run } = fixture(script);
    expect(await actions.review('a', signal, 'owner')).toMatchObject({ status: 'empty', message: 'No tests yet' });
    files[path] = 'example';
    expect(await actions.review('a', signal, 'owner')).toMatchObject({ status: 'approval', script });
    expect(run).not.toHaveBeenCalled();
  }
  for (const script of ['', 'echo "Error: no test specified" && exit 1', null]) {
    const { actions, files } = fixture(script);
    files[path] = 'example';
    expect(await actions.review('a', signal, 'owner')).toMatchObject({ status: 'unsupported' });
  }
});

it('runs the app\'s own npm test in a staged copy and reports its exit code', { timeout: 60_000 }, async () => {
  const pass = "const { test } = await import('node:test'); test('one', () => {});\n";
  const files = (script: string, extra: Record<string, string> = {}) => ({ ...extra,
    'package.json': JSON.stringify({ scripts: { test: script } }), [path]: pass });
  const root = await mkdtemp(join(tmpdir(), 'jenzi-app-'));
  const outcome = (script: string, extra?: Record<string, string>) =>
    runAppTests({ runner: { script }, tests: [path], files: files(script, extra), signal, root });
  expect(await outcome('node --test')).toMatchObject({ status: 'passed' });
  expect(await outcome('node check.mjs && node --test', { 'check.mjs': "if (process.env.HOME !== process.cwd()) process.exit(3);\n" }))
    .toMatchObject({ status: 'passed' });
  expect(await outcome('node check.mjs', { 'check.mjs': "console.error('boom'); process.exit(1);\n" }))
    .toMatchObject({ status: 'failed', message: expect.stringContaining('boom') });
});

it('binds owner consent to this app, saved bytes, discovered paths and one use only', async () => {
  const { actions, files, run } = fixture('vitest run');
  files[path] = 'first';
  files['web/src/content.spec.ts'] = 'second';
  const offer = async () => {
    const card = await actions.review('a', signal, 'owner');
    if (card.status !== 'approval') throw Error('Missing review');
    expect(card.tests).toEqual([path, 'web/src/content.spec.ts']);
    expect(card.script).toBe('vitest run');
    return card.token;
  };
  expect((await actions.execute('b', await offer(), signal, 'owner')).status).toBe('invalid');
  expect((await actions.execute('a', await offer(), signal, 'other')).status).toBe('invalid');
  const cancelled = await offer();
  expect(actions.cancel('a', cancelled, 'other').status).toBe('invalid');
  expect(actions.cancel('a', cancelled, 'owner').status).toBe('cancelled');
  expect((await actions.execute('a', cancelled, signal, 'owner')).status).toBe('invalid');
  const stale = await offer();
  files[path] = 'modified';
  expect((await actions.execute('a', stale, signal, 'owner')).status).toBe('stale');
  expect((await actions.execute('a', stale, signal, 'owner')).status).toBe('invalid');
  expect(run).not.toHaveBeenCalled();
  const token = await offer();
  expect((await actions.execute('a', token, signal, 'owner')).status).toBe('passed');
  expect((await actions.execute('a', token, signal, 'owner')).status).toBe('invalid');
  expect(run).toHaveBeenCalledTimes(1);
});

it('requires a fresh review after expiry or a busy runner, without silently retrying', async () => {
  const { actions, files, run } = fixture();
  files[path] = 'fixture';
  const offer = async () => {
    const card = await actions.review('a', signal, 'owner');
    if (card.status !== 'approval') throw Error('Missing review');
    return card.token;
  };
  const execute = (token: string) => actions.execute('a', token, signal, 'owner');
  const expired = await offer();
  const time = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(time + 120_001);
  try { expect((await execute(expired)).status).toBe('expired'); }
  finally { clock.mockRestore(); }
  expect(run).not.toHaveBeenCalled();
  const first = await offer();
  const second = await offer();
  const running = execute(first);
  expect((await execute(second)).status).toBe('busy');
  expect((await running).status).toBe('passed');
  expect((await execute(second)).status).toBe('invalid');
  expect(run).toHaveBeenCalledTimes(1);
  expect((await execute(await offer())).status).toBe('passed');
  expect(run).toHaveBeenCalledTimes(2);
});
