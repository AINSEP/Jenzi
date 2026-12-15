import { assessNativeToolPolicy } from '@jini-ai/agent-runtime/native-tool-policy';
import { concreteModelOptions } from '@jini-ai/agent-runtime/model-selection';
import { expect, test } from 'vitest';
import { displayedLaunchOptions, launchOptions, supportsMultiAgent } from '../src/shared/engine-policy';

// The shape Jini's agent.inventory returns for agy: effort lives in the model id, so every
// model/effort pair is its own concrete row and no separate effort list exists.
const antigravity = { name: 'Antigravity', fullCliAccessOnly: true, supportsNativeToolAccess: false };

test('the dock shows no "Agent permissions required" warning for Antigravity', () => {
  for (const preferSubagents of [true, false, undefined]) {
    const policy = displayedLaunchOptions(preferSubagents, 'antigravity');
    expect(assessNativeToolPolicy({ def: antigravity, policy })).toBeNull();
  }
});

test('the run policy before the owner approves agy still turns the MCP switch off', () => {
  expect(assessNativeToolPolicy({ def: antigravity, policy: launchOptions(true, 'antigravity') })).toMatch(/Your MCP servers/);
});

test('the dock policy for the other runtimes is unchanged', () => {
  for (const agentId of ['claude', 'codex', 'opencode', undefined]) {
    expect(displayedLaunchOptions(true, agentId)).toEqual(launchOptions(true, agentId));
  }
  expect(displayedLaunchOptions(false, 'claude').nativeCapabilities.subagents).toBe(false);
  expect(displayedLaunchOptions(true, 'codex').nativeToolAccess).toBe(false);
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
