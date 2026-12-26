import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  AGENT_DEFS, createNativeAgentRuntime, getAgentDef, noopAmrProfileResolver,
  type AgentDetectionModelOptions, type DetectedAgent, type detectAgentsStream,
} from '@jini-ai/agent-runtime';
import { LOCAL_HOST_DEFAULT_PERMISSIONS } from '@jini-ai/agent-runtime/native-tool-policy';
import { opencodeEngineId, type AgentInventory } from '../src/contract.ts';
import { canRunBoundedChat, resolveEngineSelection, resolveLocalAgentId, scanEngineInventory, unsupportedReason } from '../src/server/engine-inventory.ts';

const row = (id: string, name: string): DetectedAgent => ({
  id, name, bin: id, versionArgs: ['--version'], streamFormat: 'plain', available: true,
  models: [], modelsSource: 'fallback', authStatus: 'unknown',
});

let profile: string;
beforeEach(() => { profile = mkdtempSync(join(tmpdir(), 'jenzi-engine-inventory-')); });
afterEach(() => rmSync(profile, { recursive: true, force: true }));

test('inventory streams every detected ID and passes isolated OpenCode configuration', async () => {
  const runtime = createNativeAgentRuntime({ env: {} });
  const published: AgentInventory[] = [];
  const signal = new AbortController().signal;
  const probe = vi.fn<NonNullable<AgentDetectionModelOptions['probeAgent']>>(async ({ def }) => row(def.id, def.name));
  const detect: typeof detectAgentsStream = async function* (required, options) {
    expect(required).toEqual({});
    expect(options?.state).toBe(runtime.state);
    expect(options?.signal).toBe(signal);
    expect(options?.force).toBe(true);
    expect(options?.preferredAgentIds).toEqual(['hermes']);
    const configuredEnv = options?.configuredEnvByAgent?.[opencodeEngineId];
    expect(configuredEnv).toEqual({
      XDG_CONFIG_HOME: join(profile, 'opencode-config'),
      XDG_DATA_HOME: join(profile, 'opencode-data'),
      OPENCODE_DISABLE_PROJECT_CONFIG: 'true',
    });
    yield await options!.probeAgent!({
      def: getAgentDef({ id: opencodeEngineId })!, configuredEnv: configuredEnv!, amrProfileResolver: noopAmrProfileResolver,
    }, {});
    yield row('hermes', 'Hermes');
    yield row('new-adapter', 'New CLI');
  };
  try {
    const rows = await scanEngineInventory({ runtime, profile, signal, rescan: true,
      preferredAgentId: 'hermes', onAgent: item => published.push(item) }, { detect, probe });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(published.map(({ id }) => id)).toEqual([opencodeEngineId, 'hermes', 'new-adapter']);
    expect(rows.map(({ id }) => id).sort()).toEqual([opencodeEngineId, 'hermes', 'new-adapter'].sort());
    expect(rows.every(item => item.available)).toBe(true);
    expect(rows.find(item => item.id === 'hermes')?.unsupportedReason).toMatch(/native|permission/i);
    expect(rows.find(item => item.id === 'new-adapter')?.unsupportedReason).toMatch(/registered|adapter/i);
  } finally { await runtime.dispose({}); }
});

test('Jini’s iterator includes OpenCode in an ordinary profile and refreshes it on rescan', async () => {
  const runtime = createNativeAgentRuntime({ env: { HOME: profile, PATH: '' } });
  const seen: string[] = [];
  const probe: NonNullable<AgentDetectionModelOptions['probeAgent']> = async ({ def }) => {
    seen.push(def.id);
    return row(def.id, def.name);
  };
  const options = { runtime, profile, signal: new AbortController().signal, rescan: false };
  try {
    const first = await scanEngineInventory(options, { probe });
    expect(seen).toContain('hermes');
    expect(first.map(item => item.id)).toContain(opencodeEngineId);
    const count = seen.length;
    await scanEngineInventory(options, { probe });
    expect(seen).toHaveLength(count);
    await scanEngineInventory({ ...options, rescan: true }, { probe });
    expect(seen).toHaveLength(count * 2);
    expect(seen.filter(id => id === opencodeEngineId)).toHaveLength(2);
    await expect(scanEngineInventory({ ...options, signal: AbortSignal.abort(new Error('stopped')), rescan: true },
      { probe })).rejects.toThrow('stopped');
    expect(seen).toHaveLength(count * 2);
  } finally { await runtime.dispose({}); }
});

test('the first supported registry entry wins a fresh pick regardless of completion order, without overriding explicit choices', async () => {
  const runtime = createNativeAgentRuntime({ env: {} });
  const detect: typeof detectAgentsStream = async function* () {
    yield row('new-adapter', 'New CLI');
    yield row('codex', 'Codex');
    yield row('claude', 'Claude Code');
  };
  const streamed: string[] = [];
  try {
    const rows = await scanEngineInventory({ runtime, profile, rescan: false,
      signal: new AbortController().signal, onAgent: item => streamed.push(item.id) }, { detect });
    expect(streamed).toEqual(['new-adapter', 'codex', 'claude']);
    const expected = AGENT_DEFS.filter(def => streamed.includes(def.id)).map(def => def.id);
    expect(rows.map(item => item.id)).toEqual([...expected, 'new-adapter']);
    const inventory = vi.fn(async () => rows);
    expect(await resolveLocalAgentId('codex', inventory)).toBe('codex');
    expect(inventory).not.toHaveBeenCalled();
    expect(await resolveLocalAgentId(null, inventory)).toBe(expected[0]);
    rows[0]!.available = false;
    expect(await resolveLocalAgentId(null, inventory)).toBe(expected[1]);
    rows[1]!.available = false;
    expect(await resolveLocalAgentId(null, inventory)).toBeUndefined();
  } finally { await runtime.dispose({}); }
});

test('full-access-only engines require exactly the missing owner permissions', () => {
  const adapter = getAgentDef({ id: 'antigravity' });
  const full = LOCAL_HOST_DEFAULT_PERMISSIONS.capabilities;
  expect(unsupportedReason(adapter, full)).toBeUndefined();
  expect(unsupportedReason(adapter, { ...full, shell: false, fileWrite: false }))
    .toBe('This adapter requires full CLI access. In Agent permissions, turn on Shell and File edits.');
});

test('bounded repair and read-only chat require an enforceable scoped bridge, independent of subagent support', () => {
  expect(canRunBoundedChat(getAgentDef({ id: 'codex' }))).toBe(true);
  expect(canRunBoundedChat(getAgentDef({ id: 'claude' }))).toBe(true);
  expect(canRunBoundedChat(getAgentDef({ id: 'hermes' }))).toBe(false);
  expect(canRunBoundedChat(null)).toBe(false);
  expect(canRunBoundedChat({ ...getAgentDef({ id: 'codex' })!, externalMcpInjection: undefined, mcpHttp: false })).toBe(false);
});

test('model selection respects explicit inputs, Jini resolution and concrete catalog order for new adapters', async () => {
  const def = { ...getAgentDef({ id: 'hermes' })!, id: 'new-adapter' };
  const catalog = {
    source: 'cli', freshness: 'fresh', coverage: 'account', fetchedAt: '', expiresAt: '', launchFingerprint: 'fixture', diagnostics: [],
    models: [
      { id: 'auto', label: 'Auto', identityKind: 'routing-mode' },
      { id: 'first', label: 'First', identityKind: 'concrete' },
      { id: 'resolved', label: 'Resolved', identityKind: 'concrete' },
    ],
  } as const;
  const probeAgentModels = vi.fn<ReturnType<typeof createNativeAgentRuntime>['probeAgentModels']>();
  const runtime = { getAgentDef: () => def, probeAgentModels };
  const selection = { agentId: def.id, model: 'default' };
  const explicit = { ...selection, model: 'chosen' };
  expect(await resolveEngineSelection(explicit, runtime)).toEqual(explicit);
  expect(probeAgentModels).not.toHaveBeenCalled();
  const base = { models: [], source: 'live' as const, catalog: { ...catalog, models: [...catalog.models] } };
  probeAgentModels.mockResolvedValueOnce({ ...base, defaultModelResolution: {
    status: 'resolved', id: 'resolved', source: 'cli', resolvedAt: '', launchFingerprint: 'fixture',
  } });
  expect(await resolveEngineSelection(selection, runtime)).toEqual({ ...selection, model: 'resolved' });
  probeAgentModels.mockResolvedValueOnce({ ...base, defaultModelResolution: { status: 'unresolved', reason: 'fixture' } });
  expect(await resolveEngineSelection({ agentId: def.id }, runtime)).toEqual({ ...selection, model: 'first' });
  probeAgentModels.mockResolvedValueOnce({ models: [], source: 'fallback' });
  expect(await resolveEngineSelection(selection, runtime)).toEqual(selection);
});

test('chat source does not maintain a parallel engine roster or a vendor-specific fallback model', () => {
  const directory = fileURLToPath(new URL('../src/', import.meta.url));
  const ids = new Set(AGENT_DEFS.map(({ id }) => id));
  for (const path of readdirSync(directory, { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    const text = readFileSync(join(directory, path), 'utf8');
    expect(text, path).not.toMatch(/\bengineNames\b|claude-sonnet-5-5|detectAgents(?:Stream)?\(\{\s*agentIds/);
    for (const [list] of text.matchAll(/\[(?:\s*['"][\w-]+['"]\s*,?)+\]/g)) {
      const registered = [...list.matchAll(/['"]([\w-]+)['"]/g)].filter(match => ids.has(match[1]!));
      expect(registered.length, path + ' ' + list).toBeLessThan(2);
    }
  }
});
