import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { bundledGuidanceIds, jiniGuidanceIds, jiniPins, loadJenziGuidance, seedJenziGuidance } from '../server/agent-guidance.ts';

const require = createRequire(import.meta.url);
const pluginsDir = dirname(dirname(require.resolve('@jini-ai/agent-plugins/react')));

it('matches all installed guide files against the published catalog, including plugin versions and digests', () => {
  // The catalog and the plugin package ship independently. Check both against
  // the shell's own exact pins before trusting the catalog's payload hashes.
  const { dependencies, devDependencies } = require('../package.json');
  const pins = {
    '@jini-ai/agent-plugins': dependencies['@jini-ai/agent-plugins'],
    '@jini-ai/plugin-catalog': devDependencies['@jini-ai/plugin-catalog'],
  };
  const catalogDir = dirname(require.resolve('@jini-ai/plugin-catalog/catalog'));
  for (const [name, dir] of [['@jini-ai/agent-plugins', pluginsDir], ['@jini-ai/plugin-catalog', catalogDir]] as const) {
    expect(pins[name], name).toMatch(/^\d+\.\d+\.\d+$/);
    expect(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), name).toMatchObject({ name, version: pins[name] });
  }
  const catalog = require('@jini-ai/plugin-catalog/catalog') as {
    kind: string; id: string; packageName: string; version: string; pluginVersion: string; expectedDigests: Record<string, string>;
  }[];
  expect(bundledGuidanceIds).toEqual(['how-jenzi-works', 'github', 'cloudflare-pages', ...jiniGuidanceIds]);
  for (const id of jiniGuidanceIds) {
    const row = catalog.find(entry => entry.kind === 'agent' && entry.id === id);
    expect(row, id).toMatchObject({ version: pins['@jini-ai/agent-plugins'], packageName: '@jini-ai/agent-plugins' });
    const folder = join(pluginsDir, id);
    const manifest = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8'));
    expect(manifest).toMatchObject({ name: id, version: row!.pluginVersion });
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(file => file.isFile());
    const actual = Object.fromEntries(files.map(file => {
      const path = join(file.parentPath, file.name);
      return [path.slice(folder.length + 1).replaceAll('\\', '/'), 'sha256-' + createHash('sha256').update(readFileSync(path)).digest('hex')];
    }));
    expect(actual, id).toEqual(row!.expectedDigests);
  }
});

it('puts the real guide text into an app turn for react and expo', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')) });
  expect([...seed.pinned.keys()].sort()).toEqual([...bundledGuidanceIds].sort());
  for (const id of ['github', 'cloudflare-pages']) {
    const manifest = JSON.parse(readFileSync(new URL(`../server/guides/${id}/plugin.json`, import.meta.url), 'utf8'));
    expect(manifest).toMatchObject({ name: id, version: '0.1.0' });
    expect(seed.pinned.get(id)?.version).toBe(manifest.version);
  }
  for (const { pluginId, version } of jiniPins) expect(seed.pinned.get(pluginId)?.version, pluginId).toBe(version);
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  for (const platform of ['react', 'expo']) {
    const prompt = await guidance.requiredGuidance({ platform, runId: 'test-run' });
    expect(prompt, platform).toContain('### how-jenzi-works / how-jenzi-works');
    expect(prompt, platform).toContain('### software-engineering / software-engineering');
    expect(prompt, platform).not.toContain('could not be loaded');
  }
  expect(await guidance.requiredGuidance({ platform: 'expo', runId: 'test-run' })).toContain('### expo-rn / expo-project-structure');
  for (const platform of ['expo', 'linked', 'mobile-ui']) {
    const prompt = await guidance.requiredGuidance({ platform });
    const creation = await guidance.platformPrompt(platform);
    for (const skill of ['expo-ui', 'expo-native-ui']) {
      const body = readFileSync(join(pluginsDir, 'expo-rn', 'skills', skill, 'SKILL.md'), 'utf8')
        .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
      expect(prompt).toContain(body);
      expect(creation).toContain(body.slice(0, 320));
    }
    expect(creation.length).toBeLessThan(10_000);
  }
}, 60_000);

it('names each missing phone guide and never claims that the Expo plugin was loaded', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'jenzi-guides-'));
  const seed = await seedJenziGuidance({ dataDir, guideDirectory: id => join(id === 'expo-rn' ? dataDir : pluginsDir, id) });
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  const onLoaded = vi.fn();
  const prompt = await guidance.requiredGuidance({ platform: 'mobile-ui', onLoaded });
  expect(prompt).toMatch(/could not be loaded.*expo-rn \/ expo-ui, expo-rn \/ expo-native-ui/);
  expect(onLoaded).toHaveBeenCalledWith([]);
  expect(await guidance.platformPrompt('mobile-ui')).not.toContain('agent_plugin_expo_rn');
}, 60_000);

it('reads the guides once per platform and keeps the how-jenzi-works excerpt, not the whole guide', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')) });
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

it('loads a guide whose content and version differ from the version Jenzi was written against', async () => {
  const copy = mkdtempSync(join(tmpdir(), 'jenzi-guides-copy-'));
  cpSync(join(pluginsDir, 'react'), join(copy, 'react'), { recursive: true });
  const skillFile = join(copy, 'react', 'skills', 'react', 'SKILL.md');
  writeFileSync(skillFile, `${readFileSync(skillFile, 'utf8')}\n\nLOCAL-EDIT-MARKER\n`);
  const manifestFile = join(copy, 'react', 'plugin.json');
  writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, 'utf8')), version: '9.9.9' }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')),
      guideDirectory: id => join(id === 'react' ? copy : pluginsDir, id) });
    const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
    const prompt = await guidance.requiredGuidance({ platform: 'react', runId: 'test-run' });
    expect(prompt).toContain('LOCAL-EDIT-MARKER');
    expect(prompt).not.toContain('could not be loaded');
    expect(warn.mock.calls.flat().join(' ')).toMatch(/react guidance is version 9\.9\.9/);
  } finally {
    warn.mockRestore();
  }
}, 60_000);

it('lists the guides as available and never presents them as plugins the owner picked', async () => {
  const seed = await seedJenziGuidance({ dataDir: mkdtempSync(join(tmpdir(), 'jenzi-guides-')) });
  const guidance = await loadJenziGuidance({ seed, ownerId: 'jenzi-operator' });
  const prompt = guidance.prompt(new Set());
  expect(prompt).not.toContain('<<AGENT_PLUGIN');
  expect(prompt).toContain(`Available guidance tool IDs: ${guidance.toolIds.join(', ')}.`);
}, 60_000);
