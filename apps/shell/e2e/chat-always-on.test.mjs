import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock, test } from 'node:test';
import { createAgentExecutor } from '@jini-ai/daemon';
import * as host from '@jini-ai/daemon/host';

const launches = [];
let hostCount = 0;
mock.module('@jini-ai/daemon/host', { exports: { ...host, createAssistantHost(required, options) {
  hostCount++;
  // Keep Jini's real host dispatcher and observe the options it hands to the executor.
  return host.createAssistantHost(required, { ...options, makeAgentExecutor(deps, config) {
    const executor = createAgentExecutor(deps, config);
    return { ...executor, run(input, launch) {
      launches.push(launch.liveChat?.alwaysOn);
      return executor.run(input, launch);
    } };
  } });
} } });

const { actionFixture } = await import('./action-fixture.mjs');

test('native turns receive the saved Always on value from the same running host', { timeout: 60_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT });
  const { id: threadId } = await fixture.call('chat.create', {});
  const step = { toolId: 'apps.list', input: {}, read: true };
  for (const value of [false, true]) {
    await fixture.call('chat.behavior.set', { key: 'alwaysOn', value });
    await fixture.turn([step], undefined, { threadId, replyId: randomUUID() });
  }
  assert.equal(hostCount, 1);
  assert.deepEqual(launches, [false, true]);
});
