import type { HttpClient } from './ports.ts';
import type { Board, BoardPort, Command } from './types.ts';

/** Adapt the injected HTTP client to the local, vendor-neutral board port.
 * @param input - API origin and the face's fetch-like client.
 * @returns Methods for loading and mutating a board.
 */
export function createBoardPort({ origin, http }: { origin: string; http: HttpClient }): BoardPort {
  async function request(command?: Command): Promise<Board> {
    const response = await http({
      url: origin + '/board',
      method: command ? 'POST' : 'GET', timeoutMs: 5000,
      headers: command ? { 'Content-Type': 'application/json' } : undefined,
      body: command ? JSON.stringify(command) : undefined,
    });
    if (!response.ok) throw new Error('Board HTTP ' + response.status);
    return await response.json() as Board;
  }
  return { read: () => request(), write: request };
}
