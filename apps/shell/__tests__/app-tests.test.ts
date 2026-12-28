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
  const testApp = createAppTests({ readSource: async () => ({ files }), root: async () => '/fixture', run });
  return { testApp, files, run };
}

// Owner 2026-12-16: the app's own `npm test` runs, whatever it says. Owner 2026-12-27: with no approval card.
it('runs the app\'s own test script, and never launches without tests or a script', async () => {
  for (const starter of [appFiles, appFacesFiles, expoAppFiles, expoFacesFiles, vueAppFiles]) {
    expect(JSON.parse(starter['package.json']!).scripts.test).toBe('node --test');
  }
  for (const script of ['node --test && echo ok', 'vitest --run --coverage', 'node --test --import ./setup.mjs', 'jest --ci', 'npm run lint && node --test']) {
    const { testApp, files, run } = fixture(script);
    expect(await testApp('a', signal)).toMatchObject({ status: 'empty', message: 'No tests yet' });
    expect(run).not.toHaveBeenCalled();
    files[path] = 'example';
    expect(await testApp('a', signal)).toMatchObject({ status: 'passed' });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ runner: { script }, tests: [path] }));
  }
  for (const script of ['', 'echo "Error: no test specified" && exit 1', null]) {
    const { testApp, files, run } = fixture(script);
    files[path] = 'example';
    expect(await testApp('a', signal)).toMatchObject({ status: 'unsupported' });
    expect(run).not.toHaveBeenCalled();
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

it('runs one test run at a time, without silently retrying', async () => {
  const { testApp, files, run } = fixture();
  files[path] = 'fixture';
  const running = testApp('a', signal);
  expect((await testApp('a', signal)).status).toBe('busy');
  expect((await running).status).toBe('passed');
  expect(run).toHaveBeenCalledTimes(1);
  expect((await testApp('a', signal)).status).toBe('passed');
  expect(run).toHaveBeenCalledTimes(2);
});

it('runs another app’s tests while one app is still testing', async () => {
  const { testApp, files } = fixture();
  files[path] = 'fixture';
  const running = testApp('a', signal);
  expect((await testApp('b', signal)).status).toBe('passed');
  expect((await running).status).toBe('passed');
});

it('passes a successful run however much it prints', async () => {
  const files = { 'package.json': JSON.stringify({ scripts: { test: 'node noisy.mjs' } }),
    'noisy.mjs': "process.stdout.write('x'.repeat(5 * 1024 * 1024));\n" };
  const root = await mkdtemp(join(tmpdir(), 'jenzi-app-'));
  const outcome = await runAppTests({ runner: { script: 'node noisy.mjs' }, tests: [], files, signal, root });
  expect(outcome).toMatchObject({ status: 'passed' });
});
