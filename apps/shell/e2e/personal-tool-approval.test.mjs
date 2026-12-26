import assert from 'node:assert/strict';
import test from 'node:test';
import { personalToolApproval } from '../server/composition/personal-tool-approval.ts';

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
