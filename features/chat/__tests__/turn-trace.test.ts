import { createNoopObservabilityPort } from '@jini-ai/core/contracts/observability';
import { expect, test, vi } from 'vitest';
import { createTurnTrace } from '../src/server/turn-trace.ts';

test('a failing trace and diagnostic reporter cannot replace the chat result', async () => {
  const traceFailure = new Error('Fixture trace could not start');
  const onFailure = vi.fn(() => { throw new Error('Fixture reporter unavailable'); });
  const observability = {
    ...createNoopObservabilityPort({}),
    trackOperation: () => ({
      run: <T>(work: () => T) => work(),
      end: () => {},
      traceIds: () => { throw traceFailure; },
    }),
  };
  const tracing = { observability, onFailure, sink: { record() {} }, exactSecrets: [] };
  const signal = new AbortController().signal;
  const trace = createTurnTrace(tracing, signal);
  await expect(trace.run(async () => {
    trace.start('scripted-run', 'scripted', 'Fixture prompt');
    return 'Scripted reply';
  })).resolves.toBe('Scripted reply');
  expect(onFailure).toHaveBeenCalledWith(traceFailure);

  const failure = new Error('The tool action failed');
  const another = createTurnTrace(tracing, signal);
  await expect(another.run(async () => {
    another.start('failed-run', 'scripted', 'Fixture prompt');
    throw failure;
  })).rejects.toBe(failure);
});

test.each([
  ['hosted', 'RATE_LIMITED', 'Provider limit reached'],
  ['codex', 'AGENT_EXIT_1', 'Command failed'],
])('%s passes the masked engine reason to the failed run', async (agent, code, reason) => {
  const fake = 'fixture-private-marker';
  const records: unknown[] = [];
  const trace = createTurnTrace({
    observability: createNoopObservabilityPort({}),
    sink: { keepsErrorText: true, record: event => { records.push(event); } },
    onFailure: error => { throw error; },
    exactSecrets: agent === 'codex' ? [fake] : [],
  }, new AbortController().signal, 'fixture', undefined, agent === 'hosted' ? fake : undefined);
  const failure = { code, vendorMessage: reason + ' ' + fake };
  const error = Object.assign(new Error('Turn failed'), { failure });
  await expect(trace.run(async () => {
    trace.start('fixture-run', agent, 'Fixture prompt');
    throw error;
  })).rejects.toBe(error);
  expect(records.at(-1)).toMatchObject({
    kind: 'run_finished', outcome: 'failed',
    error: { code, message: expect.stringContaining(reason), failure: { vendorMessage: expect.stringContaining(reason) } },
  });
  expect(JSON.stringify(records)).not.toContain(fake);
});
