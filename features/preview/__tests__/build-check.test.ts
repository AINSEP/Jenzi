import { describe, expect, it } from 'vitest';
import { buildCheck } from '../src/server/build-check.ts';

// Codex verify (slice 1): the agent was told "built" for a Mobile app nothing compiled, and for an empty Web app.
// The reply says what was actually checked.
describe('buildCheck', () => {
  it('does not call an empty app built', () => {
    for (const kind of ['web', 'mobile', 'both'] as const) {
      const check = buildCheck(kind, 0);
      expect(check.built).toBe(false);
      expect(check.checked).toMatch(/no files/i);
    }
  });

  it('does not call Mobile code built, because nothing compiles it before the phone preview', () => {
    const check = buildCheck('mobile', 2);
    expect(check.built).toBe(false);
    expect(check.checked).toMatch(/not compiled/i);
    expect(check.checked).toMatch(/phone preview/i);
  });

  // Slice 2: the phone preview checks the Android and iPhone bundles before its QR appears. Say so, and never claim a device run.
  it('tells the agent the phone preview checks the bundles before the QR', () => {
    for (const kind of ['mobile', 'both'] as const) {
      const { checked } = buildCheck(kind, 2);
      expect(checked).toMatch(/bundle/i);
      expect(checked).toMatch(/Android/);
      expect(checked).toMatch(/iPhone/);
      expect(checked).not.toMatch(/tested on a (?:device|phone)/i);
    }
  });

  it('calls Web built, and says a Both app\'s phone part is not compiled yet', () => {
    expect(buildCheck('web', 3).built).toBe(true);
    const both = buildCheck('both', 5);
    expect(both.built).toBe(true);
    expect(both.checked).toMatch(/web part/i);
    expect(both.checked).toMatch(/not compiled/i);
  });
});
