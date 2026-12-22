import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOOP_OPERATION_TRACKER } from '@jini-ai/core/errors/reporter';
import { expect, test } from 'vitest';
import { mergeRunFailure, replyError } from '../../../features/chat/src/server/run-failure';
import { describeChatFailure } from '../server/chat-failure';
import { createObservability } from '../server/composition/observability';

async function observed(work: (observability: Awaited<ReturnType<typeof createObservability>>) => void) {
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-chat-failure-'));
  const observability = await createObservability(dataDir);
  try { work(observability); } finally {
    await observability.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

const event = { kind: 'error', payload: { message: 'Not logged in', failure: {
  code: 'authentication_failed', status: 401, exitCode: 1, vendorMessage: 'Not logged in' } } };

test('a failed reply tells the person why the engine stopped', async () => {
  await observed(({ reporter }) => {
    const error = replyError('Claude Code: Not logged in', mergeRunFailure(undefined, event), 'Not logged in');
    expect(describeChatFailure(reporter, error, NOOP_OPERATION_TRACKER).error).toContain('Cause: Not logged in');
  });
});

test('the incident log keeps the failure facts and none of its free text', async () => {
  await observed(({ reporter, source }) => {
    const error = replyError('Claude Code: private words', mergeRunFailure(undefined, event), 'private words');
    reporter.record({ error, step: 'Run engine', operation: 'jenzi.chat' });
    const rows = source().read().entries;
    expect(rows.at(-1)).toMatchObject({ errorCode: 'authentication_failed', httpStatus: 401, exitCode: 1 });
    expect(JSON.stringify(rows)).not.toContain('private words');
  });
});
