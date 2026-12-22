import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createChatHistory } from '@jenzi/chat/server';
import { createChatRuns } from '../server/chat-runs.ts';

test('a key repeated by the assistant is not kept in the saved reply', async t => {
  const dir = mkdtempSync(join(process.env.JENZI_TEST_SCRATCH_ROOT ?? tmpdir(), 'jenzi-reply-secrets-'));
  const history = await createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
    object: value => value, string: value => String(value ?? ''),
  });
  t.after(() => { history.close(); rmSync(dir, { recursive: true, force: true }); });
  const scope = 'app-a';
  const { id: thread } = await history.dispatch('chat.create', { appId: scope });
  const { row } = history.runs.claim({ owner: 'jenzi-operator', scope, thread, replyId: 'test-reply' }, 'test');
  // Joined here so that no scanner takes the made-up key for a real one.
  const key = ['gh', 'p_', 'a1B2c3D4e5F6'.repeat(3)].join('');
  const after = ' Then open http://192.168.1.20:8081 and set password={password}.';
  const runs = createChatRuns(history.runs, new AbortController().signal, error => { throw error; });
  await runs.launch(row, undefined, async (_signal, event) => {
    event({ kind: 'text', text: `Your key is ${key.slice(0, 11)}` });
    event({ kind: 'text', text: key.slice(11) });
    event({ kind: 'text', text: after });
    event({ kind: 'tool_use', id: 'read', name: 'read', input: {} });
    event({ kind: 'tool_result', toolUseId: 'read', content: `KEY ${key}`, isError: false });
    return { text: '' };
  }, () => {});
  const [reply] = await history.dispatch('chat.messages', { appId: scope, id: thread });
  assert.equal(reply.content, `Your key is [REDACTED:credential]${after}`);
  assert.equal(JSON.stringify(history.runs.frames(row.runId, 0)).includes(key.slice(11)), false);
  assert.equal(reply.events.find(item => item.kind === 'tool_result').content, 'KEY [REDACTED:credential]');
});
