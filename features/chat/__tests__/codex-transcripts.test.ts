import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { createChatHistory } from '../src/server/chat-history.ts';
import { createCodexTranscripts } from '../src/server/codex-transcripts.ts';

async function profile() {
  const dataDir = await realpath(await mkdtemp(join(tmpdir(), 'jenzi-codex-transcripts-')));
  const stateDir = join(dataDir, 'agent');
  const day = join(dataDir, 'codex-state', 'sessions', '2026', '01', '02');
  await Promise.all([mkdir(stateDir, { recursive: true }), mkdir(day, { recursive: true })]);
  async function rollout(threadId: string) {
    const path = join(day, `rollout-2026-01-02T03-04-05-${threadId}.jsonl`);
    await writeFile(path, '{}\n');
    return path;
  }
  return { dataDir, stateDir, rollout };
}

test('deleting a chat removes every Codex copy that chat made, including stopped turns, and no other chat’s', async () => {
  const { dataDir, stateDir, rollout } = await profile();
  try {
    const [stopped, finished, earlier, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const paths = await Promise.all([stopped, finished, earlier, other].map(rollout));
    const chat = randomUUID();
    // A chat saved before Jenzi kept a list still names its latest session.
    await writeFile(join(stateDir, 'agent-sessions.json'), JSON.stringify([
      { conversationId: `app/${chat}`, kind: 'current', fence: 'f', replyId: 'r', sessionId: earlier },
    ]));
    const transcripts = createCodexTranscripts({ dataDir, stateDir });
    // A turn that is stopped never reaches its end frame; Codex names the thread when it starts.
    transcripts.observe({ agentId: 'codex', conversationId: `app/${chat}` },
      { kind: 'agent', payload: { type: 'status', label: 'initializing', sessionId: stopped } });
    transcripts.observe({ agentId: 'codex', conversationId: `app/${chat}` },
      { kind: 'end', payload: { status: 'succeeded', sessionRef: finished } });
    transcripts.observe({ agentId: 'codex', conversationId: `jenzi/${randomUUID()}` },
      { kind: 'end', payload: { status: 'succeeded', sessionRef: other } });

    createCodexTranscripts({ dataDir, stateDir }).remove(chat);

    expect(paths.map(path => existsSync(path))).toEqual([false, false, false, true]);
  } finally { await rm(dataDir, { recursive: true, force: true }); }
});

test('the chat history tells its host which chat the owner deleted', async () => {
  const { dataDir } = await profile();
  const deleted: string[] = [];
  const history = await createChatHistory(dataDir, async () => ({}), {
    isAppId: () => true, invalidInput: message => new Error(message),
    object: value => value as Record<string, unknown>, string: value => String(value ?? ''),
    cleanReply: events => events, onDeleted: id => { deleted.push(id); },
  });
  try {
    const chat = await history.dispatch('chat.create', {}) as { id: string };
    await history.dispatch('chat.delete', { id: chat.id });
    expect(deleted).toEqual([chat.id]);
  } finally {
    await history.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
