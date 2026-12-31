import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createTurnTrace } from '@jenzi/chat/server';
import { createObservability } from '../server/composition/observability.ts';

test('local chat run records preserve reported cost and distinguish an unpriced timeout from zero', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'jenzi-run-cost-'));
  const previous = process.env.JENZI_TRACE_SQLITE;
  delete process.env.JENZI_TRACE_SQLITE;
  const store = await createObservability(dataDir).finally(() => {
    if (previous !== undefined) process.env.JENZI_TRACE_SQLITE = previous;
  });
  t.after(() => store.close());
  const expected = new Map();
  for (const [costUsd, timeout] of [[0.0123, false], [0.004, true], [0, true], [null, true]]) {
    const controller = new AbortController();
    const trace = createTurnTrace({ ...store.sqlite.ai, observability: store.outbound }, controller.signal);
    const id = randomUUID();
    expected.set(id, costUsd);
    await trace.run(async () => {
      trace.start(id, 'codex', 'Fixture prompt');
      trace.observe({ type: 'usage', usage: { input_tokens: 12 }, ...(costUsd === null ? {} : { costUsd }) });
      if (timeout) controller.abort(new DOMException('Fixture deadline', 'TimeoutError'));
    });
  }
  await store.sqlite.ai.sink.flush();
  const { rows } = await store.traceReader.readAiRuns();
  assert.deepEqual(new Map(rows.map(run => [run.runId, run.costUsd])), expected);
});
