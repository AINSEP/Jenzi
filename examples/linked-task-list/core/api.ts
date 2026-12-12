import type { BoardHostPort, HttpClient, KeyValueStorage } from './ports.ts';
import type { Board, BoardPort, Command } from './types.ts';

/** Adapt the injected HTTP client to the local, vendor-neutral board port.
 * @param input - API origin and the face's fetch-like client.
 * @returns Methods for loading and mutating a board.
 */
export function createBoardPort({ origin, http }: { origin: string; http: HttpClient }): BoardPort {
  async function request(command?: Command): Promise<Board> {
    const response = await http(origin + '/board', {
      method: command ? 'POST' : 'GET', timeoutMs: 5000,
      headers: command ? { 'Content-Type': 'application/json' } : undefined,
      body: command ? JSON.stringify(command) : undefined,
    });
    if (!response.ok) throw new Error('Board HTTP ' + response.status);
    return await response.json() as Board;
  }
  return { read: () => request(), write: request };
}

/** Adapt the token-scoped Board endpoint to the narrow host port.
 * The request key is kept until the host confirms, so an explicit retry replays the same key.
 * @param input - The board port and the face's async storage.
 * @returns One idempotent submit method.
 */
export function createBoardHostPort({ api, storage }: { api: BoardPort; storage: KeyValueStorage }): BoardHostPort {
  return {
    async submit({ key, title }) {
      const pending = 'board.pending.' + key;
      await storage.setItem(pending, title);
      const board = await api.write({ type: 'add', title });
      await storage.removeItem(pending);
      const item = board.tasks.find(task => task.title === title) ?? board.tasks[0];
      if (!item) return { status: 'conflict', message: 'The Board did not return the new item.' };
      return { status: 'committed', itemId: item.id, revision: board.revision };
    },
  };
}
