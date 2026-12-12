// Test-only trusted host composition for the synthetic Board slice.
// Scope and capabilities come from the identity registry; request fields are never trusted for them.

import { createHash, randomUUID } from 'node:crypto';
import { validateBoardTitle } from '../../../../examples/linked-task-list/core/board-form.ts';
import type { BoardSubmitResult } from '../../../../examples/linked-task-list/core/ports.ts';
import { scopeKey, type FixtureIdentityRegistry, type ScopeContext, type ScopeTarget } from './identity.ts';
import type { BoardRecord, BoardRepository } from './repository.ts';

export type HostReadResult =
  | { status: 'ok'; board: BoardRecord | null }
  | { status: 'denied'; reason: 'forbidden' | 'not-found' };

export type FixtureHost = {
  read(input: { token: unknown; target?: ScopeTarget }): Promise<HostReadResult>;
  submit(input: { token: unknown; key: unknown; title: unknown; target?: ScopeTarget; body?: unknown }): Promise<BoardSubmitResult>;
  clear(input: { token: unknown }): Promise<void>;
};

const operation = 'board.add';
const maxRequestKeyLength = 128;
const maxBoardItems = 100;
const maxCommitAttempts = 5;
const requestKeyPattern = /^[A-Za-z0-9._:-]+$/;

function sameScope(target: ScopeTarget, context: ScopeContext): boolean {
  return target.app === context.app && target.environment === context.environment && target.principal === context.principal;
}

function fingerprint({ context, title }: { context: ScopeContext; title: string }): string {
  return createHash('sha256').update(JSON.stringify([context.app, context.environment, context.principal, operation, title])).digest('hex');
}

function dedupKey({ context, requestKey }: { context: ScopeContext; requestKey: string }): string {
  return createHash('sha256')
    .update(JSON.stringify([context.app, context.environment, context.principal, operation, requestKey])).digest('hex');
}

/** Compose the fixture host over one scoped repository.
 * @param input - The identity registry, repository and an optional post-commit fault.
 * @returns Read, submit and clear operations for the fixture lifetime.
 */
export function createFixtureHost({ identities, repository, newId = () => randomUUID(), afterCommit }: {
  identities: FixtureIdentityRegistry; repository: BoardRepository; newId?: () => string; afterCommit?: () => void;
}): FixtureHost {
  function authenticate(token: unknown) {
    const principal = identities.authenticate(token);
    return principal ? { principal, context: identities.scopeFor(principal) } : null;
  }

  return {
    async read({ token, target }) {
      const caller = authenticate(token);
      if (!caller) return { status: 'denied', reason: 'not-found' };
      if (target && !sameScope(target, caller.context)) return { status: 'denied', reason: 'not-found' };
      if (!caller.context.capabilities.has('board:read')) return { status: 'denied', reason: 'forbidden' };
      return { status: 'ok', board: await repository.read(scopeKey(caller.context)) };
    },
    async submit({ token, key, title, target, body }) {
      void body; // A scope supplied in the body is deliberately never consulted.
      const caller = authenticate(token);
      if (!caller) return { status: 'denied', reason: 'not-found' };
      if (target && !sameScope(target, caller.context)) return { status: 'denied', reason: 'not-found' };
      if (!caller.context.capabilities.has('board:write')) return { status: 'denied', reason: 'forbidden' };
      if (typeof key !== 'string' || !key || key.length > maxRequestKeyLength || !requestKeyPattern.test(key)) {
        return { status: 'invalid', fields: {}, formError: `Send a request key of 1–${maxRequestKeyLength} characters.` };
      }
      // Revalidate even when the caller bypassed the form, before computing the fingerprint.
      const checked = validateBoardTitle({ title });
      if (!checked.ok) return { status: 'invalid', fields: checked.errors };
      const scope = scopeKey(caller.context);
      const derivedKey = dedupKey({ context: caller.context, requestKey: key });
      const print = fingerprint({ context: caller.context, title: checked.title });
      // The lease drains a clear for the whole read/declare loop.
      const lease = repository.begin(scope);
      try {
        for (let attempt = 0; attempt < maxCommitAttempts; attempt += 1) {
          const board = await repository.read(scope) ?? { scope, revision: 0, items: [] };
          // A replay of an existing receipt is answered even when the Board is full.
          if (!await repository.receipt(scope, derivedKey) && board.items.length >= maxBoardItems) {
            return { status: 'conflict', message: 'The Board is full.' };
          }
          const itemId = newId();
          const next: BoardRecord = { scope, revision: board.revision + 1, items: [{ id: itemId, title: checked.title }, ...board.items] };
          const outcome = await repository.commit({
            scope, generation: lease.generation, expectedRevision: board.revision, board: next, key: derivedKey, fingerprint: print,
            result: { status: 'committed', itemId, revision: next.revision },
          });
          // A stale board is re-read; a same-key race returns the winner's receipt. Neither is a lost write.
          if (outcome.receipt) { afterCommit?.(); return outcome.receipt.result; }
          if (outcome.stale === 'scope') return { status: 'conflict', message: 'The Board was reset. Try again.' };
        }
        return { status: 'conflict', message: 'The Board changed while saving. Try again.' };
      } finally { lease.release(); }
    },
    async clear({ token }) {
      const caller = authenticate(token);
      if (!caller || !caller.context.capabilities.has('board:write')) throw new Error('Only a writer in its own scope can clear the fixture.');
      await repository.clearScope(scopeKey(caller.context));
    },
  };
}
