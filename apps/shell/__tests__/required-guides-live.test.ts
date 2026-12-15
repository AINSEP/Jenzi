import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadJenziGuidance, seedJenziGuidance } from '../server/agent-guidance.ts';

// Loads the real reviewed guides when the pinned Jini checkout is present (CI and the owner's Mac).
const repoRoot = join(import.meta.dirname, '..', '..', '..');
const pluginsDir = resolve(process.env.JENZI_AGENT_PLUGINS_DIR || resolve(repoRoot, '..', 'jini-se-plugin', 'packages', 'agent-plugins'));

const present = existsSync(join(pluginsDir, 'react'));
// A skipped test proves nothing: in CI the guides must be there (checkout or published package), so these never skip.
const live = it.skipIf(!present && !process.env.CI);

live('puts the real guide text into an app turn for react and expo', async () => {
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

live('reads the guides once per platform and keeps the how-jenzi-works excerpt, not the whole guide', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')), repoRoot });
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  try {
    const onLoaded = vi.fn();
    const first = await guidance.requiredGuidance({ platform: 'expo', runId: 'test-run', onLoaded });
    expect(onLoaded).toHaveBeenCalledWith(expect.arrayContaining(['how-jenzi-works', 'expo-rn']));
    const reads = info.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    expect(await guidance.requiredGuidance({ platform: 'expo', runId: 'next-run', onLoaded })).toBe(first);
    expect(onLoaded).toHaveBeenCalledTimes(2);
    expect(onLoaded.mock.calls[1]).toEqual(onLoaded.mock.calls[0]);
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

live('loads a guide whose content and version differ from the version Jenzi was written against', async () => {
  const copy = mkdtempSync(join(tmpdir(), 'jenzi-guides-copy-'));
  for (const id of ['software-engineering', 'react', 'expo-rn']) cpSync(join(pluginsDir, id), join(copy, id), { recursive: true });
  const skillFile = join(copy, 'react', 'skills', 'react', 'SKILL.md');
  writeFileSync(skillFile, `${readFileSync(skillFile, 'utf8')}\n\nLOCAL-EDIT-MARKER\n`);
  const manifestFile = join(copy, 'react', 'plugin.json');
  writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, 'utf8')), version: '9.9.9' }));
  const previous = process.env.JENZI_AGENT_PLUGINS_DIR;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  process.env.JENZI_AGENT_PLUGINS_DIR = copy;
  try {
    const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')), repoRoot });
    const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
    const prompt = await guidance.requiredGuidance({ platform: 'react', runId: 'test-run' });
    expect(prompt).toContain('LOCAL-EDIT-MARKER');
    expect(prompt).not.toContain('could not be loaded');
    expect(warn.mock.calls.flat().join(' ')).toMatch(/react guidance is version 9\.9\.9/);
  } finally {
    warn.mockRestore();
    if (previous === undefined) delete process.env.JENZI_AGENT_PLUGINS_DIR; else process.env.JENZI_AGENT_PLUGINS_DIR = previous;
  }
}, 60_000);
