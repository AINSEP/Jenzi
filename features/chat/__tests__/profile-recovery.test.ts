import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createChatHistory } from '../src/server/chat-history';
import { retryCandidate } from '../src/react/retry-turn';
import type { ChatMessage } from '@jini-ai/chat/core';

function open(dir: string) {
  return createChatHistory(dir, async () => undefined, {
    isAppId: value => /^[\w-]+$/.test(value), invalidInput: message => new Error(message),
    object: value => value as Record<string, unknown>, string: String, cleanReply: events => events,
  });
}

test('a failed legacy migration leaves saved titles intact and the upgrade uncommitted', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'chat-history.sqlite');
  const seed = new DatabaseSync(file);
  try {
    seed.exec("CREATE TABLE ai_chats (id TEXT PRIMARY KEY, title TEXT); INSERT INTO ai_chats VALUES ('thread', 'My notes')");
  } finally { seed.close(); }
  await expect(open(dir)).rejects.toThrow();
  const read = new DatabaseSync(file, { readOnly: true });
  try {
    expect(read.prepare('SELECT * FROM ai_chats').all()).toEqual([{ id: 'thread', title: 'My notes' }]);
    expect(read.prepare('PRAGMA user_version').get()).toEqual({ user_version: 0 });
  } finally { read.close(); }
});

test('reopening a saved failed reply offers the original message for retry', async ({ onTestFinished }) => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const history = await open(dir);
  const question = { id: 'ask', role: 'user', content: 'Plan a garden' };
  let id: string;
  try {
    ({ id } = await history.dispatch('chat.create', {}) as { id: string });
    await history.dispatch('chat.save', { id, message: question });
    const { row } = history.runs.claim({ owner: 'jenzi-operator', scope: 'agent', thread: id, replyId: 'reply' }, 'fixture');
    history.runs.checkpoint(row.runId, 'agent', { kind: 'text', text: 'First' });
    history.runs.checkpoint(row.runId, 'end', { status: 'failed', error: 'Offline' }, 'failed');
  } finally { history.close(); }
  const reopened = await open(dir);
  try {
    const messages = await reopened.dispatch('chat.messages', { id }) as ChatMessage[];
    expect(messages).toMatchObject([question, { id: 'reply', runStatus: 'failed', content: 'First' }]);
    expect(retryCandidate(messages)).toEqual({ replyId: 'reply', text: question.content });
  } finally { reopened.close(); }
});
