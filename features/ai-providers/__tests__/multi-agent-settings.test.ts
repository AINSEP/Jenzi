import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
