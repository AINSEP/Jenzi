/**
 * Tests for `apps/server/src/sandbox-routes.ts`'s reserved-path decision.
 *
 * Only `isReservedDaemonPath` is unit-tested directly — the rest of this file's surface
 * (`bootSandbox`, `proxyToPreview`, the Express wiring) needs a real booted sandbox and is verified
 * live instead (see the handoff report), matching how this file's other helpers have no unit tests
 * of their own. `isReservedDaemonPath` is a pure decision function precisely so it can be asserted
 * here without booting anything, the same reason `security.ts` pulls `authorizeApiRequest` out of
 * `installStrictApiAuth`.
 */
import { describe, expect, it } from 'vitest';

import { isReservedDaemonPath, RESERVED_DAEMON_PATHS } from '../src/sandbox-routes.ts';

describe('isReservedDaemonPath', () => {
  it('matches each reserved path exactly', () => {
    for (const reserved of RESERVED_DAEMON_PATHS) {
      expect(isReservedDaemonPath(reserved)).toBe(true);
    }
  });

  it('matches a reserved path\'s own subtree', () => {
    expect(isReservedDaemonPath('/admin/foo')).toBe(true);
  });

  it('is case-insensitive, matching Express\'s own routing default', () => {
    expect(isReservedDaemonPath('/ADMIN')).toBe(true);
  });

  it('no longer reserves /vibecoding — vibecoding-routes.ts answers it with a real route now', () => {
    expect(isReservedDaemonPath('/vibecoding')).toBe(false);
    expect(isReservedDaemonPath('/vibecoding/foo/bar')).toBe(false);
    expect(isReservedDaemonPath('/Vibecoding/Settings')).toBe(false);
  });

  it('collapses repeated slashes before comparing', () => {
    expect(isReservedDaemonPath('//admin')).toBe(true);
    expect(isReservedDaemonPath('/admin//foo')).toBe(true);
  });

  it('does not treat a longer sibling name as a match — the adversarial case a naive ' +
    'string-prefix check would get wrong', () => {
    expect(isReservedDaemonPath('/administrator')).toBe(false);
    expect(isReservedDaemonPath('/vibecodings')).toBe(false);
  });

  it('leaves the site root and unrelated paths unreserved', () => {
    expect(isReservedDaemonPath('/')).toBe(false);
    expect(isReservedDaemonPath('/about')).toBe(false);
    expect(isReservedDaemonPath('/api/agents')).toBe(false);
  });

  it('honours a caller-supplied reserved list instead of the default', () => {
    expect(isReservedDaemonPath('/custom', ['/custom'])).toBe(true);
    expect(isReservedDaemonPath('/admin', ['/custom'])).toBe(false);
  });
});
