import { AGENT_PERMISSION_SWITCHES, agentPermissionRunOptions } from '@jini-ai/agent-runtime/agent-permissions';
import { assessNativeToolPolicy } from '@jini-ai/agent-runtime/native-tool-policy';
import { concreteModelOptions } from '@jini-ai/agent-runtime/model-selection';
import { expect, test } from 'vitest';
import { displayedLaunchOptions, enginesWithNativeSubagents, launchOptions, nativeLaunchOptions, supportsMultiAgent } from '../src/shared/engine-policy';

// The shape Jini's agent.inventory returns for agy: effort lives in the model id, so every
// model/effort pair is its own concrete row and no separate effort list exists.
const antigravity = { name: 'Antigravity', fullCliAccessOnly: true, supportsNativeToolAccess: false };

test('full-access-only adapters cannot satisfy the protected launch policy', () => {
  for (const preferSubagents of [true, false, undefined]) {
    const policy = displayedLaunchOptions(preferSubagents, 'antigravity');
    expect(assessNativeToolPolicy({ def: antigravity, policy })).toBeTruthy();
    expect(policy.nativeToolAccess).toBe(false);
    expect(policy.nativeCapabilities.userMcp).toBe(false);
  }
});

test('an old global MCP registration cannot re-enable a full-access adapter', () => {
  for (const registration of [true, false]) {
    const policy = launchOptions(true, 'antigravity', registration);
    expect(policy.nativeCapabilities.userMcp).toBe(false);
    expect(assessNativeToolPolicy({ def: antigravity, policy })).toBeTruthy();
  }
});

test('the dock reflects only effective access, including the locked Codex home', () => {
  for (const agentId of ['claude', 'opencode', undefined]) {
    const { multipleAgentsGuidance, ...options } = launchOptions(true, agentId);
    expect(multipleAgentsGuidance).toBeUndefined();
    expect(displayedLaunchOptions(true, agentId)).toEqual(options);
  }
  expect(displayedLaunchOptions(false, 'claude').nativeCapabilities.subagents).toBe(false);
  expect(displayedLaunchOptions(true, 'codex').nativeToolAccess).toBe(false);
  expect(displayedLaunchOptions(true, 'codex').nativeCapabilities.userMcp).toBe(false);
});

test('every Antigravity model and effort pair is selectable as a model', () => {
  const models = ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low']
    .map(id => ({ id, label: id, identityKind: 'concrete' as const }));
  expect(concreteModelOptions({ models }).map(row => row.id)).toEqual(models.map(row => row.id));
});

test('capability hints are tied to the selected agent, and a newly detected CLI inherits no native grant', () => {
  const row = { id: 'new-adapter', supportsSubagents: true };
  expect(supportsMultiAgent('new-adapter', row)).toBe(true);
  expect(supportsMultiAgent('other', row)).toBe(false);
  expect(supportsMultiAgent('unknown')).toBe(false);
  const options = displayedLaunchOptions(true, 'unknown');
  expect(options.nativeCapabilities.subagents).toBe(false);
  expect(options.nativeCapabilities.userMcp).toBe(false);
  expect(options.nativeToolAccess).toBe(false);
});

test('the preference enables Claude delegation while keeping the owner’s other permissions', () => {
  expect([...enginesWithNativeSubagents]).toEqual(['claude']);
  const claude = { id: 'claude', supportsNativeToolAccess: true, supportsSubagents: true };
  const locked = nativeLaunchOptions.nativeCapabilities;
  for (const saved of [undefined, locked, { ...locked, shell: true, userSettings: true }]) {
    const enabled = launchOptions(true, claude.id, false, false, claude, saved);
    expect(enabled.nativeCapabilities).toEqual({ ...(saved ?? locked), subagents: true });
    expect(enabled.multipleAgentsGuidance).toContain('subagents');
  }
  expect(launchOptions(false, claude.id, false, false, claude, locked).nativeCapabilities).toEqual(locked);
  expect(launchOptions(true, claude.id, false, true, claude, locked).nativeCapabilities).toEqual(locked);
});

test('every turn without native access denies the same built-in tools', () => {
  const claude = { id: 'claude', supportsNativeToolAccess: true, supportsSubagents: true };
  const allOff = Object.fromEntries(AGENT_PERMISSION_SWITCHES.map(({ key }) => [key, false]));
  const locked = agentPermissionRunOptions({ agentId: 'claude', saved: allOff }).disallowedTools ?? [];
  expect(locked.length).toBeGreaterThan(40);
  const launches = {
    'switches off': launchOptions(false, claude.id, false, false, claude, nativeLaunchOptions.nativeCapabilities),
    'nothing saved': launchOptions(false, claude.id, false, false, claude),
    'repair and read-only chat': launchOptions(true, claude.id, false, true, claude, { ...nativeLaunchOptions.nativeCapabilities, shell: true }),
    'shown in the dock': displayedLaunchOptions(false, claude.id, claude),
  };
  for (const [name, options] of Object.entries(launches)) {
    expect(options.disallowedTools, name).toEqual([...locked, 'mcp__claude-in-chrome__*']);
    expect(options.allowedTools, name).toEqual(['mcp__jini__*']);
  }
  // Delegating adds only the tool that hands a subagent's result back.
  expect(launchOptions(true, claude.id, false, false, claude).disallowedTools)
    .toEqual([...locked.filter(tool => tool !== 'SubagentHandback'), 'mcp__claude-in-chrome__*']);
});

test('a turn without native access gives OpenCode no allow-list, so it can still start', () => {
  const opencode = { id: 'opencode', supportsNativeToolAccess: true };
  for (const options of [launchOptions(false, 'opencode', false, false, opencode),
    launchOptions(true, 'opencode', false, true, opencode), displayedLaunchOptions(false, 'opencode')]) {
    expect(options.allowedTools).toBeUndefined();
    expect(options.permissionMode).toBe('restricted');
    expect(options.nativeToolAccess).toBe(false);
  }
});

test('a saved switch that is on keeps every saved choice and adds no extra limits', () => {
  const saved = { ...nativeLaunchOptions.nativeCapabilities, shell: true };
  expect(launchOptions(false, 'claude', false, false, { id: 'claude', supportsNativeToolAccess: true }, saved))
    .toEqual({ permissionMode: 'bypass', nativeToolAccess: true, cliParity: true, nativeCapabilities: saved });
});
