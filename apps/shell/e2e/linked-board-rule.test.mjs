import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startShell } from '../server/start.mjs';
import { unsealDirs } from './sealed-guidance.mjs';

test('the shared title rule is enforced at the board API for the active preview revision', { timeout: 150_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), 'jenzi-board-rule-'));
  process.env.JENZI_PORT = '5411';
  let shell;
  t.after(async () => {
    try { await shell?.close(); }
    finally {
      await unsealDirs({ root: data });
      await rm(data, { recursive: true, force: true });
    }
  });
  shell = await startShell({ defaultDataDir: data });
  async function call(tool, input) {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, `${tool}: ${body.error}`);
    return body;
  }
  const { id } = await call('apps.create', { name: 'Linked board authority', platform: 'linked' });
  const source = await call('workspace.read_source', { id });
  const path = 'core/logic.ts';
  const saved = await call('workspace.write_files', {
    id, revision: source.revision, files: { [path]: source.files[path].replace('maxTitleLength = 100', 'maxTitleLength = 17') },
  });
  const view = await call('workspace.preview', { id });
  assert.equal(view.artifact?.revision, saved.revision.revisionId, view.error);
  const endpoint = /^EXPO_PUBLIC_BOARD_API=(\S+) /.exec(view.artifact.nativeCommand)?.[1] + '/board';
  const add = (title) => fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'add', title }) });
  const before = await (await fetch(endpoint)).json();
  const tooLong = await add('123456789012345678');
  assert.equal(tooLong.status, 400, 'The board API accepted 18 characters after the published limit became 17');
  assert.deepEqual(await (await fetch(endpoint)).json(), before, 'A rejected task must not change the board');
  const exact = await add('12345678901234567');
  assert.equal(exact.status, 200);
  assert.ok((await exact.json()).tasks.some(({ title }) => title === '12345678901234567'));
});
