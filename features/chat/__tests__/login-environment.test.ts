import { expect, test } from 'vitest';
import { withLoginEnvironment } from '../src/server/agent.ts';

test('a login shell’s engine homes do not replace the home prepared for this run', () => {
  const env = withLoginEnvironment(
    { PATH: '/run/bin', CODEX_HOME: '/app/codex-state/run-homes/one', CLAUDE_CONFIG_DIR: '/app/claude-run', LANG: 'C' },
    { PATH: '/login/bin', CODEX_HOME: '/home/owner/.codex-work', CLAUDE_CONFIG_DIR: '/home/owner/.claude-work', LANG: 'en_US.UTF-8' });
  expect(env.CODEX_HOME).toBe('/app/codex-state/run-homes/one');
  expect(env.CLAUDE_CONFIG_DIR).toBe('/app/claude-run');
  // Everything else is what the owner's terminal would give.
  expect(env.LANG).toBe('en_US.UTF-8');
  expect(env.PATH!.startsWith('/login/bin')).toBe(true);
  expect(env.PATH).toContain('/run/bin');
});

test('with no prepared home, the owner’s own engine home still applies', () => {
  expect(withLoginEnvironment({ PATH: '/run/bin' }, { CLAUDE_CONFIG_DIR: '/home/owner/.claude-work' }).CLAUDE_CONFIG_DIR)
    .toBe('/home/owner/.claude-work');
});
