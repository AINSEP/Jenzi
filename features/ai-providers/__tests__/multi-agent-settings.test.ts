import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, vi } from 'vitest';
import type { Principal } from '@jini-ai/core';
import { AGENT_BEHAVIOR_NAMESPACE } from '@jini-ai/core/settings';
import { openExecutionSettings } from '../src/settings.ts';

function settingsCaller(settings: Awaited<ReturnType<typeof openExecutionSettings>>, principal: Principal,
  confirm: () => Promise<boolean>) {
  const registrations = settings.toolRegistrations(confirm);
  return (id: string, input: object) => {
    const registration = registrations.find(entry => entry.descriptor.id === id)!;
    return registration.handler({ principal, input, run: { id: 'test' }, signal: new AbortController().signal } as
      Parameters<typeof registration.handler>[0], {});
  };
}

test('old chat settings survive and assistant choices reach the next launch after reopening', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-behavior-'));
  const principal = { id: 'owner' } as Principal;
  const namespace = AGENT_BEHAVIOR_NAMESPACE;
  const keys = ['askBeforeBrowserPosting', 'allowBuiltInTools', 'allowDesktopControl', 'reuseExistingItem'] as const;
  let settings = await openExecutionSettings(dir, principal);
  try {
    await settings.chatBehavior.set('allowDeleteWithoutApproval', true);
    settings.close();
    // Earlier profiles had no shared behavior definitions.
    const db = new DatabaseSync(join(dir, 'execution-settings.sqlite'));
    db.prepare('DELETE FROM setting_definitions WHERE namespace = ?').run(namespace);
    db.close();
    settings = await openExecutionSettings(dir, principal);
    const confirm = vi.fn(async () => false);
    const call = settingsCaller(settings, principal, confirm);
    expect(await call('settings_list_definitions', { namespace })).toMatchObject({
      data: expect.arrayContaining(keys.map(key => expect.objectContaining({ key, agentWritable: true }))),
    });
    const defaults = await settings.chatBehavior.readAgentBehavior();
    expect(defaults).toMatchObject({ allowDeleteWithoutApproval: true, allowTerminalTool: false });
    const expected = { ...defaults };
    for (const key of keys) {
      expect(defaults[key]).toBe(true);
      await call('settings_set_value', { namespace, key, scope: 'user', value: false });
      expected[key] = false;
      expect(await settings.chatBehavior.readAgentBehavior()).toEqual(expected);
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(await call('settings_get_effective', { namespace })).toMatchObject({
      data: expect.arrayContaining(keys.map(key => expect.objectContaining({ key, value: false }))),
    });
    settings.close();
    settings = await openExecutionSettings(dir, principal);
    const saved = await settings.chatBehavior.readAgentBehavior();
    for (const key of keys) expect(saved[key]).toBe(false);
    expect(saved.allowDeleteWithoutApproval).toBe(true);
  } finally {
    settings.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the owner can discover, change and read the multi-agent preference without confirmation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'multi-agent-settings-'));
  const principal = { id: 'owner' } as Principal;
  const settings = await openExecutionSettings(dir, principal);
  try {
    const confirm = vi.fn(async () => false);
    const call = settingsCaller(settings, principal, confirm);
    const namespace = 'core.interface';
    const key = 'preferSubagents';
    expect(await call('settings_list_definitions', { namespace })).toMatchObject({
      data: expect.arrayContaining([expect.objectContaining({ key, agentWritable: true })]),
    });
    await call('settings_set_value', { namespace, key, scope: 'user', value: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(await call('settings_get_effective', { namespace })).toMatchObject({
      data: expect.arrayContaining([expect.objectContaining({ key, value: false })]),
    });
  } finally {
    settings.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only the first browser with a saved value can seed the preference', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'multi-agent-settings-'));
  const principal = { id: 'owner' } as Principal;
  try {
    const settings = await openExecutionSettings(dir, principal);
    try {
      expect(await settings.multiAgentPreference()).toBe(true);
      expect(await Promise.all([
        settings.multiAgentPreference({ value: false, migrate: true }),
        settings.multiAgentPreference({ value: true, migrate: true }),
      ])).toEqual([false, false]);
    } finally {
      settings.close();
    }

    const reopened = await openExecutionSettings(dir, principal);
    try {
      expect(await reopened.multiAgentPreference({ value: true, migrate: true })).toBe(false);
      expect(await reopened.multiAgentPreference({ value: true })).toBe(true);
      expect(await reopened.multiAgentPreference({ value: false, migrate: true })).toBe(true);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a settings restore that fails too is reported', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'multi-agent-settings-'));
  const record = vi.fn();
  const settings = await openExecutionSettings(dir, { id: 'owner' } as Principal, { record });
  const db = new DatabaseSync(join(dir, 'execution-settings.sqlite'));
  try {
    const previous = await settings.load();
    const next = { ...previous, mode: previous.mode === 'byok' ? 'local-cli' as const : 'byok' as const,
      localCli: { ...previous.localCli, agentId: previous.localCli.agentId === 'codex' ? 'claude' : 'codex' } };
    const { n } = db.prepare('SELECT count(*) AS n FROM setting_revisions').get() as { n: number };
    // The first write succeeds; the second write and the restore of the first both fail.
    db.exec(`CREATE TRIGGER stop_writes BEFORE INSERT ON setting_revisions
      WHEN (SELECT count(*) FROM setting_revisions) > ${n} BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await expect(settings.save(next, previous)).rejects.toThrow();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ step: 'Restore execution settings' }));
  } finally {
    db.close();
    settings.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each CLI keeps its model and effort after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cli-picks-settings-'));
  const principal = { id: 'owner' } as Principal;
  const picks = { modelByAgentId: { claude: 'claude-model', codex: 'codex-model' },
    reasoningByAgentId: { claude: 'medium', codex: 'high' } };
  try {
    const settings = await openExecutionSettings(dir, principal);
    try {
      const previous = await settings.load();
      await settings.save({ ...previous, localCli: { agentId: 'claude', ...picks } }, previous);
    } finally {
      settings.close();
    }
    const reopened = await openExecutionSettings(dir, principal);
    try {
      expect((await reopened.load()).localCli).toEqual({ agentId: 'claude', ...picks });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
