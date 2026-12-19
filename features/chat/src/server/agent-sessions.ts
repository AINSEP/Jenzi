import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createFencedAgentSessionStore, type ResumeBindingRow, type ResumeFence } from '@jini-ai/daemon/store/agent-sessions';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';

export const codexStateNamespace = 'jenzi-codex-state-v1';

function legacyKey({ fence }: { fence: ResumeFence }) {
  const { agentId, model, reasoning, toolScope, nativeStateNamespace } = fence;
  if (nativeStateNamespace !== (agentId === 'codex' ? codexStateNamespace : undefined)) return undefined;
  const key = [agentId, model ?? '', reasoning === 'default' ? '' : reasoning ?? '', toolScope];
  if (nativeStateNamespace) key.push(nativeStateNamespace);
  return JSON.stringify(key);
}

function decodeRow(value: unknown): ResumeBindingRow | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { conversationId, kind, attempt, fence, key, replyId, sessionId } = value as Record<string, unknown>;
  if (typeof conversationId !== 'string') return undefined;
  if (kind === 'attempt' && typeof attempt === 'string' && typeof fence === 'string') {
    return { conversationId, kind, attempt, fence };
  }
  if (typeof replyId !== 'string' || typeof sessionId !== 'string') return undefined;
  if (kind === 'current' && typeof fence === 'string') return { conversationId, kind, fence, replyId, sessionId };
  if ((kind === 'legacy' || (kind === undefined && typeof attempt === 'string')) && typeof key === 'string') {
    return { conversationId, kind: 'legacy', key, replyId, sessionId };
  }
  return undefined;
}

export function createAgentSessions(workDir: string) {
  const file = createDurableJsonFile({
    ...createNodeDurableJsonPorts({}), filePath: join(workDir, 'agent-sessions.json'),
    notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi session storage is busy.' },
  });

  function read(): ResumeBindingRow[] {
    const result = file.read({});
    if (result.state === 'missing') return [];
    if (result.state !== 'ok' || !Array.isArray(result.value)) throw new Error('Jenzi session storage is unreadable.');
    return result.value.map(decodeRow).filter((row): row is ResumeBindingRow => row !== undefined).slice(-128);
  }

  return createFencedAgentSessionStore({
    ids: { newId: randomUUID },
    legacyKey,
    storage: {
      transact(change) {
        return file.withLock({ critical: () => {
          const previous = read();
          const { rows, result } = change(previous);
          if (rows !== previous) file.write({ value: rows });
          return result;
        } });
      },
    },
  });
}
