import type { Board, BoardPort, Command } from './types.ts';

/** Adapt injected fetch to the local, vendor-neutral board port.
 * @param input - API origin and the platform's fetch function.
 * @returns Methods for loading and mutating a board.
 */
export function createBoardPort({ origin, fetcher }: { origin: string; fetcher: typeof fetch }): BoardPort {
  async function request(command?: Command): Promise<Board> {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetcher(origin + '/board', {
        method: command ? 'POST' : 'GET', signal: controller.signal,
        headers: command ? { 'Content-Type': 'application/json' } : undefined,
        body: command ? JSON.stringify(command) : undefined,
      });
      if (!response.ok) throw new Error('Board HTTP ' + response.status);
      return await response.json() as Board;
    } finally { clearTimeout(deadline); }
  }
  return { read: () => request(), write: request };
}
