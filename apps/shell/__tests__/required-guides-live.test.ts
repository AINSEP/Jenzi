import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadJenziGuidance, seedJenziGuidance } from '../server/agent-guidance.ts';

// Loads the real reviewed guides when the pinned Jini checkout is present (CI and the owner's Mac).
const repoRoot = join(import.meta.dirname, '..', '..', '..');
const pluginsDir = resolve(process.env.JENZI_AGENT_PLUGINS_DIR || resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins'));

it.skipIf(!existsSync(join(pluginsDir, 'react')))('puts the real guide text into an app turn for react and expo', async () => {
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
