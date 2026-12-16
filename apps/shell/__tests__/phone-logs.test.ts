import { describe, expect, it } from 'vitest';
import { phoneLogsResult } from '../server/phone-logs.ts';

describe('workspace.phone_logs output', () => {
  it('shows the Android error and redacts secrets and the Mac user path', () => {
    const raw = "ERROR [TypeError: Cannot read property 'play' of undefined] (android)\n"
      + 'LOG token ghp_' + 'a'.repeat(36) + ' at /Users/owner/Library/Application Support/Jenzi/x.tsx\n';
    const { running, logs } = phoneLogsResult(raw, 'ready');
    expect(running).toBe(true);
    expect(logs).toContain("Cannot read property 'play' of undefined] (android)");
    expect(logs).not.toMatch(/ghp_a{36}/);
    expect(logs).not.toContain('/Users/owner');
  });

  it('says plainly when nothing was captured', () => {
    expect(phoneLogsResult('', 'stopped').logs).toMatch(/No phone preview output/);
  });
});
