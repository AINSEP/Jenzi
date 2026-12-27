// jini-first: glue — which Codex threads belong to which Jenzi chat; Jini deletes each one.
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { deleteCodexSession } from '@jini-ai/agent-runtime';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';

type Threads = Record<string, string[]>;
type RunEvent = { kind: string; payload: unknown };
const threadId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The thread a run names, both when Codex starts it and when the run ends. */
function namedThread({ kind, payload }: RunEvent) {
  const value = kind === 'end' ? (payload as { sessionRef?: unknown } | null)?.sessionRef
    : kind === 'agent' ? (payload as { sessionId?: unknown } | null)?.sessionId : undefined;
  return typeof value === 'string' && threadId.test(value) ? value : undefined;
}

/** `conversationId` is the runner's key, the chat's ID behind its app. */
const ofChat = (conversationId: string, chatId: string) => conversationId.endsWith('/' + chatId);

export function createCodexTranscripts({ dataDir, stateDir }: { dataDir: string; stateDir: string }) {
  const json = (name: string) => createDurableJsonFile({
    ...createNodeDurableJsonPorts({}), filePath: join(stateDir, name),
    notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi session storage is busy.' },
  });
  const file = json('codex-threads.json');

  function read(): Threads {
    const result = file.read({});
    if (result.state === 'missing') return {};
    if (result.state !== 'ok' || !result.value || typeof result.value !== 'object') {
      throw new Error('The list of Codex threads is unreadable.');
    }
    return result.value as Threads;
  }

  /** Chats saved before this list existed still name their latest sessions here. */
  function resumable(chatId: string) {
    const result = json('agent-sessions.json').read({});
    if (result.state !== 'ok' || !Array.isArray(result.value)) return [];
    return (result.value as { conversationId?: unknown; sessionId?: unknown }[]).flatMap(row =>
      typeof row?.conversationId === 'string' && ofChat(row.conversationId, chatId) &&
      typeof row.sessionId === 'string' && threadId.test(row.sessionId) ? [row.sessionId] : []);
  }

  return {
    observe({ agentId, conversationId }: { agentId: string; conversationId: string | undefined }, event: RunEvent) {
      const id = agentId === 'codex' && conversationId ? namedThread(event) : undefined;
      if (!id || !conversationId) return;
      file.withLock({ critical: () => {
        const threads = read();
        if (!threads[conversationId]?.includes(id)) file.write({ value: { ...threads, [conversationId]: [...threads[conversationId] ?? [], id] } });
      } });
    },
    /** Only for a chat the owner deleted. An ID another engine issued has no Codex rollout to remove. */
    remove(chatId: string) {
      file.withLock({ critical: () => {
        const threads = read();
        const keys = Object.keys(threads).filter(key => ofChat(key, chatId));
        const store = join(dataDir, 'codex-state');
        if (existsSync(store)) {
          const dir = realpathSync(store);
          for (const id of new Set([...keys.flatMap(key => threads[key]!), ...resumable(chatId)])) {
            deleteCodexSession({ dir, threadId: id });
          }
        }
        if (keys.length) file.write({ value: Object.fromEntries(Object.entries(threads).filter(([key]) => !keys.includes(key))) });
      } });
    },
  };
}
