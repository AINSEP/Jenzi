import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOOP_OPERATION_TRACKER } from '@jini-ai/core/errors/reporter';
import { expect, test } from 'vitest';
import { cliErrorText, mergeRunFailure, noReplyCause, replyError } from '@jenzi/chat/server/run-failure';
import { describeChatFailure } from '../server/chat-failure';
import { runHostedTurn } from '@jenzi/ai-providers/server';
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

test('a CLI consent refusal shows the required capabilities in chat', async () => {
  await observed(({ reporter }) => {
    const message = 'The CLI needs your approval before it can use these tools: userMcp, userSettings.';
    const failure = mergeRunFailure(undefined, { kind: 'error', payload: {
      error: { code: 'NATIVE_TOOL_APPROVAL_REQUIRED', message, details: { keys: ['userMcp', 'userSettings'] } },
    } });
    expect(failure?.code).toBe('NATIVE_TOOL_APPROVAL_REQUIRED');
    const error = replyError(message, failure, message);
    expect(describeChatFailure(reporter, error, NOOP_OPERATION_TRACKER).error).toContain('Cause: ' + message);
  });
});

test.each(["You've hit your limit", "You've hit your weekly limit"])('chat shows the CLI usage limit: %s', async message => {
  const { classifyAgentServiceFailure } = await import('@jini-ai/agent-runtime');
  expect(classifyAgentServiceFailure({ text: message })).toBe('RATE_LIMITED');
  await observed(({ reporter }) => {
    const error = replyError(message, mergeRunFailure(undefined, {
      kind: 'end', payload: { failure: { code: 'AGENT_EXIT_1', stderrTail: message } },
    }), message);
    expect(describeChatFailure(reporter, error, NOOP_OPERATION_TRACKER).error).toContain('Cause: ' + message);
  });
});

test('an engine that ends without an error message says how it ended', async () => {
  await observed(({ reporter }) => {
    const failure = mergeRunFailure(undefined, { kind: 'end', payload: { failure: { code: 'AGENT_EXIT_1', exitCode: 1 } } });
    const error = replyError('Claude Code: no reply', failure, noReplyCause(failure));
    expect(describeChatFailure(reporter, error, NOOP_OPERATION_TRACKER).error)
      .toContain('Cause: No reply. The program exited with an error (exit code 1).');
    expect(noReplyCause(mergeRunFailure(undefined, { kind: 'end', payload: { failure: { code: 'AGENT_SIGNAL', signal: 'SIGKILL' } } })))
      .toContain('(SIGKILL)');
    expect(noReplyCause(undefined)).toBeUndefined();
  });
});

test('the CLI error keeps the lines after it, where the reset time is', () => {
  const stderr = 'starting\nError: you have reached your usage limit.\nTry again in 3 hours.\n';
  expect(cliErrorText(stderr)).toBe('Error: you have reached your usage limit.\nTry again in 3 hours.\n');
  expect(cliErrorText('starting\ndone\n')).toBeUndefined();
});

test('a failure with no structured record still tells the person the cause', async () => {
  await observed(({ reporter }) => {
    const error = replyError('Codex CLI: the connection was closed', undefined, 'the connection was closed');
    expect(describeChatFailure(reporter, error, NOOP_OPERATION_TRACKER).error).toContain('Cause: the connection was closed');
  });
});

test.each([
  [{ message: '{"error":{"message":"invalid x-api-key private-body"}}', code: 'authentication_error' }, /refused the saved key/i],
  [{ message: 'rate limit exceeded private-body' }, /limit was reached/i],
  [{ message: 'The request timed out private-body' }, /provider request timed out/i],
  [{ message: 'Request refused private-body', code: '400' }, /provider rejected the request/i],
  [{ message: 'prompt is too long: 210000 tokens private-body' }, /too long for this model/i],
])('a hosted provider’s refusal says why, without its response body: %o', async (event, cause) => {
  const failed = await runHostedTurn({
    credential: { apiKey: 'fixture-key', baseUrl: 'https://provider.invalid', model: 'm', maxTokens: null, protocol: 'anthropic' } as never,
    system: '', messages: [], tools: [], executeTool: async () => ({ content: '', isError: false }), onEvent: () => {},
    signal: new AbortController().signal,
    adapters: { anthropic: async ({ onEvent }: { onEvent: (event: unknown) => void }) => {
      onEvent({ type: 'error', ...event });
      return { stopReason: 'error' };
    } } as never,
  }).then(() => undefined, (error: unknown) => error);
  await observed(({ reporter }) => {
    const shown = describeChatFailure(reporter, failed, NOOP_OPERATION_TRACKER).error;
    expect(shown).toMatch(cause);
    expect(shown).not.toContain('private-body');
  });
});
