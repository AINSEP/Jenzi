import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import * as shell from '@jini-ai/platform/shell';

const entry = 'jenzi-check.mjs';
const current = await readFile(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url), 'utf8');
const previous = gunzipSync(await readFile(new URL('./fixtures/legacy-jenzi-check.mjs.gz', import.meta.url))).toString('utf8');
const stages = [];
let interrupted;
// Observe the real staging boundary. Only simulate cases that would require killing a child or corrupting its output.
mock.module('@jini-ai/platform/shell', { namedExports: { ...shell, async execFileBuffered(command, args, options) {
  if (!args.includes(entry)) return shell.execFileBuffered(command, args, options);
  const { cwd, timeout } = options;
  assert.equal(command, process.execPath);
  assert.equal(await readFile(join(cwd, entry), 'utf8'), current);
  await assert.rejects(access(join(cwd, 'package.json')), { code: 'ENOENT' });
  stages.push({ cwd, timeout, args });
  return interrupted ?? shell.execFileBuffered(command, args, options);
} } });
const { actionFixture } = await import('./action-fixture.mjs');
const { checkAppCode } = await import('../server/app-code-checks.ts');

test('A linked app with the previous checker gets current local diagnostics without a scaffold rewrite',
  { timeout: 95_000 }, async t => {
    assert.equal(createHash('sha256').update(previous).digest('hex'), '01b560a605fe4c4de8f528e4bccb8d77e2192ab28e645d6599a6ae690c23add7');
    assert.notEqual(current, previous);
    const fx = await actionFixture(t, { sandbox: true });
    const { id } = await fx.call('apps.create', { name: 'Previous checks', platform: 'linked' });
    const cwd = join(fx.profile, id, 'files');
    const read = () => fx.call('workspace.read_source', { id });
    const check = revision => fx.call('workspace.check_code', { id, revision });
    const starter = await read();
    assert.equal(starter.files[entry], current);
    await writeFile(join(cwd, entry), previous);
    await writeFile(join(cwd, 'core/legacy-value.ts'), 'export const count: number = "wrong";\n');
    const before = await read();
    const result = await check(before.revision);
    assert.equal(result.ok, false);
    assert.equal(result.revision, before.revision.revisionId);
    assert.match(result.output, /core\/legacy-value\.ts:1 error TS2322/);
    assert.equal(stages.length, 1);
    assert.notEqual(stages[0].cwd, cwd);
    await assert.rejects(access(stages[0].cwd), { code: 'ENOENT' });
    const after = await read();
    assert.deepEqual(after.revision, before.revision);
    assert.deepEqual(after.files, before.files);
    for (const path of ['package.json', 'package-lock.json']) assert.equal(after.files[path], starter.files[path]);
    for (const text of [previous, current]) {
      await writeFile(join(cwd, entry), text + ' ');
      const changed = await read();
      const refused = await check(changed.revision);
      assert.equal(refused.ok, false);
      assert.match(refused.output, /saved checker differs/);
      assert.equal(stages.length, 1, 'A modified checker must be refused before dispatch');
      assert.equal((await read()).files[entry], text + ' ');
    }
  });

test('Legacy src uses its own platform and partial checker output cannot hide a timeout or missing verdict', async t => {
  t.after(() => { interrupted = undefined; });
  const stdout = 'Local type check · no dependency types';
  for (const platform of ['react', 'expo']) {
    const timedOut = platform === 'react';
    interrupted = timedOut
      ? { ok: false, code: null, stdout, stderr: '', error: Object.assign(new Error('deadline'), { code: null, killed: true, signal: 'SIGKILL' }) }
      : { ok: true, code: undefined, stdout, stderr: '', error: null };
    const source = { platform, files: { [entry]: current, 'src/value.ts': 'export const value = 42;' },
      revision: { generation: 1, revisionId: 'fixture' } };
    const result = await checkAppCode({ id: 'fixture', source, read: async () => source, signal: new AbortController().signal });
    assert.equal(result.ok, false);
    assert.match(result.output, timedOut ? /time limit|timed out|deadline/i : /incomplete|could not finish/i);
    const stage = stages.at(-1);
    assert.ok(stage.timeout > 0 && stage.timeout <= 45_000);
    assert.ok(stage.args.includes('--platform=' + platform));
    await assert.rejects(access(stage.cwd), { code: 'ENOENT' });
  }
});
