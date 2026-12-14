import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadJenziGuidance, seedJenziGuidance } from '../server/agent-guidance.ts';

// Loads the real reviewed guides when the pinned Jini checkout is present (CI and the owner's Mac).
const repoRoot = join(import.meta.dirname, '..', '..', '..');
const pluginsDir = resolve(process.env.JENZI_AGENT_PLUGINS_DIR || resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins'));

const present = existsSync(join(pluginsDir, 'react'));

// A skipped test proves nothing: in CI a missing checkout (its checkout step may fail softly) must fail here.
it.runIf(Boolean(process.env.CI))('has the pinned Jini guide checkout in CI', () => {
  expect(present, `Missing ${pluginsDir}: the reviewed Jini guidance checkout is required in CI.`).toBe(true);
});

it.skipIf(!present)('puts the real guide text into an app turn for react and expo', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')), repoRoot });
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  for (const platform of ['react', 'expo']) {
    const prompt = await guidance.requiredGuidance({ platform, runId: 'test-run' });
    expect(prompt, platform).toContain('### how-jenzi-works / how-jenzi-works');
    expect(prompt, platform).toContain('### software-engineering / software-engineering');
    expect(prompt, platform).not.toContain('could not be loaded');
  }
  expect(await guidance.requiredGuidance({ platform: 'expo', runId: 'test-run' })).toContain('### expo-rn / expo-project-structure');
}, 60_000);

it.skipIf(!present)('reads the guides once per platform and keeps the how-jenzi-works excerpt, not the whole guide', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')), repoRoot });
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const first = await guidance.requiredGuidance({ platform: 'expo', runId: 'test-run' });
    const reads = info.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    expect(await guidance.requiredGuidance({ platform: 'expo', runId: 'test-run' })).toBe(first);
    expect(info.mock.calls.length, 'a second turn must not re-read the guides').toBe(reads);
    expect(first).toContain('Shared rules and logic go in core/, never in a face.');
    expect(first).toContain('Excerpt of the Jenzi guide');
    expect(first).not.toContain('## Pitfalls');
    expect(first).not.toContain('react / frontend-react-orcbash');
    expect(await guidance.requiredGuidance({ platform: 'react', runId: 'test-run' })).toContain('### react / frontend-react-orcbash');
    expect(guidance.skillMenu('expo')).toContain('Available Expo skills:');
    expect(guidance.skillMenu('react')).toBe('');
  } finally { info.mockRestore(); }
}, 60_000);
