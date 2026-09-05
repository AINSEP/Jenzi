/**
 * @file Maps whatever Node throws onto core's backend-neutral `SandboxErrorCategory`.
 *
 * Purpose:
 * Every `SandboxSession`/`SandboxProviderPort` method must reject with a `SandboxOperationError`
 * carrying one of core's six categories (`@jini-ai/sandbox/core`'s `errors.ts`), never a raw
 * `ErrnoException` — a caller branches on `category`, and leaking `EACCES` through the port
 * would force it to branch on which adapter it happens to be talking to.
 *
 * The E2B adapter's counterpart is `categorize-e2b-error.ts`, which matches on SDK error *names*.
 * Node gives us something better: a stable `code` string. The one place that is not enough is
 * `ENOENT`, which is genuinely ambiguous here — from `readFile` it means the file is missing
 * (`'not-found'`); from `spawn` it means the program is not on `PATH`, which core's own doc calls
 * out as `'unavailable'` ("a required local runtime/binary missing"). That is why callers pass an
 * `enoent` context rather than this file guessing from a message.
 */
import { SandboxOperationError } from '@jini-ai/sandbox/core';
import type { SandboxErrorCategory } from '@jini-ai/sandbox/core';

/** Node `errno` codes with an unambiguous category, regardless of which call produced them. */
const CODE_CATEGORIES: Readonly<Record<string, SandboxErrorCategory>> = {
  EACCES: 'permission-denied',
  EPERM: 'permission-denied',
  EROFS: 'permission-denied',
  EADDRINUSE: 'port-in-use',
  ETIMEDOUT: 'timeout',
  ABORT_ERR: 'timeout',
  // Resource exhaustion is the local equivalent of E2B's "quota exceeded" — the backend cannot
  // currently do the work, which is what `'unavailable'` means, not that the caller did anything
  // wrong.
  ENOSPC: 'unavailable',
  EMFILE: 'unavailable',
  ENFILE: 'unavailable',
};

/** Where an `ENOENT` came from, since the two sources mean different categories. */
export type EnoentMeaning = 'not-found' | 'unavailable';

function codeOf(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as NodeJS.ErrnoException).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Categorize a caught value. `enoent` says what `ENOENT` means in the calling context —
 * `'not-found'` for filesystem reads, `'unavailable'` for a `spawn` that could not find its
 * program. Anything unrecognized, including a non-`Error` throw, is `'unknown'`; `cause` carries
 * the detail for logs.
 */
export function categorizeNodeError(error: unknown, enoent: EnoentMeaning): SandboxErrorCategory {
  const code = codeOf(error);
  if (code === undefined) {
    // `fetch`'s abort rejects with a DOMException named AbortError that carries no `code`.
    return error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'unknown';
  }
  if (code === 'ENOENT') return enoent;
  return CODE_CATEGORIES[code] ?? 'unknown';
}

/** Wraps a caught value into the one error type this port rejects with. */
export function toSandboxError(
  error: unknown,
  message: string,
  enoent: EnoentMeaning,
): SandboxOperationError {
  return new SandboxOperationError(categorizeNodeError(error, enoent), message, { cause: error });
}
