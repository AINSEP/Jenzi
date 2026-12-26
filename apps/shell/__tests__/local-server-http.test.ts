import assert from 'node:assert/strict';
import { test } from 'vitest';
import { openLocalListener } from '../server/local-server-http.ts';
import { createPortPlan } from '../server/port-plan.ts';

test('the local listener rejects unsupported methods and oversized bodies before dispatch', async () => {
  const requests: Array<Record<string, unknown>> = [];
  const listener = await openLocalListener(createPortPlan(), '127.0.0.1', frame => {
    requests.push(frame);
  }, () => assert.fail('The listener reported a failure'));
  try {
    const unsupported = await fetch(listener.url, { method: 'PUT', signal: AbortSignal.timeout(5000) });
    assert.equal(unsupported.status, 405);
    const oversized = await fetch(listener.url, {
      method: 'POST',
      body: 'x'.repeat(64 * 1024 + 1),
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(oversized.status, 413);
    assert.deepEqual(requests, []);
  } finally {
    await listener.close();
  }
});
