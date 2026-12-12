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
 * @param input - The host to call and an optional hook between the failure and the retry.
 * @returns A client that captures its actor at dispatch and drops late responses.
 */
export function createFixtureClient({ host, onRetry }: { host: FixtureHost; onRetry?: () => void | Promise<void> }): FixtureClient {
  let token: unknown = '';
  let epoch = 0;

  async function submit({ key, title, gate }: { key: string; title: string; gate?: Promise<void> }): Promise<ClientResult> {
    const at = epoch;
    // Capture the actor at dispatch. A retry must never replay under a newer account.
    const actor = token;
    let result: BoardSubmitResult;
    try {
      result = await host.submit({ token: actor, key, title });
    } catch {
      await onRetry?.();
      // The outcome is unknown, not failed. Replay the same key under the same actor,
      // and only while the account that dispatched it is still current.
      if (epoch !== at) return { status: 'discarded' };
      result = await host.submit({ token: actor, key, title });
    }
    if (gate) await gate;
    return at === epoch ? result : { status: 'discarded' };
  }

  return {
    switchAccount(nextToken) { token = nextToken; epoch += 1; },
    submit,
  };
}
