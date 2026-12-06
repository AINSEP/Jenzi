import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import type { EngineSelection } from '../src/shared/contracts.ts';

type Binding = { conversationId: string; key: string; attempt: string; replyId?: string; sessionId?: string; usedBrowser?: true };

/** Match the launch selection, tool exposure and native store, never just the engine or workspace. */
export function sessionKey({ agentId, model, reasoning }: EngineSelection, toolScope: string) {
  const key = [agentId, model ?? '', reasoning && reasoning !== 'default' ? reasoning : '', toolScope];
  // Pre-migration Codex IDs live in the owner's home. A key mismatch uses the saved transcript.
  if (agentId === 'codex') key.push('jenzi-codex-state-v1');
  return JSON.stringify(key);
}

/** A turn consumes the previous binding, including its browser-use marker. Only this attempt can install its successor. */
export function createAgentSessions(workDir: string) {
  const file = createDurableJsonFile({
    ...createNodeDurableJsonPorts({}), filePath: join(workDir, 'agent-sessions.json'),
    notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi session storage is busy.' },
  });

  function read(): Binding[] {
    const result = file.read({});
    if (result.state === 'missing') return [];
    if (result.state !== 'ok' || !Array.isArray(result.value)) throw new Error('Jenzi session storage is unreadable.');
    return result.value.filter((row): row is Binding => row && typeof row.conversationId === 'string'
      && typeof row.key === 'string' && typeof row.attempt === 'string'
      && (row.replyId === undefined || typeof row.replyId === 'string')
      && (row.sessionId === undefined || typeof row.sessionId === 'string')).slice(-128);
  }

  return {
    previousUsedBrowser(conversationId: string) {
      return read().find(row => row.conversationId === conversationId)?.usedBrowser === true;
    },
    begin({ conversationId, key, previousReplyId }: { conversationId: string; key: string; previousReplyId?: string }) {
      return file.withLock({ critical: () => {
        const rows = read();
        const prior = rows.find((row) => row.conversationId === conversationId);
        const binding = { conversationId, key, attempt: randomUUID() };
        const resumeSessionId = previousReplyId && prior?.key === key && prior.replyId === previousReplyId
          ? prior.sessionId ?? null : null;
        file.write({ value: [...rows.filter((row) => row.conversationId !== conversationId), binding].slice(-128) });
        return { binding, resumeSessionId };
      } });
    },
    finish({ binding, replyId, sessionId, usedBrowser }: { binding: Binding; replyId?: string; sessionId?: string; usedBrowser?: boolean }) {
      file.withLock({ critical: () => {
        const rows = read();
        const index = rows.findIndex((row) => row.attempt === binding.attempt);
        if (index === -1) return;
        if ((replyId && sessionId) || usedBrowser) rows[index] = { ...binding, replyId, sessionId, ...(usedBrowser && { usedBrowser: true }) };
        else rows.splice(index, 1);
        file.write({ value: rows });
      } });
    },
  };
}
