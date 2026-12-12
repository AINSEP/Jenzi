// Test-only client around the fixture host. It owns the account epoch, so a late response
// from a previous account can be discarded instead of painted into the new scope.

import type { BoardSubmitResult } from '../../../../examples/linked-task-list/core/ports.ts';
import type { FixtureHost } from './host.ts';

export type ClientResult = BoardSubmitResult | { status: 'discarded' };

export type FixtureClient = {
  switchAccount(token: unknown): void;
  submit(input: { key: string; title: string; gate?: Promise<void> }): Promise<ClientResult>;
};

/** Submit once, and on a lost response replay the same key on this idempotent host.
 * @param input - The host to call.
 * @returns A client whose late responses are dropped after an account switch.
 */
export function createFixtureClient({ host }: { host: FixtureHost }): FixtureClient {
  let token: unknown = '';
  let epoch = 0;

  async function submit({ key, title, gate }: { key: string; title: string; gate?: Promise<void> }): Promise<ClientResult> {
    const at = epoch;
    let result: BoardSubmitResult;
    try {
      result = await host.submit({ token, key, title });
    } catch {
      // The outcome is unknown, not failed: replay the same key rather than invent a result.
      result = await host.submit({ token, key, title });
    }
    if (gate) await gate;
    return at === epoch ? result : { status: 'discarded' };
  }

  return {
    switchAccount(nextToken) { token = nextToken; epoch += 1; },
    submit,
  };
}
