import assert from 'node:assert/strict';
import test from 'node:test';
import { personalToolApproval } from '../server/composition/personal-tool-approval.ts';
import { actionFixture } from './action-fixture.mjs';
import { parseEvents } from './shell-tools.mjs';

test('a CLI tool that sends asks for a card each time and one that only reads does not', async () => {
  const cards = [];
  let answer = 'deny';
  const gate = personalToolApproval({ id: 'owner' }, ({ runId }) => runId === 'run-1'
    ? { onConfirm: async card => { cards.push(card); return answer; } } : null);
  const approve = (toolName, turnId = 'run-1') => gate.approve(
    { callId: toolName, serverName: 'mail', toolName, input: { to: 'someone@example.com' } },
    { conversationId: 'chat', principalId: 'local-owner', turnId, signal: new AbortController().signal });

  assert.deepEqual(await approve('list_messages'), { approved: true });
  assert.equal(cards.length, 0);
  assert.equal((await approve('send_message')).approved, false);
  assert.equal(cards[0].title, 'Run send_message on mail?');
  answer = 'confirm';
  assert.deepEqual(await approve('send_message'), { approved: true });
  assert.equal(cards.length, 2);
  // With no window to ask, the risky call does not run unasked.
  await assert.rejects(approve('send_message', 'run-2'));
});

test('a reply with no window to click in runs the read, refuses the send and still ends', { timeout: 80_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true, scratchRoot: process.env.JENZI_TEST_SCRATCH_ROOT,
    claudeFixture: 'claude-asking.mjs' });
  const response = await fixture.request('agent.reply', { prompt: 'Check the mail, then answer it.',
    selection: { agentId: 'claude', model: 'claude-sonnet-fixture' } }, 'text/event-stream', AbortSignal.timeout(45_000));
  const stream = await response.text();
  assert.equal(response.status, 200, stream.slice(0, 300));
  const events = parseEvents(stream);
  assert.equal(events.at(-1)?.kind, 'end', stream.slice(-1500));
  assert.match(stream, /list_messages=allow send_message=deny/);
  assert.ok(!events.some(({ data }) => ['approval_request', 'approval'].includes(data?.kind)));
});
