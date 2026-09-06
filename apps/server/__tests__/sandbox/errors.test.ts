/**
 * `ENOENT` is the case worth pinning: the same errno means "file missing" from a read and
 * "program not on PATH" from a spawn, and those are different categories in core's vocabulary.
 */
import { SandboxOperationError } from '@jini-ai/sandbox/core';
import { describe, expect, it } from 'vitest';

import { categorizeNodeError, toSandboxError } from '../../src/sandbox/errors.ts';

function errnoError(code: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(code);
  error.code = code;
  return error;
}

describe('categorizeNodeError', () => {
  it('maps ENOENT to whichever meaning the caller supplies', () => {
    expect(categorizeNodeError(errnoError('ENOENT'), 'not-found')).toBe('not-found');
    expect(categorizeNodeError(errnoError('ENOENT'), 'unavailable')).toBe('unavailable');
  });

  it.each([
    ['EACCES', 'permission-denied'],
    ['EPERM', 'permission-denied'],
    ['EADDRINUSE', 'port-in-use'],
    ['ETIMEDOUT', 'timeout'],
    ['ENOSPC', 'unavailable'],
  ] as const)('maps %s to %s', (code, expected) => {
    expect(categorizeNodeError(errnoError(code), 'not-found')).toBe(expected);
  });

  it('maps an AbortError with no code to timeout', () => {
    const aborted = new Error('aborted');
    aborted.name = 'AbortError';
    expect(categorizeNodeError(aborted, 'not-found')).toBe('timeout');
  });

  it('falls through to unknown for an unrecognized code and for a non-Error throw', () => {
    expect(categorizeNodeError(errnoError('EWHATEVER'), 'not-found')).toBe('unknown');
    expect(categorizeNodeError('a bare string', 'not-found')).toBe('unknown');
  });
});

describe('toSandboxError', () => {
  it('produces the one error type the port rejects with, keeping the original as cause', () => {
    const original = errnoError('EACCES');
    const wrapped = toSandboxError(original, 'Failed to read x', 'not-found');
    expect(wrapped).toBeInstanceOf(SandboxOperationError);
    expect(wrapped.category).toBe('permission-denied');
    expect(wrapped.message).toBe('Failed to read x');
    expect(wrapped.cause).toBe(original);
  });
});
