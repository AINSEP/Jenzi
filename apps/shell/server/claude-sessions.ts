import { join } from 'node:path';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';

type Session = { conversationId: string; model: string; sessionId: string };

/** Keep a bounded set of Claude resume IDs in the same data directory as the assistant host. */
export function createClaudeSessions(workDir: string) {
  const file = createDurableJsonFile({
    ...createNodeDurableJsonPorts({}), filePath: join(workDir, 'claude-sessions.json'),
    notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi session storage is busy.' },
  });

  function read(): Session[] {
    const result = file.read({});
    if (result.state === 'missing') return [];
    if (result.state !== 'ok' || !Array.isArray(result.value)) throw new Error('Jenzi session storage is unreadable.');
    return result.value.filter((row): row is Session => row && typeof row.conversationId === 'string'
      && typeof row.model === 'string' && typeof row.sessionId === 'string').slice(-128);
  }

  return {
    get(conversationId: string, model: string) {
      return read().find((row) => row.conversationId === conversationId && row.model === model)?.sessionId ?? null;
    },
    update(conversationId: string, next?: Session) {
      file.withLock({ critical: () => {
        const rows = read();
        const others = rows.filter((row) => row.conversationId !== conversationId);
        if (next) file.write({ value: [...others, next].slice(-128) });
        else if (others.length !== rows.length) file.write({ value: others });
      } });
    },
  };
}
