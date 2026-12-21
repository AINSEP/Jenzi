import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { queueOpenCode } from '../../features/chat/src/server/engine-admission.ts';

test('OpenCode waits on the queue and runs after the holder releases it', { timeout: 5000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-opencode-queue-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const lockPath = join(root, 'opencode.lock');
  const signal = AbortSignal.timeout(4000);
  const acquired = Promise.withResolvers();
  const release = Promise.withResolvers();
  const waiting = Promise.withResolvers();
  const first = queueOpenCode({ signal, lockPath }, async () => {
    acquired.resolve();
    await release.promise;
  });
  await acquired.promise;
  let ran = false;
  const second = queueOpenCode({ signal, lockPath, onWaiting: waiting.resolve }, async () => { ran = true; });
  try {
    await waiting.promise;
    assert.equal(ran, false);
  } finally {
    release.resolve();
  }
  await Promise.all([first, second]);
  assert.equal(ran, true);
});
