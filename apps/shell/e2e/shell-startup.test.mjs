import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { providerTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { createPortPlan } from '../server/port-plan.ts';
import { startShell } from '../server/start.mjs';
import { sandboxShell } from './sandbox-shell.mjs';
import { profileGuidance, unsealDirs } from './sealed-guidance.mjs';

async function shellFixture(t) {
  const profile = await mkdtemp(join(tmpdir(), 'jenzi-shell-startup-'));
  const isolated = await sandboxShell(profile);
  const previous = process.env.JENZI_SHELL_DATA_DIR;
  process.env.JENZI_SHELL_DATA_DIR = profile;
  const blocker = createServer();
  let shell;
  t.after(async () => {
    try {
      await shell?.close();
    } finally {
      isolated.restore();
      if (previous === undefined) delete process.env.JENZI_SHELL_DATA_DIR;
      else process.env.JENZI_SHELL_DATA_DIR = previous;
      if (blocker.listening) await new Promise((resolve, reject) => blocker.close(error => error ? reject(error) : resolve()));
      await unsealDirs({ root: profileGuidance({ profile }) });
      await rm(profile, { recursive: true, force: true });
    }
  });
  blocker.listen(0, '127.0.0.1');
  await once(blocker, 'listening');
  const { port } = blocker.address();
  const portPlan = createPortPlan(port, `${port}-${port}`);
  return {
    start: async options => { shell = await startShell({ ...options, portPlan, scopedWorkspace: true }); return shell; },
    release: () => new Promise((resolve, reject) => blocker.close(error => error ? reject(error) : resolve())),
    port,
  };
}

test('a failed shell bind cleans up and the same profile can start again', { timeout: 90_000 }, async t => {
  const { start, release, port } = await shellFixture(t);
  const signals = process.listeners('SIGTERM');
  const failure = await start().then(() => assert.fail('Expected the occupied port to reject startup'), error => error);
  assert.deepEqual(process.listeners('SIGTERM'), signals);
  await release();
  const shell = await start();
  assert.equal(new URL(shell.url).port, String(port));
  assert.match(failure.message, new RegExp(`Jenzi shell port ${port} is in use`));
  assert.equal(failure.code, 'JENZI_SHELL_PORT_IN_USE');
});

test('reply admission handles Local CLI and BYOK settings', { timeout: 90_000 }, async t => {
  const { start, release } = await shellFixture(t);
  await release();
  const model = 'fixture-anthropic-model';
  const provider = { protocol: 'anthropic', providerId: 'anthropic', baseUrl: 'https://api.anthropic.com' };
  const calls = [];
  const frames = [
    ['message_start', { type: 'message_start', message: { id: 'fixture-turn', usage: { input_tokens: 1 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hosted fixture reply.' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }],
    ['message_stop', { type: 'message_stop' }],
  ];
  const shell = await start({ providerAdapters: {
    ...providerTurnAdapters,
    anthropic: (required, options) => providerTurnAdapters.anthropic(required, {
      ...options,
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async ({ init }) => {
        calls.push(JSON.parse(init.body).model);
        return new Response(frames.map(([event, data]) => 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n').join(''),
          { headers: { 'content-type': 'text/event-stream' } });
      },
    }),
  } });
  const headers = { ...shell.sessionHeaders(), origin: shell.url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  const settings = shell.url + '/api/ai-providers/settings';
  const call = (tool, input, accept = 'application/json') => fetch(shell.url + '/api/tools/call', {
    method: 'POST', headers: { ...headers, accept }, body: JSON.stringify({ tool, input }),
  });
  const thread = await call('chat.create', {});
  assert.equal(thread.status, 200);
  const { id: threadId } = await thread.json();
  const reply = (requestedMode, selection) => call('agent.reply.start', {
    prompt: 'Reply briefly.', threadId, replyId: randomUUID(), requestedMode, selection,
  });
  const previous = await (await fetch(settings, { headers })).json();
  assert.equal(previous.mode, 'local-cli');
  const local = await reply('local-cli', { agentId: 'claude' });
  const localReceipt = await local.json();
  assert.equal(local.status, 202, JSON.stringify(localReceipt));
  const localStream = await call('agent.reply.follow', { threadId, runId: localReceipt.runId }, 'text/event-stream');
  assert.equal(localStream.status, 200);
  await localStream.text();

  const saved = await fetch(settings, {
    method: 'POST', headers, body: JSON.stringify({ next: { ...previous, mode: 'byok', byok: { ...provider, model, apiKey: '' } }, previous }),
  });
  assert.equal(saved.status, 200, await saved.text());
  const hosted = await reply('byok');
  assert.equal(hosted.status, 400);
  const hostedError = await hosted.json();
  assert.match(hostedError.error, /Connect a provider/);

  const stale = await reply('local-cli', { agentId: 'claude' });
  assert.equal(stale.status, 400);
  const staleError = await stale.json();
  assert.match(staleError.error, /execution mode changed/);
  const credential = await fetch(shell.url + '/api/ai-providers/credential', {
    method: 'PUT', headers, body: JSON.stringify({ ...provider, apiKey: 'sk-ant-fixture-shell-startup' }),
  });
  assert.equal(credential.status, 200, await credential.text());
  const admitted = await reply('byok');
  const receipt = await admitted.json();
  assert.equal(admitted.status, 202, JSON.stringify(receipt));
  const stream = await call('agent.reply.follow', { threadId, runId: receipt.runId }, 'text/event-stream');
  assert.equal(stream.status, 200);
  assert.match(await stream.text(), /Hosted fixture reply\./);
  assert.deepEqual(calls, [model]);
  assert.equal(hostedError.code, 'JENZI_REPLY_PROVIDER_REQUIRED');
  assert.equal(staleError.code, 'JENZI_REPLY_MODE_CHANGED');
});
