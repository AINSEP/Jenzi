import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { sanitizedAppEnv, withAppTaskStage } from '../server/app-task-stage.ts';
import { createAppTests } from '../server/app-tests.ts';
import { addAppTestLayout, testPaths } from '../server/app-test-layout.ts';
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

function fixture(script = 'node --test') {
  const files = addAppTestLayout({ 'package.json': JSON.stringify({ scripts: { test: script }, devDependencies: { vitest: '4' } }) });
  const run = vi.fn(async () => ({ status: 'passed' as const, message: 'passed' }));
  const actions = createAppTests({
    readSource: async () => ({ files, revision: { generation: 1, revisionId: 'r1' } }),
    summary: async () => ({ name: 'My app' }), root: async () => '/fixture', run,
  });
  return { actions, files, run };
}

it('uses a fixed declared runner and never launches empty, unapproved or arbitrary scripts', async () => {
  for (const starter of [appFiles, appFacesFiles, expoAppFiles, expoFacesFiles, vueAppFiles]) {
    expect(JSON.parse(starter['package.json']!).scripts.test).toBe('node --test');
  }
  for (const script of ['node --test && echo bad', 'vitest --watch', 'node --test --import bad', 'npm test']) {
    const { actions, files, run } = fixture(script);
    expect(await actions.review('a', signal, 'owner')).toMatchObject({ status: 'empty', message: 'No tests yet' });
    files[path] = 'example';
    expect(await actions.review('a', signal, 'owner')).toMatchObject({ status: 'unsupported' });
    expect(run).not.toHaveBeenCalled();
  }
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
  expect((await actions.execute('b', await offer(), signal, 'owner')).status).toBe('declined');
  expect((await actions.execute('a', await offer(), signal, 'other')).status).toBe('declined');
  const stale = await offer();
  files[path] = 'modified';
  expect((await actions.execute('a', stale, signal, 'owner')).status).toBe('declined');
  expect(run).not.toHaveBeenCalled();
  const token = await offer();
  expect((await actions.execute('a', token, signal, 'owner')).status).toBe('passed');
  expect((await actions.execute('a', token, signal, 'owner')).status).toBe('declined');
  expect(run).toHaveBeenCalledTimes(1);
});
