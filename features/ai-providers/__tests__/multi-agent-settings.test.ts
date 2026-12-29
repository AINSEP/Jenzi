import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, vi } from 'vitest';
import type { Principal } from '@jini-ai/core';
import { openExecutionSettings } from '../src/settings.ts';

test('the owner can discover, change and read the multi-agent preference without confirmation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'multi-agent-settings-'));
  const principal = { id: 'owner' } as Principal;
  const settings = await openExecutionSettings(dir, principal);
  try {
    const confirm = vi.fn(async () => false);
    const registrations = settings.toolRegistrations(confirm);
    const namespace = 'core.interface';
    const key = 'preferSubagents';
    const call = (id: string, input: object) => {
      const registration = registrations.find(entry => entry.descriptor.id === id)!;
      return registration.handler({ principal, input, run: { id: 'test' }, signal: new AbortController().signal } as
        Parameters<typeof registration.handler>[0], {});
    };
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
