import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { defaultExecution, useExecutionSettings } from '../src/react/hooks';
import { useSettingsCredential } from '../src/react/settings-credential.hooks';

const byok = { ...defaultExecution.byok, model: 'small' };
const config = { ...defaultExecution, mode: 'byok' as const, byok };

test.each([true, false])('sending waits for the model choice to be saved (accepted %s)', async accepted => {
  let saved = config;
  const client = { load: async () => saved, save: vi.fn(async next => {
    if (!accepted) throw new Error('Storage full');
    saved = next;
    return [];
  }) };
  const page = () => hookView(() => useExecutionSettings(client as never), createElement, createRoot, flushSync);
  const editor = page();
  await vi.waitFor(() => expect(editor.read().value?.byok.model).toBe('small'));
  flushSync(() => editor.read().onChange({ ...config, byok: { ...byok, model: 'large', apiKey: 'draft' } }));
  const ready = editor.read().waitForSave();
  if (accepted) await expect(ready).resolves.toBeUndefined();
  else await expect(ready).rejects.toThrow('could not be saved');
  expect(client.save).toHaveBeenCalledWith(expect.objectContaining({ byok: expect.objectContaining({ model: 'large', apiKey: '' }) }), config);
  const reopened = page();
  await vi.waitFor(() => expect(reopened.read().value?.byok.model).toBe(accepted ? 'large' : 'small'));
});

test('a key is saved separately, remains connected on refused removal and disconnects on retry', async () => {
  const { providerId, protocol, baseUrl } = byok;
  const stored = { providerId, protocol, baseUrl, isSet: true, masked: '••••' };
  let connected = false;
  const client = {
    loadStoredCredential: vi.fn(async () => ({ ...stored, isSet: connected })),
    saveCredential: vi.fn(async () => { connected = true; return stored; }),
    disconnect: vi.fn(async () => { connected = false; }).mockRejectedValueOnce(new Error('Busy')),
  };
  const change = vi.fn();
  const page = () => hookView(() => useSettingsCredential(config, change, client as never), createElement, createRoot, flushSync);
  const editor = page();
  await vi.waitFor(() => expect(editor.read().credential.stored?.isSet).toBe(false));
  flushSync(() => editor.read().change({ ...config, byok: { ...byok, apiKey: 'fixture-key' } }));
  await editor.read().credential.saveKey();
  expect(client.saveCredential).toHaveBeenCalledWith({ apiKey: 'fixture-key', providerId, protocol, baseUrl });
  const reopened = page();
  await vi.waitFor(() => expect(reopened.read().connected).toBe(true));
  expect(reopened.read().config.byok.apiKey).toBe('');
  await reopened.read().remove();
  await vi.waitFor(() => expect(reopened.read().disconnect.error).toBe('Busy'));
  expect(reopened.read().connected).toBe(true);
  await reopened.read().remove();
  await vi.waitFor(() => expect(reopened.read().connected).toBe(false));
});
