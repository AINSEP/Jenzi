import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { queueOpenCode } from '../src/server/engine-admission.ts';

test('an owner OpenCode reply starts while another one is still running', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-opencode-owner-'));
  const lockPath = join(root, 'opencode.lock');
  const signal = AbortSignal.timeout(4000);
  const first = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  vi.stubEnv('JENZI_EVAL_PROFILE_ROOT', '');
  try {
    const running = queueOpenCode({ signal, lockPath, profile: root }, async () => { started.resolve(); await first.promise; });
    await started.promise;
    let queued = false;
    await expect(queueOpenCode({ signal, lockPath, profile: root, onWaiting() { queued = true; first.resolve(); } },
      async () => 'second reply')).resolves.toBe('second reply');
    expect(queued).toBe(false);
    first.resolve();
    await running;
  } finally {
    vi.unstubAllEnvs();
    first.resolve();
    await rm(root, { recursive: true, force: true });
  }
});

test('an eval OpenCode reply still waits for the shared slot, and settles before releasing it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-opencode-eval-'));
  const lockPath = join(root, 'opencode.lock');
  const signal = AbortSignal.timeout(4000);
  const first = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const order: string[] = [];
  vi.stubEnv('JENZI_EVAL_PROFILE_ROOT', root);
  try {
    const running = queueOpenCode({ signal, lockPath, profile: root, async settle() { order.push('first settled'); } },
      async () => { started.resolve(); await first.promise; });
    await started.promise;
    const second = queueOpenCode({ signal, lockPath, profile: root, onWaiting: first.resolve }, async () => { order.push('second ran'); });
    await Promise.all([running, second]);
    expect(order).toEqual(['first settled', 'second ran']);
  } finally {
    vi.unstubAllEnvs();
    first.resolve();
    await rm(root, { recursive: true, force: true });
  }
});
